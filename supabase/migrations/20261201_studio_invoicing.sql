-- Studio OS invoicing (ported from the invoice-gen app).
-- Invoices keep a frozen snapshot of issuer / client / bank details in `doc`, so an
-- issued invoice never changes when settings or clients change.

-- 1. Settings: one row. `data` holds issuer, bank, defaults, templates, numbering format.
create table if not exists public.studio_invoice_settings (
  id int primary key default 1 check (id = 1),
  data jsonb not null default '{}'::jsonb,
  next_number int not null default 45790,
  numbering_fy text,
  updated_at timestamptz not null default now()
);
insert into public.studio_invoice_settings (id, data) values (1, jsonb_build_object(
  'legalName', 'CHAITRAVARNA VENTURES PRIVATE LIMITED',
  'tradeName', 'The Chanting Studio',
  'gstin', '07AAMCC6479L1ZW', 'pan', 'AAMCC6479L', 'cin', '',
  'addressLine1', 'Plot 247 F/f Khno 247', 'addressLine2', 'Main Road, Chhawla, New Delhi',
  'city', 'South West Delhi', 'state', 'DELHI', 'stateCode', '07', 'country', 'India', 'postalCode', '110071',
  'phone', '+91 9958194155', 'email', 'studio@thechantingstudio.in', 'website', 'Thechantingstudio.in',
  'defaultCurrency', 'INR', 'paymentTermsDays', 7, 'defaultTaxMode', 'AUTO', 'defaultGstRate', 18,
  'invoicePrefix', 'INV-', 'invoiceSuffix', '', 'invoicePadding', 5, 'numberingResetsFY', false,
  'defaultSac', '998386',
  'notesTemplate', 'Thank you for your business. Please make Full payments within 7 days of the invoice date after work completion. If you have any questions regarding this invoice, feel free to contact us.',
  'exportDeclaration', 'Supply meant for export of services under LUT without payment of Integrated Tax. LUT ARN: ____'
)) on conflict (id) do nothing;

-- 2. Services catalogue (line-item presets).
create table if not exists public.studio_services (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  sac_code text,
  default_rate numeric,
  currency text default 'INR',
  gst_rate numeric default 18,
  category text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- 3. Invoices.
create table if not exists public.studio_invoices (
  id uuid primary key default gen_random_uuid(),
  number text unique,                 -- null while draft; assigned once on issue, never reused
  sequence int,
  financial_year text,
  kind text not null default 'tax_invoice' check (kind in ('tax_invoice', 'proforma', 'credit_note')),
  status text not null default 'draft' check (status in ('draft', 'issued', 'partly_paid', 'paid', 'cancelled')),
  client_id uuid references public.studio_clients(id) on delete set null,
  project_id uuid references public.studio_projects(id) on delete set null,
  payment_id uuid references public.studio_payments(id) on delete set null,
  issue_date date not null default current_date,
  due_date date,
  currency text not null default 'INR',
  fx_rate numeric not null default 1,
  total numeric not null default 0,
  amount_payable numeric not null default 0,
  total_in_base numeric not null default 0,
  amount_paid numeric not null default 0,
  doc jsonb not null default '{}'::jsonb,   -- lines, totals, snapshots, notes, terms (what the PDF prints)
  public_token text unique,
  shared_with_client boolean not null default false,
  sent_at timestamptz,
  viewed_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists studio_invoices_project_idx on public.studio_invoices(project_id);
create index if not exists studio_invoices_client_idx on public.studio_invoices(client_id);

-- 4. Payments received against an invoice.
create table if not exists public.studio_invoice_payments (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.studio_invoices(id) on delete cascade,
  amount numeric not null,
  currency text not null,
  amount_in_base numeric not null default 0,
  paid_on date not null default current_date,
  method text,
  reference text,
  note text,
  created_at timestamptz not null default now()
);

-- Owner-only access, same as the rest of Studio OS.
do $$
declare t text;
begin
  foreach t in array array['studio_invoice_settings', 'studio_services', 'studio_invoices', 'studio_invoice_payments'] loop
    execute format('alter table public.%I enable row level security;', t);
    execute format('drop policy if exists "owner_full_access" on public.%I;', t);
    execute format('create policy "owner_full_access" on public.%I for all to authenticated using (public.studio_os_is_owner()) with check (public.studio_os_is_owner());', t);
  end loop;
end $$;

-- Invoices can be billed in more currencies than INR / USD / EUR.
alter table public.studio_payments drop constraint if exists studio_payments_currency_check;
alter table public.studio_payments add constraint studio_payments_currency_check
  check (currency in ('INR', 'USD', 'EUR', 'GBP', 'AED', 'AUD', 'CAD', 'SGD', 'JPY', 'CHF'));

-- 5. Issue: assigns the next number atomically (row lock, so two issues can never share
--    a number), resets per financial year when that setting is on, and creates the share token.
create or replace function public.studio_issue_invoice(p_id uuid)
returns public.studio_invoices
language plpgsql security definer set search_path = public as $$
declare
  s public.studio_invoice_settings;
  inv public.studio_invoices;
  fy text;
  seq int;
  num text;
begin
  if not public.studio_os_is_owner() then raise exception 'not_permitted'; end if;
  select * into inv from public.studio_invoices where id = p_id for update;
  if inv.id is null then raise exception 'invoice_not_found'; end if;
  if inv.number is not null then return inv; end if;  -- already issued: idempotent

  select * into s from public.studio_invoice_settings where id = 1 for update;
  fy := case when extract(month from inv.issue_date) >= 4
    then extract(year from inv.issue_date)::int || '-' || lpad(((extract(year from inv.issue_date)::int + 1) % 100)::text, 2, '0')
    else (extract(year from inv.issue_date)::int - 1) || '-' || lpad((extract(year from inv.issue_date)::int % 100)::text, 2, '0') end;
  if coalesce((s.data->>'numberingResetsFY')::boolean, false) and s.numbering_fy is distinct from fy then
    s.next_number := 1;
  end if;
  seq := s.next_number;
  num := coalesce(s.data->>'invoicePrefix', 'INV-')
    || replace(coalesce(s.data->>'invoiceSuffixBeforeNumber', ''), '{FY}', fy)
    || lpad(seq::text, coalesce((s.data->>'invoicePadding')::int, 5), '0')
    || replace(coalesce(s.data->>'invoiceSuffix', ''), '{FY}', fy);
  if inv.kind = 'credit_note' then num := 'CN-' || num; end if;

  update public.studio_invoice_settings set next_number = seq + 1, numbering_fy = fy, updated_at = now() where id = 1;
  update public.studio_invoices set
    number = num, sequence = seq, financial_year = fy,
    status = case when status = 'draft' then 'issued' else status end,
    public_token = coalesce(public_token, encode(extensions.gen_random_bytes(18), 'hex')),
    doc = jsonb_set(doc, '{number}', to_jsonb(num)),
    updated_at = now()
  where id = p_id returning * into inv;
  return inv;
end $$;
revoke all on function public.studio_issue_invoice(uuid) from public, anon;
grant execute on function public.studio_issue_invoice(uuid) to authenticated;

-- 6. Public share link: anyone with the token can view that one invoice (not drafts or cancelled).
create or replace function public.studio_invoice_public(p_token text)
returns json language plpgsql security definer set search_path = public as $$
declare inv public.studio_invoices;
begin
  if p_token is null or length(p_token) < 20 then return null; end if;
  select * into inv from public.studio_invoices where public_token = p_token and number is not null;
  if inv.id is null then return null; end if;
  update public.studio_invoices set viewed_at = coalesce(viewed_at, now()) where id = inv.id;
  return json_build_object('number', inv.number, 'status', inv.status, 'kind', inv.kind, 'currency', inv.currency,
    'total', inv.total, 'amount_payable', inv.amount_payable, 'amount_paid', inv.amount_paid, 'due_date', inv.due_date, 'doc', inv.doc);
end $$;
revoke all on function public.studio_invoice_public(text) from public;
grant execute on function public.studio_invoice_public(text) to anon, authenticated;

-- 7. Billing details live on the Studio OS client (one client list for everything).
alter table public.studio_clients add column if not exists billing jsonb;
-- Where an imported invoice came from (keeps imports idempotent).
alter table public.studio_invoices add column if not exists source text, add column if not exists source_id text;
create unique index if not exists studio_invoices_source_idx on public.studio_invoices(source, source_id) where source_id is not null;

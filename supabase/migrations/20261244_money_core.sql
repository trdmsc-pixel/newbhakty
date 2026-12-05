-- ============================================================================
-- Money rebuild 1/4: core tables.
-- The bank is the source of truth for money received: one receipt = one bank credit.
-- Invoices and receipts are joined by allocations (many-to-many, part payments).
-- Owner-only RLS on everything. Nothing here is visible to the client portal.
-- ============================================================================

-- Demo clients (e.g. "Internal (The Chanting Studio)"): usable everywhere for testing,
-- never counted as real money.
alter table public.studio_clients add column if not exists is_demo boolean not null default false;
update public.studio_clients set is_demo = true
where name = 'Internal (The Chanting Studio)' and archived_at is null;

-- Invoices made outside Studio OS (old Word / PDF invoices): tracked, never numbered.
alter table public.studio_invoices
  add column if not exists origin text not null default 'studio_os',
  add column if not exists tds_withheld numeric(14,2);
alter table public.studio_invoices drop constraint if exists studio_invoices_origin_check;
alter table public.studio_invoices add constraint studio_invoices_origin_check check (origin in ('studio_os', 'external'));
alter table public.studio_invoices drop constraint if exists studio_invoices_tds_withheld_check;
alter table public.studio_invoices add constraint studio_invoices_tds_withheld_check check (tds_withheld is null or tds_withheld >= 0);
comment on column public.studio_invoices.tds_withheld is 'TDS the client deducted before paying, in invoice currency. Null = use doc.tdsAmount.';

-- Expense categories for the P&L form (existing values stay valid).
alter table public.studio_expenses drop constraint if exists studio_expenses_category_check;
alter table public.studio_expenses add constraint studio_expenses_category_check
  check (category in ('ai_subscription', 'software', 'freelancer', 'hardware', 'office', 'bank_charges', 'travel', 'other'));

-- Enums ------------------------------------------------------------------------
do $$ begin
  create type public.studio_receipt_category as enum ('client_receipt', 'store_sales', 'director_funds', 'refund', 'interest', 'other');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.studio_receipt_status as enum ('unallocated', 'partly_allocated', 'allocated', 'no_invoice_expected', 'ignored');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.studio_money_source as enum ('claude_connector', 'manual', 'statement_import');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.studio_alloc_method as enum ('auto_exact', 'suggested_accepted', 'manual', 'legacy_migrated');
exception when duplicate_object then null; end $$;

-- Bank accounts -------------------------------------------------------------------
create table if not exists public.studio_bank_accounts (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  bank text not null,
  account_last4 text not null check (account_last4 ~ '^[0-9]{4}$'),
  currency text not null default 'INR',
  is_company boolean not null default true,
  opening_balance numeric(14,2),
  opening_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  archived_at timestamptz
);
create unique index if not exists studio_bank_accounts_last4_idx on public.studio_bank_accounts(bank, account_last4);

create table if not exists public.studio_bank_checkpoints (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.studio_bank_accounts(id) on delete cascade,
  as_of_date date not null,
  closing_balance numeric(14,2) not null,
  last_txn_date date,
  source text not null default 'manual',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  archived_at timestamptz,
  unique (account_id, as_of_date)
);

-- Receipts (one row per bank credit) ------------------------------------------------
create table if not exists public.studio_money_receipts (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.studio_bank_accounts(id),
  txn_date date not null,
  value_date date,
  narration text not null default '',
  narration_norm text generated always as (lower(regexp_replace(narration, '[^A-Za-z0-9]', '', 'g'))) stored,
  bank_ref text,
  amount_inr numeric(14,2) not null check (amount_inr > 0),
  fx_currency text check (fx_currency is null or fx_currency ~ '^[A-Z]{3}$'),
  fx_amount numeric(14,2) check (fx_amount is null or fx_amount > 0),
  fx_rate numeric(14,6) check (fx_rate is null or fx_rate > 0),
  fx_charges_inr numeric(14,2),
  payer_label text,
  client_id uuid references public.studio_clients(id) on delete set null,
  suggested_client_id uuid references public.studio_clients(id) on delete set null,
  project_id uuid references public.studio_projects(id) on delete set null,
  category public.studio_receipt_category not null default 'client_receipt',
  status public.studio_receipt_status not null default 'unallocated',
  allocated_inr numeric(14,2) not null default 0,
  source public.studio_money_source not null default 'manual',
  source_batch_id uuid,
  last_actor text not null default 'manual',
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  archived_at timestamptz,
  check ((fx_currency is null) = (fx_amount is null))
);
-- Idempotent ingest: the same bank line can never be stored twice.
create unique index if not exists studio_money_receipts_ref_idx
  on public.studio_money_receipts(account_id, bank_ref) where bank_ref is not null;
create unique index if not exists studio_money_receipts_fallback_idx
  on public.studio_money_receipts(account_id, txn_date, amount_inr, narration_norm) where bank_ref is null;
create index if not exists studio_money_receipts_client_idx on public.studio_money_receipts(client_id);
create index if not exists studio_money_receipts_date_idx on public.studio_money_receipts(txn_date);

-- Allocations (receipt ↔ invoice) -------------------------------------------------------
create table if not exists public.studio_receipt_allocations (
  id uuid primary key default gen_random_uuid(),
  receipt_id uuid references public.studio_money_receipts(id) on delete cascade,
  invoice_id uuid not null references public.studio_invoices(id) on delete cascade,
  amount_inr numeric(14,2) not null default 0,
  amount_invoice_ccy numeric(14,2) not null check (amount_invoice_ccy > 0),
  method public.studio_alloc_method not null default 'manual',
  confidence numeric(4,3) check (confidence is null or confidence between 0 and 1),
  allow_over boolean not null default false,
  legacy_payment_id uuid references public.studio_invoice_payments(id) on delete set null,
  note text,
  matched_by text not null default 'manual',
  matched_at timestamptz not null default now(),
  archive_reason text,
  archived_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  archived_at timestamptz,
  -- Only legacy rows ("recorded on invoice, not yet matched to a bank receipt") may lack a receipt.
  check (receipt_id is not null or method = 'legacy_migrated')
);
create index if not exists studio_receipt_allocations_receipt_idx on public.studio_receipt_allocations(receipt_id) where archived_at is null;
create index if not exists studio_receipt_allocations_invoice_idx on public.studio_receipt_allocations(invoice_id) where archived_at is null;

-- Payer aliases (bank text → client) --------------------------------------------------------
create table if not exists public.studio_client_payer_aliases (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.studio_clients(id) on delete cascade,
  pattern text not null,
  pattern_norm text generated always as (lower(regexp_replace(pattern, '[^A-Za-z0-9]', '', 'g'))) stored,
  is_ambiguous boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  archived_at timestamptz,
  check (length(regexp_replace(pattern, '[^A-Za-z0-9]', '', 'g')) >= 3)
);
create unique index if not exists studio_client_payer_aliases_uniq on public.studio_client_payer_aliases(client_id, pattern_norm) where archived_at is null;

-- RLS: owner only ----------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['studio_bank_accounts', 'studio_bank_checkpoints', 'studio_money_receipts', 'studio_receipt_allocations', 'studio_client_payer_aliases'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('drop policy if exists "owner_full_access" on public.%I', t);
    execute format('create policy "owner_full_access" on public.%I for all to authenticated using (public.studio_os_is_owner()) with check (public.studio_os_is_owner())', t);
    execute format('drop trigger if exists trg_set_updated_at on public.%I', t);
    execute format('create trigger trg_set_updated_at before update on public.%I for each row execute function public.studio_os_set_updated_at()', t);
  end loop;
end $$;

-- Seeds ------------------------------------------------------------------------------------------
insert into public.studio_bank_accounts (name, bank, account_last4, currency, is_company)
values ('RBL Current – Company', 'RBL Bank', '4232', 'INR', true)
on conflict (bank, account_last4) do nothing;

insert into public.studio_bank_checkpoints (account_id, as_of_date, closing_balance, last_txn_date, source)
select a.id, v.d::date, v.bal, v.last::date, 'statement'
from public.studio_bank_accounts a
cross join (values ('2026-03-31', 3170.97, '2026-03-31'), ('2026-12-06', 124012.26, '2026-11-29')) as v(d, bal, last)
where a.bank = 'RBL Bank' and a.account_last4 = '4232'
on conflict (account_id, as_of_date) do nothing;

insert into public.studio_client_payer_aliases (client_id, pattern, is_ambiguous)
select c.id, v.pattern, v.amb
from (values
  ('CompoSecure', 'ARCULUS HOLDINGS', false),
  ('CompoSecure', 'COMPOSECURE', false),
  ('Joshua M. Greene / STR Media', 'JOSHUA M GREENE', false),
  ('Gauranga Das / SMILE CSR Impact Foundation', 'SMILE CSR IMPACT', false),
  ('Uplifting Cinema Pvt. Ltd.', 'WISE PAYMENTS', true)
) as v(client, pattern, amb)
join public.studio_clients c on c.name = v.client and c.archived_at is null
on conflict do nothing;

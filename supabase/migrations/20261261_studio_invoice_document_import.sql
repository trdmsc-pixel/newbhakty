-- Import an already-issued document without allocating a Studio OS number or touching payments.
create or replace function public.studio_import_invoice_document(p jsonb, p_projects uuid[])
returns public.studio_invoices language plpgsql security invoker set search_path = ''
as $$
declare
  inv public.studio_invoices;
  num text := btrim(coalesce(p->>'number',''));
  cid uuid := nullif(p->>'client_id','')::uuid;
  picked uuid[] := coalesce(p_projects,'{}'::uuid[]);
  total_value numeric := round((p->>'total')::numeric,2);
  fx numeric := (p->>'fx_rate')::numeric;
  ccy text := p->>'currency';
  issued date := (p->>'issue_date')::date;
  due date := nullif(p->>'due_date','')::date;
  doc_value jsonb := p->'doc';
  import_hash text := nullif(p->>'sha256','');
begin
  if public.studio_os_is_owner() is not true then raise exception 'not_permitted'; end if;
  if num !~ '^[[:alnum:]][[:alnum:]./_() -]{0,79}$' or num !~ '[0-9]' or upper(num) = 'DRAFT' then
    raise exception 'Enter a valid original invoice number (up to 80 characters).';
  end if;
  if cid is null or not exists(select 1 from public.studio_clients c where c.id=cid and c.archived_at is null) then raise exception 'Select an active billing client.'; end if;
  if cardinality(picked)>30 or exists(
    select 1 from unnest(picked) x(id) left join public.studio_projects q on q.id=x.id and q.archived_at is null
    where q.id is null or q.client_id is distinct from cid
  ) then raise exception 'Every project must belong to the selected client.'; end if;
  if ccy is null or ccy not in ('INR','USD','EUR','GBP','AED','AUD','CAD','SGD','JPY','CHF') or fx is null or fx<=0 or fx>100000 or (ccy='INR' and fx<>1)
    or total_value is null or total_value<=0 or total_value>10000000000 or issued is null or (due is not null and due<issued)
    or import_hash is not null and import_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'Check the invoice dates, currency, exchange rate and amount.';
  end if;
  if doc_value is null or jsonb_typeof(doc_value)<>'object' or length(doc_value::text)>120000
    or jsonb_typeof(doc_value->'lines') is distinct from 'array'
    or coalesce((doc_value->>'total')::numeric,-1)<>total_value then raise exception 'Invalid invoice document.'; end if;
  if jsonb_array_length(doc_value->'lines') not between 1 and 100 or exists(
    select 1 from jsonb_array_elements(doc_value->'lines') x where length(btrim(coalesce(x->>'name',''))) = 0
  ) then raise exception 'Add between 1 and 100 named line items.'; end if;
  -- Same lock as ordinary issuance; imports never increment this counter.
  perform 1 from public.studio_invoice_settings where id=1 for update;
  if exists(select 1 from public.studio_invoices where lower(btrim(number))=lower(num)) then
    raise exception 'Invoice % already exists. Open the existing record instead.',num;
  end if;
  if import_hash is not null and exists(select 1 from public.studio_invoices where source='document_import' and source_id=import_hash) then
    raise exception 'This exact file was already imported. Open the existing invoice instead.';
  end if;
  doc_value := doc_value || jsonb_build_object('number',num,'status','GENERATED','amountPaid',0,'issueDate',issued,'dueDate',due,'currency',ccy,'fxRate',fx,'customerId',cid);
  insert into public.studio_invoices(number, origin, source, source_id, kind,status,client_id,project_id,issue_date,due_date,currency,fx_rate,total,amount_payable,total_in_base,amount_paid,doc,shared_with_client,public_token)
  values(num,'external','document_import',import_hash,'tax_invoice','issued',cid,picked[1],issued,due,ccy,fx,total_value,total_value,round(total_value*fx,2),0,doc_value,false,encode(extensions.gen_random_bytes(18),'hex')) returning * into inv;
  insert into public.studio_invoice_projects(invoice_id,project_id)
    select inv.id, id from unnest(picked) x(id) on conflict do nothing;
  return inv;
end
$$;
revoke all on function public.studio_import_invoice_document(jsonb,uuid[]) from public,anon;
grant execute on function public.studio_import_invoice_document(jsonb,uuid[]) to authenticated;

-- Imported numbers may already occupy a position in today's Studio OS prefix.
-- Skip numbers that genuinely exist, without moving the counter at import time.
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
  if public.studio_os_is_owner() is not true then raise exception 'not_permitted'; end if;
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
  loop
    num := coalesce(s.data->>'invoicePrefix', 'INV-')
      || replace(coalesce(s.data->>'invoiceSuffixBeforeNumber', ''), '{FY}', fy)
      || lpad(seq::text, greatest(length(seq::text), coalesce((s.data->>'invoicePadding')::int, 5)), '0')
      || replace(coalesce(s.data->>'invoiceSuffix', ''), '{FY}', fy);
    if inv.kind = 'credit_note' then num := 'CN-' || num; end if;
    exit when not exists (select 1 from public.studio_invoices i where lower(btrim(i.number))=lower(num));
    seq := seq + 1;
  end loop;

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


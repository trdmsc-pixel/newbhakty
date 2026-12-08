-- Scoped, idempotent receipt recording. The normal ledger triggers derive invoice status.
create table if not exists public.studio_mcp_payment_requests (
  id uuid primary key,
  client_id text not null,
  payload jsonb not null,
  result jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.studio_mcp_payment_requests enable row level security;
revoke all on public.studio_mcp_payment_requests from public, anon, authenticated;

create or replace function public.studio_mcp_record_payment(
  p_client text, p_grant uuid, p_request uuid, p_invoice uuid, p_expected timestamptz,
  p_currency text, p_amount numeric, p_date date, p_receipt uuid, p_reference text, p_preview boolean
) returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  i public.studio_invoices;
  r public.studio_money_receipts;
  prior public.studio_mcp_payment_requests;
  fingerprint jsonb;
  result jsonb;
  applied numeric;
begin
  perform 1 from public.studio_mcp_access_clients
    where id=p_client and grant_id=p_grant and revoked_at is null and 'invoices.payments.write'=any(scopes)
    for share;
  if not found then raise exception 'Payment permission missing or revoked'; end if;
  if p_request is null or p_invoice is null or p_expected is null or p_currency is null
    or p_amount is null or p_amount <= 0 or p_amount > 100000000 or p_amount <> round(p_amount,2)
    or p_date is null or not isfinite(p_date) or p_date > (now() at time zone 'Asia/Kolkata')::date
    or length(coalesce(p_reference,'')) > 160 or p_preview is null
    or (p_receipt is not null and coalesce(p_reference,'') <> '') then
    raise exception 'Invalid payment details';
  end if;
  fingerprint := jsonb_build_object('invoice',p_invoice,'revision',p_expected,'currency',p_currency,
    'amount',p_amount,'date',p_date,'receipt',p_receipt,'reference',coalesce(p_reference,''));
  perform pg_advisory_xact_lock(hashtextextended(p_request::text,0));
  select * into prior from public.studio_mcp_payment_requests where id=p_request;
  if found then
    if prior.client_id<>p_client or prior.payload<>fingerprint then raise exception 'Payment request id already used'; end if;
    return prior.result || jsonb_build_object('replayed',true);
  end if;

  -- Lock receipt before invoice, consistent with the existing allocation RPC.
  if p_receipt is not null then
    select * into r from public.studio_money_receipts where id=p_receipt for update;
    if not found or r.archived_at is not null or r.category<>'client_receipt'
      or r.status not in ('unallocated','partly_allocated') or r.txn_date<>p_date
      or coalesce(r.fx_currency,'INR')<>'INR' or p_currency<>'INR' or r.amount_inr-r.allocated_inr<p_amount
    then raise exception 'Receipt is not eligible for this payment'; end if;
  end if;
  select * into i from public.studio_invoices where id=p_invoice for update;
  if not found or i.number is null or i.kind<>'tax_invoice' or i.status not in ('issued','partly_paid')
    or i.updated_at is distinct from p_expected or i.currency<>p_currency then
    raise exception 'Invoice changed, is closed, or does not accept this currency';
  end if;
  if p_receipt is not null and (r.client_id is null or r.client_id is distinct from i.client_id) then
    raise exception 'Receipt must belong to the invoiced client';
  end if;
  select coalesce(sum(amount_invoice_ccy),0) into applied
    from public.studio_receipt_allocations where invoice_id=i.id and archived_at is null;
  if p_amount > public.studio_invoice_due(i)-applied then raise exception 'Payment exceeds the remaining invoice balance'; end if;
  if exists (
    select 1 from public.studio_receipt_allocations a
      left join public.studio_invoice_payments p on p.id=a.legacy_payment_id
      left join public.studio_money_receipts b on b.id=a.receipt_id
    where a.invoice_id=i.id and a.archived_at is null and (
      (p_receipt is not null and a.receipt_id=p_receipt)
      or (a.amount_invoice_ccy=p_amount and coalesce(p.paid_on,b.txn_date,a.matched_at::date)=p_date)
      or (coalesce(p_reference,'')<>'' and coalesce(p.reference,b.bank_ref)=p_reference)
    )
  ) then raise exception 'Possible duplicate payment; reconcile in Studio OS'; end if;
  result := jsonb_build_object('invoice_id',i.id,'number',i.number,'currency',i.currency,'amount',p_amount,
    'paid_on',p_date,'receipt_id',p_receipt,'balance_after',public.studio_invoice_due(i)-applied-p_amount);
  if p_preview then return result || jsonb_build_object('preview',true,'recorded',false); end if;

  if p_receipt is null then
    insert into public.studio_invoice_payments(id,invoice_id,amount,currency,amount_in_base,paid_on,method,reference,note)
    values(p_request,i.id,p_amount,i.currency,round(p_amount*coalesce(nullif(i.fx_rate,0),1),2),
      p_date,'bank',nullif(p_reference,''),'Recorded via owner-authorized Studio OS MCP (not bank-matched)');
  else
    -- Do not use the auto-reconciliation RPC: it can replace unrelated recorded payments.
    insert into public.studio_receipt_allocations(receipt_id,invoice_id,amount_inr,amount_invoice_ccy,method,matched_by,note)
    values(r.id,i.id,p_amount,p_amount,'manual','studio_mcp','Existing receipt applied via Studio OS MCP');
  end if;
  select * into i from public.studio_invoices where id=p_invoice;
  result := result || jsonb_build_object('recorded',true,'bank_matched',p_receipt is not null,'status',i.status,'amount_paid',i.amount_paid,'outstanding',i.amount_payable);
  perform public.studio_money_log('studio_mcp','invoice',i.id,'Recorded invoice payment via scoped MCP',
    jsonb_build_object('mcp_client_id',p_client,'request_id',p_request,'amount',p_amount,'currency',i.currency,'paid_on',p_date,'receipt_id',p_receipt));
  insert into public.studio_mcp_payment_requests(id,client_id,payload,result) values(p_request,p_client,fingerprint,result);
  return result;
end $$;

revoke all on function public.studio_mcp_record_payment(text,uuid,uuid,uuid,timestamptz,text,numeric,date,uuid,text,boolean) from public, anon, authenticated;
grant execute on function public.studio_mcp_record_payment(text,uuid,uuid,uuid,timestamptz,text,numeric,date,uuid,text,boolean) to service_role;

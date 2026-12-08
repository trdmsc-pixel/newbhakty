-- Rollback fixture; runs against a minimal or full test schema after the migration.
begin;
insert into public.studio_mcp_access_clients(id,name,provider,redirect_uri,auth_method,scopes,grant_id)
values ('fixture-payment-client','Fixture','other','http://localhost/callback','none',
  array['invoices.payments.write'],'66000000-0000-4000-8000-000000000001');
do $$
declare
  invoice_id uuid := '66000000-0000-4000-8000-000000000002';
  request_id uuid := '66000000-0000-4000-8000-000000000003';
  grant_id uuid := '66000000-0000-4000-8000-000000000001';
  rev timestamptz := '2020-01-02T00:00:00Z';
  output jsonb;
  payer uuid := gen_random_uuid();
  bank uuid := gen_random_uuid();
  receipt uuid := gen_random_uuid();
  bank_invoice uuid := gen_random_uuid();
  extra_request uuid := gen_random_uuid();
begin
  insert into public.studio_invoices(id,number,kind,status,currency,total,fx_rate,doc,updated_at)
  values(invoice_id,'PAYMENT-TEST','tax_invoice','issued','INR',100,1,'{}',rev);
  if has_function_privilege('authenticated','public.studio_mcp_record_payment(text,uuid,uuid,uuid,timestamptz,text,numeric,date,uuid,text,boolean)','execute')
    or has_function_privilege('anon','public.studio_mcp_record_payment(text,uuid,uuid,uuid,timestamptz,text,numeric,date,uuid,text,boolean)','execute') then
    raise exception 'Database RPC privilege is too broad';
  end if;
  begin
    perform public.studio_mcp_record_payment('fixture-payment-client',gen_random_uuid(),request_id,invoice_id,rev,'INR',100,'2020-01-03',null,null,false);
    raise exception 'Expected missing grant failure';
  exception when raise_exception then if sqlerrm<>'Payment permission missing or revoked' then raise; end if; end;
  output := public.studio_mcp_record_payment('fixture-payment-client',grant_id,request_id,invoice_id,rev,'INR',100,'2020-01-03',null,null,true);
  if output->>'recorded'<>'false' or exists(select 1 from public.studio_invoice_payments where id=request_id) then raise exception 'Preview wrote payment'; end if;
  begin
    perform public.studio_mcp_record_payment('fixture-payment-client',grant_id,request_id,invoice_id,rev,'INR',101,'2020-01-03',null,null,false);
    raise exception 'Expected overpayment failure';
  exception when raise_exception then if sqlerrm<>'Payment exceeds the remaining invoice balance' then raise; end if; end;
  output := public.studio_mcp_record_payment('fixture-payment-client',grant_id,request_id,invoice_id,rev,'INR',100,'2020-01-03',null,null,false);
  if output->>'status'<>'paid' or (output->>'outstanding')::numeric<>0 or output->>'bank_matched'<>'false' then raise exception 'Payment did not close through the ledger: %',output; end if;
  output := public.studio_mcp_record_payment('fixture-payment-client',grant_id,request_id,invoice_id,rev,'INR',100,'2020-01-03',null,null,false);
  if output->>'replayed'<>'true' or (select count(*) from public.studio_invoice_payments where studio_invoice_payments.invoice_id='66000000-0000-4000-8000-000000000002')<>1 then raise exception 'Replay rewrote payment'; end if;
  insert into public.studio_clients(id,name,organisation) values(payer,'Payment fixture','Payment fixture');
  insert into public.studio_bank_accounts(id,name,bank,account_last4) values(bank,'Fixture','Fixture', '6201');
  insert into public.studio_money_receipts(id,account_id,txn_date,amount_inr,allocated_inr,category,status)
    values(receipt,bank,'2020-01-03',100,0,'client_receipt','unallocated');
  insert into public.studio_invoices(id,number,kind,status,currency,total,fx_rate,doc,updated_at,client_id)
    values(bank_invoice,'BANK-PAYMENT-TEST','tax_invoice','issued','INR',100,1,'{}',rev,payer);
  begin
    perform public.studio_mcp_record_payment('fixture-payment-client',grant_id,extra_request,bank_invoice,rev,'INR',100,'2020-01-03',receipt,null,false);
    raise exception 'Expected missing payer match';
  exception when raise_exception then if sqlerrm<>'Receipt must belong to the invoiced client' then raise; end if; end;
  update public.studio_money_receipts set client_id=payer where id=receipt;
  output := public.studio_mcp_record_payment('fixture-payment-client',grant_id,extra_request,bank_invoice,rev,'INR',100,'2020-01-03',receipt,null,false);
  if output->>'bank_matched'<>'true' or output->>'status'<>'paid'
    or not exists(select 1 from public.studio_receipt_allocations where studio_receipt_allocations.receipt_id=receipt and studio_receipt_allocations.invoice_id=bank_invoice)
    or exists(select 1 from public.studio_invoice_payments where id=extra_request) then raise exception 'Bank payment did not reuse the existing receipt'; end if;
end $$;
rollback;

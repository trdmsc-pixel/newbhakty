-- Rollback for the Money rebuild (20261244 … 20261249). Run as one transaction.
-- Removes only what the rebuild added. Existing tables keep their rows; studio_invoice_payments
-- was never changed, so invoice amounts fall back to what the old code recorded.
begin;
drop trigger if exists trg_invoice_payment_to_alloc_ins on public.studio_invoice_payments;
drop trigger if exists trg_invoice_payment_to_alloc_del on public.studio_invoice_payments;
drop trigger if exists trg_invoice_money_guard on public.studio_invoices;
drop trigger if exists trg_invoice_money_after on public.studio_invoices;
drop table if exists public.studio_receipt_allocations cascade;
drop table if exists public.studio_client_payer_aliases cascade;
drop table if exists public.studio_money_receipts cascade;
drop table if exists public.studio_bank_checkpoints cascade;
drop table if exists public.studio_bank_accounts cascade;
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and (p.proname like 'studio_money%' or p.proname in
             ('studio_suggest_matches', 'studio_suggest_receipts', 'studio_detect_client', 'studio_invoice_due',
              'studio_fy_label', 'studio_client_is_demo')) loop
    execute 'drop function if exists ' || f.sig || ' cascade';
  end loop;
end $$;
drop type if exists public.studio_alloc_method, public.studio_money_source, public.studio_receipt_status, public.studio_receipt_category;
alter table public.studio_invoices drop constraint if exists studio_invoices_origin_check, drop constraint if exists studio_invoices_tds_withheld_check;
-- Columns kept on purpose (harmless, may hold data): studio_clients.is_demo, studio_invoices.origin, studio_invoices.tds_withheld.
-- studio_os_is_owner() keeps its null-safe form (it only tightens the check).
commit;

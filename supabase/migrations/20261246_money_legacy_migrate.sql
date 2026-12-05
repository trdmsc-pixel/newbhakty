-- ============================================================================
-- Money rebuild 3/4: legacy invoice payments → allocations.
-- Each studio_invoice_payments row becomes a 'legacy_migrated' allocation with no
-- receipt ("recorded on invoice, not yet matched to a bank receipt"). Paid amounts
-- recorded on an invoice without any payment row get one gap allocation.
-- Aborts if any invoice's paid amount or status would change.
-- studio_invoice_payments is kept; new rows are redirected into allocations.
-- ============================================================================

create temp table _money_inv_before on commit drop as
  select id, number, status, amount_paid from public.studio_invoices;

insert into public.studio_receipt_allocations (invoice_id, amount_invoice_ccy, amount_inr, method, legacy_payment_id, note, matched_by, matched_at)
select p.invoice_id, p.amount, coalesce(nullif(p.amount_in_base, 0), round(p.amount * coalesce(i.fx_rate, 1), 2)), 'legacy_migrated', p.id,
       nullif(concat_ws(' · ', nullif(p.method, ''), nullif(p.reference, ''), nullif(p.note, '')), ''), 'system', p.paid_on::timestamptz
from public.studio_invoice_payments p
join public.studio_invoices i on i.id = p.invoice_id
where p.amount > 0 and i.status not in ('draft', 'cancelled')
  and not exists (select 1 from public.studio_receipt_allocations a where a.legacy_payment_id = p.id);

insert into public.studio_receipt_allocations (invoice_id, amount_invoice_ccy, amount_inr, method, note, matched_by, matched_at)
select i.id, g.gap, round(g.gap * coalesce(i.fx_rate, 1), 2), 'legacy_migrated',
       'Amount recorded on the invoice without a payment entry', 'system', coalesce(i.updated_at, now())
from public.studio_invoices i
cross join lateral (
  select i.amount_paid - coalesce((select sum(a.amount_invoice_ccy) from public.studio_receipt_allocations a where a.invoice_id = i.id and a.archived_at is null), 0) as gap
) g
where i.status in ('partly_paid', 'paid') and g.gap > 0.5;

-- Derive every live invoice once, then prove nothing moved.
update public.studio_invoices set updated_at = updated_at where status not in ('draft', 'cancelled');

do $$
declare bad text;
begin
  select string_agg(coalesce(i.number, i.id::text) || ': ' || b.status || ' ' || b.amount_paid || ' -> ' || i.status || ' ' || i.amount_paid, '; ') into bad
  from _money_inv_before b join public.studio_invoices i on i.id = b.id
  where b.status not in ('draft', 'cancelled') and (abs(coalesce(b.amount_paid, 0) - i.amount_paid) > 0.01 or b.status <> i.status);
  if bad is not null then
    raise exception 'Legacy migration would change invoices: %', bad;
  end if;
end $$;

-- New payment rows (portal transfer confirmations, imports, old clients) → allocations.
create or replace function public.trg_invoice_payment_to_alloc()
returns trigger language plpgsql security definer set search_path = public as $$
declare inv public.studio_invoices;
begin
  if tg_op = 'INSERT' then
    if new.amount <= 0 then return null; end if;
    select * into inv from public.studio_invoices where id = new.invoice_id;
    if inv.status in ('draft', 'cancelled') then return null; end if;
    insert into public.studio_receipt_allocations (invoice_id, amount_invoice_ccy, amount_inr, method, legacy_payment_id, note, matched_by, matched_at)
    values (new.invoice_id, new.amount, coalesce(nullif(new.amount_in_base, 0), round(new.amount * coalesce(inv.fx_rate, 1), 2)), 'legacy_migrated', new.id,
            nullif(concat_ws(' · ', nullif(new.method, ''), nullif(new.reference, ''), nullif(new.note, '')), ''),
            case when auth.uid() is null then 'system' else 'manual' end, new.paid_on::timestamptz);
    return null;
  end if;
  -- DELETE: retire its allocation (kept, archived) before the FK nulls the link.
  update public.studio_receipt_allocations
     set archived_at = now(), archived_by = case when auth.uid() is null then 'system' else 'manual' end, archive_reason = 'payment entry removed on the invoice'
   where legacy_payment_id = old.id and archived_at is null;
  return old;
end $$;
revoke all on function public.trg_invoice_payment_to_alloc() from public, anon, authenticated;

drop trigger if exists trg_invoice_payment_to_alloc_ins on public.studio_invoice_payments;
create trigger trg_invoice_payment_to_alloc_ins after insert on public.studio_invoice_payments
  for each row execute function public.trg_invoice_payment_to_alloc();
drop trigger if exists trg_invoice_payment_to_alloc_del on public.studio_invoice_payments;
create trigger trg_invoice_payment_to_alloc_del before delete on public.studio_invoice_payments
  for each row execute function public.trg_invoice_payment_to_alloc();

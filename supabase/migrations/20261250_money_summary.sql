-- Money summary for one Indian financial year (April–March). Demo clients never count.
-- Used by the Overview tab, the P&L tab and the money_summary connector tool.
create or replace function public.studio_money_summary(p_fy_start date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  fs date; fe date; res jsonb;
begin
  if not public.studio_money_can() then raise exception 'not_permitted'; end if;
  fs := coalesce(p_fy_start, make_date(extract(year from current_date)::int - case when extract(month from current_date) < 4 then 1 else 0 end, 4, 1));
  fs := make_date(extract(year from fs)::int - case when extract(month from fs) < 4 then 1 else 0 end, 4, 1);
  fe := (fs + interval '1 year - 1 day')::date;

  with rc as (
    select r.*, coalesce(c.is_demo, false) demo
    from public.studio_money_receipts r left join public.studio_clients c on c.id = r.client_id
    where r.archived_at is null and r.txn_date between fs and fe and r.status <> 'ignored'
  ), real_rc as (select * from rc where not demo),
  inv as (
    select i.*, coalesce(c.is_demo, false) demo, c.name client_name, coalesce(c.is_confidential, false) conf,
      case when i.currency = 'INR' then 1 else coalesce(nullif(i.fx_rate, 0), 1) end rate
    from public.studio_invoices i left join public.studio_clients c on c.id = i.client_id
    where i.status in ('issued', 'partly_paid') and i.kind = 'tax_invoice'
  ), open_inv as (select * from inv where not demo and amount_payable > 0.5),
  months as (
    select to_char(m, 'YYYY-MM') ym, to_char(m, 'Mon') lbl from generate_series(fs, fe, interval '1 month') m
  ), legacy as (
    select a.* from public.studio_receipt_allocations a join public.studio_invoices i on i.id = a.invoice_id
    left join public.studio_clients c on c.id = i.client_id
    where a.archived_at is null and a.method = 'legacy_migrated' and not coalesce(c.is_demo, false)
  ), ex as (
    select * from public.studio_expenses where archived_at is null and paid_on between fs and fe
  ), cp as (
    select b.name, b.bank, b.account_last4, k.as_of_date, k.closing_balance, k.last_txn_date
    from public.studio_bank_accounts b left join lateral (
      select * from public.studio_bank_checkpoints k where k.account_id = b.id and k.archived_at is null order by as_of_date desc limit 1) k on true
    where b.archived_at is null order by b.is_company desc, b.created_at limit 1
  )
  select jsonb_build_object(
    'fy', public.studio_fy_label(fs), 'fy_start', fs, 'fy_end', fe, 'as_of', current_date,
    'received', (select jsonb_build_object(
        'total_inr', coalesce(sum(amount_inr), 0),
        'client_receipts_inr', coalesce(sum(amount_inr) filter (where category = 'client_receipt'), 0),
        'other_inr', coalesce(sum(amount_inr) filter (where category <> 'client_receipt'), 0),
        'count', count(*),
        'matched_inr', coalesce(sum(allocated_inr), 0),
        'unmatched_inr', coalesce(sum(amount_inr - allocated_inr) filter (where status in ('unallocated', 'partly_allocated')), 0),
        'unmatched_count', count(*) filter (where status in ('unallocated', 'partly_allocated')),
        'unidentified_count', count(*) filter (where client_id is null and category = 'client_receipt' and status in ('unallocated', 'partly_allocated')))
      from real_rc),
    'by_category', (select coalesce(jsonb_agg(jsonb_build_object('category', category, 'inr', s) order by s desc), '[]') from (
        select category, sum(amount_inr) s from real_rc group by 1) x),
    'by_month', (select jsonb_agg(jsonb_build_object('month', m.ym, 'label', m.lbl,
        'matched_inr', coalesce((select sum(allocated_inr) from real_rc where to_char(txn_date, 'YYYY-MM') = m.ym), 0),
        'unmatched_inr', coalesce((select sum(amount_inr - allocated_inr) from real_rc where to_char(txn_date, 'YYYY-MM') = m.ym), 0)) order by m.ym) from months m),
    'top_clients', (select coalesce(jsonb_agg(x order by (x->>'inr')::numeric desc), '[]') from (
        select jsonb_build_object('client_id', c.id, 'name', c.name, 'confidential', coalesce(c.is_confidential, false), 'inr', sum(r.amount_inr), 'count', count(*)) x
        from real_rc r join public.studio_clients c on c.id = r.client_id group by c.id, c.name, c.is_confidential
        order by sum(r.amount_inr) desc limit 8) t),
    'outstanding', (select jsonb_build_object(
        'total_inr', coalesce(round(sum(amount_payable * rate), 2), 0),
        'count', count(*),
        'overdue_count', count(*) filter (where due_date < current_date),
        'overdue_inr', coalesce(round(sum(amount_payable * rate) filter (where due_date < current_date), 2), 0),
        'over_30_count', count(*) filter (where due_date < current_date - 30),
        'by_currency', coalesce((select jsonb_agg(jsonb_build_object('currency', currency, 'amount', a, 'inr', i)) from (
            select currency, sum(amount_payable) a, round(sum(amount_payable * rate), 2) i from open_inv group by 1) y), '[]'),
        'invoices', coalesce((select jsonb_agg(jsonb_build_object('invoice_id', id, 'number', number, 'client', client_name, 'confidential', conf,
            'currency', currency, 'outstanding', amount_payable, 'outstanding_inr', round(amount_payable * rate, 2), 'due_date', due_date,
            'days_overdue', greatest(0, current_date - due_date), 'status', status, 'origin', origin) order by due_date nulls last) from open_inv), '[]'))
      from open_inv),
    'recorded_not_matched', (select jsonb_build_object('count', count(*), 'inr', coalesce(sum(amount_inr), 0)) from legacy),
    'expenses', (select jsonb_build_object(
        'inr', coalesce(sum(amount) filter (where coalesce(currency, 'INR') = 'INR'), 0),
        'other_currency', coalesce(jsonb_agg(jsonb_build_object('currency', currency, 'amount', amount)) filter (where coalesce(currency, 'INR') <> 'INR'), '[]'),
        'count', count(*),
        'by_category', coalesce((select jsonb_agg(jsonb_build_object('category', category, 'inr', s) order by s desc) from (
            select category, sum(amount) s from ex where coalesce(currency, 'INR') = 'INR' group by 1) z), '[]'))
      from ex),
    'bank', (select to_jsonb(cp) from cp),
    'demo_excluded', jsonb_build_object(
        'receipts_inr', (select coalesce(sum(amount_inr), 0) from rc where demo),
        'open_invoices', (select count(*) from inv where demo))
  ) into res;
  res := res || jsonb_build_object('net_inr', ((res->'received'->>'client_receipts_inr')::numeric - (res->'expenses'->>'inr')::numeric));
  return res;
end $$;
revoke all on function public.studio_money_summary(date) from public, anon;
grant execute on function public.studio_money_summary(date) to authenticated, service_role;

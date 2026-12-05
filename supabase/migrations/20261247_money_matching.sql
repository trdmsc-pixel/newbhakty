-- ============================================================================
-- Money rebuild 4/4: matching engine + the RPCs the UI and the Claude connector share.
-- One implementation in Postgres; both callers use it (owner session or service role).
-- ============================================================================

alter table public.studio_receipt_allocations
  add column if not exists replaced_by uuid references public.studio_receipt_allocations(id) on delete set null,
  add column if not exists remainder_of uuid references public.studio_receipt_allocations(id) on delete set null;

create or replace function public.studio_money_fmt(n numeric)
returns text language sql immutable as $$
  select regexp_replace(to_char(round(coalesce(n, 0), 2), 'FM999,999,999,990.00'), '\.00$', '');
$$;

create or replace function public.studio_money_norm(t text)
returns text language sql immutable as $$
  select lower(regexp_replace(coalesce(t, ''), '[^A-Za-z0-9]', '', 'g'));
$$;

-- Client detection from bank payer text --------------------------------------------------
create or replace function public.studio_detect_client(p_text text)
returns table (client_id uuid, is_ambiguous boolean, pattern text)
language sql stable security definer set search_path = public as $$
  select a.client_id, a.is_ambiguous, a.pattern
  from public.studio_client_payer_aliases a
  join public.studio_clients c on c.id = a.client_id and c.archived_at is null
  where a.archived_at is null and coalesce(p_text, '') <> ''
    and public.studio_money_norm(p_text) like '%' || a.pattern_norm || '%'
  order by length(a.pattern_norm) desc, a.is_ambiguous asc
  limit 1;
$$;

-- Date score: receipts from 7 days before issue onwards score high (recent preferred);
-- earlier receipts are a soft penalty, not excluded.
create or replace function public.studio_money_date_score(p_days int)
returns numeric language sql immutable as $$
  select case when p_days >= -7 then 1 - least(greatest(p_days, 0), 180) / 360.0
              else 0.3 * greatest(0, 1 - (-p_days - 7) / 120.0) end;
$$;

create or replace function public.studio_money_days_text(p_days int)
returns text language sql immutable as $$
  select case when p_days = 0 then 'same day as issue'
              when p_days > 0 then p_days || ' day' || case when p_days = 1 then '' else 's' end || ' after issue'
              else -p_days || ' day' || case when p_days = -1 then '' else 's' end || ' before issue' end;
$$;

-- Open invoice amounts (invoice currency).
create or replace function public.studio_money_invoice_amounts(p_invoice uuid)
returns table (due numeric, bank_paid numeric, legacy_paid numeric)
language sql stable security definer set search_path = public as $$
  select public.studio_invoice_due(i),
    coalesce((select sum(a.amount_invoice_ccy) from public.studio_receipt_allocations a where a.invoice_id = i.id and a.archived_at is null and a.method <> 'legacy_migrated'), 0),
    coalesce((select sum(a.amount_invoice_ccy) from public.studio_receipt_allocations a where a.invoice_id = i.id and a.archived_at is null and a.method = 'legacy_migrated'), 0)
  from public.studio_invoices i where i.id = p_invoice;
$$;

-- Receipt → candidate invoices -----------------------------------------------------------------
create or replace function public.studio_suggest_matches(p_receipt uuid, p_limit int default 8)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  r public.studio_money_receipts;
  ccy text; rem_inr numeric; rem numeric; tol numeric; cl uuid; v_out jsonb;
begin
  if not public.studio_money_can() then raise exception 'not_permitted'; end if;
  select * into r from public.studio_money_receipts where id = p_receipt;
  if r.id is null then raise exception 'Receipt not found'; end if;
  rem_inr := r.amount_inr - r.allocated_inr;
  if rem_inr <= 0.01 or r.archived_at is not null or r.status = 'ignored' then return '[]'::jsonb; end if;
  ccy := coalesce(r.fx_currency, 'INR');
  rem := case when r.fx_currency is null then rem_inr else round(r.fx_amount * rem_inr / r.amount_inr, 2) end;
  tol := case when ccy = 'INR' then greatest(500, rem * 0.005) else 0.01 end;
  cl := coalesce(r.client_id, r.suggested_client_id);

  with inv as (
    select i.id, i.number, i.currency, i.issue_date, i.due_date, i.client_id, c.name as client_name, c.is_demo, m.due, m.bank_paid, m.legacy_paid,
           m.due - m.bank_paid as matchable,
           (r.txn_date - i.issue_date) as days,
           case when r.client_id is not null and i.client_id = r.client_id then 1.0
                when r.suggested_client_id is not null and i.client_id = r.suggested_client_id then 0.7
                else 0.3 end as cscore,
           case when r.client_id is not null and i.client_id = r.client_id then 'same client'
                when r.suggested_client_id is not null and i.client_id = r.suggested_client_id then 'suggested client (shared payer)'
                else 'client: ' || coalesce(c.name, 'none') end as ctext
    from public.studio_invoices i
    left join public.studio_clients c on c.id = i.client_id
    cross join lateral public.studio_money_invoice_amounts(i.id) m
    where i.status not in ('draft', 'cancelled') and i.currency = ccy
      and (cl is null or i.client_id = cl)
      and m.due - m.bank_paid > 0.01
  ),
  singles as (
    select 'single' as kind,
      jsonb_build_array(jsonb_build_object('invoice_id', id, 'number', number, 'amount_invoice_ccy', least(rem, matchable), 'client', client_name, 'issue_date', issue_date)) as invoices,
      round((0.5 * (case when abs(rem - matchable) <= tol then 1.0 when rem < matchable then 0.45 else 0.35 end) + 0.3 * cscore + 0.2 * public.studio_money_date_score(days))::numeric, 3) as score,
      concat_ws(' · ',
        case when abs(rem - matchable) <= tol then 'exact ' || ccy || ' ' || public.studio_money_fmt(matchable)
             when rem < matchable then 'part payment: ' || ccy || ' ' || public.studio_money_fmt(rem) || ' of ' || public.studio_money_fmt(matchable)
             else 'covers ' || ccy || ' ' || public.studio_money_fmt(matchable) || ', ' || public.studio_money_fmt(rem - matchable) || ' left over' end,
        ctext, public.studio_money_days_text(days),
        case when legacy_paid > 0 then 'confirms recorded payment of ' || ccy || ' ' || public.studio_money_fmt(legacy_paid) end,
        case when rem < matchable - tol and (matchable - rem) between matchable * 0.009 and matchable * 0.11 then 'short by ' || public.studio_money_fmt(matchable - rem) || ', TDS deducted?' end) as reason,
      legacy_paid > 0 as confirms_legacy,
      case when rem < matchable - tol and (matchable - rem) between matchable * 0.009 and matchable * 0.11 then round(matchable - rem, 2) end as tds_shortfall,
      abs(rem - matchable) <= tol as exact
    from inv
  ),
  pairs as (
    select 'combo' as kind,
      jsonb_build_array(
        jsonb_build_object('invoice_id', a.id, 'number', a.number, 'amount_invoice_ccy', a.matchable, 'client', a.client_name, 'issue_date', a.issue_date),
        jsonb_build_object('invoice_id', b.id, 'number', b.number, 'amount_invoice_ccy', b.matchable, 'client', b.client_name, 'issue_date', b.issue_date)) as invoices,
      round((0.5 * 0.95 + 0.3 * least(a.cscore, b.cscore) + 0.2 * least(public.studio_money_date_score(a.days), public.studio_money_date_score(b.days)))::numeric, 3) as score,
      'exact ' || ccy || ' ' || public.studio_money_fmt(rem) || ' = ' || a.number || ' + ' || b.number || ' · ' || a.ctext as reason,
      (a.legacy_paid + b.legacy_paid) > 0 as confirms_legacy, null::numeric as tds_shortfall, true as exact
    from inv a join inv b on a.id < b.id and a.client_id = b.client_id
    where cl is not null and abs(rem - (a.matchable + b.matchable)) <= tol
  ),
  triples as (
    select 'combo' as kind,
      jsonb_build_array(
        jsonb_build_object('invoice_id', a.id, 'number', a.number, 'amount_invoice_ccy', a.matchable, 'client', a.client_name, 'issue_date', a.issue_date),
        jsonb_build_object('invoice_id', b.id, 'number', b.number, 'amount_invoice_ccy', b.matchable, 'client', b.client_name, 'issue_date', b.issue_date),
        jsonb_build_object('invoice_id', c.id, 'number', c.number, 'amount_invoice_ccy', c.matchable, 'client', c.client_name, 'issue_date', c.issue_date)) as invoices,
      round((0.5 * 0.9 + 0.3 * least(a.cscore, b.cscore, c.cscore) + 0.2 * least(public.studio_money_date_score(a.days), public.studio_money_date_score(b.days), public.studio_money_date_score(c.days)))::numeric, 3) as score,
      'exact ' || ccy || ' ' || public.studio_money_fmt(rem) || ' = ' || a.number || ' + ' || b.number || ' + ' || c.number || ' · ' || a.ctext as reason,
      (a.legacy_paid + b.legacy_paid + c.legacy_paid) > 0 as confirms_legacy, null::numeric as tds_shortfall, true as exact
    from inv a join inv b on a.id < b.id and a.client_id = b.client_id join inv c on b.id < c.id and c.client_id = a.client_id
    where cl is not null and abs(rem - (a.matchable + b.matchable + c.matchable)) <= tol
  ),
  allc as (select * from singles union all select * from pairs union all select * from triples)
  select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'invoices', invoices, 'score', score, 'reason', reason,
           'confirms_legacy', confirms_legacy, 'tds_shortfall', tds_shortfall, 'exact', exact) order by score desc), '[]'::jsonb)
    into v_out
  from (select * from allc order by score desc limit greatest(1, coalesce(p_limit, 8))) x;
  return v_out;
end $$;

-- Invoice → candidate receipts -----------------------------------------------------------------
create or replace function public.studio_suggest_receipts(p_invoice uuid, p_limit int default 8)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  i public.studio_invoices; m record; matchable numeric; tol numeric; v_out jsonb;
begin
  if not public.studio_money_can() then raise exception 'not_permitted'; end if;
  select * into i from public.studio_invoices where id = p_invoice;
  if i.id is null then raise exception 'Invoice not found'; end if;
  if i.status in ('draft', 'cancelled') then return '[]'::jsonb; end if;
  select * into m from public.studio_money_invoice_amounts(i.id);
  matchable := m.due - m.bank_paid;
  if matchable <= 0.01 then return '[]'::jsonb; end if;
  tol := case when i.currency = 'INR' then greatest(500, matchable * 0.005) else 0.01 end;

  with rec as (
    select r.id, r.txn_date, r.payer_label, r.amount_inr, r.fx_currency, r.fx_amount, r.fx_rate, r.bank_ref,
           r.amount_inr - r.allocated_inr as rem_inr,
           case when r.fx_currency is null then r.amount_inr - r.allocated_inr else round(r.fx_amount * (r.amount_inr - r.allocated_inr) / r.amount_inr, 2) end as rem,
           (r.txn_date - i.issue_date) as days,
           case when r.client_id = i.client_id then 1.0 when r.suggested_client_id = i.client_id then 0.7 else 0.3 end as cscore,
           case when r.client_id = i.client_id then 'same client' when r.suggested_client_id = i.client_id then 'suggested client (shared payer)' else 'client not identified' end as ctext
    from public.studio_money_receipts r
    where r.archived_at is null and r.status in ('unallocated', 'partly_allocated') and r.category = 'client_receipt'
      and coalesce(r.fx_currency, 'INR') = i.currency
      and (r.client_id = i.client_id or r.suggested_client_id = i.client_id or (r.client_id is null and r.suggested_client_id is null))
      and r.amount_inr - r.allocated_inr > 0.01
  ),
  singles as (
    select jsonb_build_array(jsonb_build_object('receipt_id', id, 'txn_date', txn_date, 'payer_label', payer_label, 'amount_inr', amount_inr, 'bank_ref', bank_ref,
             'fx_currency', fx_currency, 'fx_amount', fx_amount, 'fx_rate', fx_rate, 'amount_invoice_ccy', least(rem, matchable))) as receipts,
      round((0.5 * (case when abs(rem - matchable) <= tol then 1.0 when rem < matchable then 0.45 else 0.35 end) + 0.3 * cscore + 0.2 * public.studio_money_date_score(days))::numeric, 3) as score,
      concat_ws(' · ',
        case when abs(rem - matchable) <= tol then 'exact ' || i.currency || ' ' || public.studio_money_fmt(matchable)
             when rem < matchable then 'part payment: ' || i.currency || ' ' || public.studio_money_fmt(rem) || ' of ' || public.studio_money_fmt(matchable)
             else 'receipt is larger: ' || i.currency || ' ' || public.studio_money_fmt(rem) end,
        ctext, public.studio_money_days_text(days),
        case when m.legacy_paid > 0 then 'confirms recorded payment' end,
        case when rem < matchable - tol and (matchable - rem) between matchable * 0.009 and matchable * 0.11 then 'short by ' || public.studio_money_fmt(matchable - rem) || ', TDS deducted?' end) as reason,
      case when rem < matchable - tol and (matchable - rem) between matchable * 0.009 and matchable * 0.11 then round(matchable - rem, 2) end as tds_shortfall,
      abs(rem - matchable) <= tol as exact
    from rec
  ),
  pairs as (
    select jsonb_build_array(
             jsonb_build_object('receipt_id', a.id, 'txn_date', a.txn_date, 'payer_label', a.payer_label, 'amount_inr', a.amount_inr, 'bank_ref', a.bank_ref, 'fx_currency', a.fx_currency, 'fx_amount', a.fx_amount, 'fx_rate', a.fx_rate, 'amount_invoice_ccy', a.rem),
             jsonb_build_object('receipt_id', b.id, 'txn_date', b.txn_date, 'payer_label', b.payer_label, 'amount_inr', b.amount_inr, 'bank_ref', b.bank_ref, 'fx_currency', b.fx_currency, 'fx_amount', b.fx_amount, 'fx_rate', b.fx_rate, 'amount_invoice_ccy', b.rem)) as receipts,
      round((0.5 * 0.9 + 0.3 * least(a.cscore, b.cscore) + 0.2 * least(public.studio_money_date_score(a.days), public.studio_money_date_score(b.days)))::numeric, 3) as score,
      'two receipts add up to ' || i.currency || ' ' || public.studio_money_fmt(matchable) || ' · ' || a.ctext as reason,
      null::numeric as tds_shortfall, true as exact
    from rec a join rec b on a.id < b.id
    where abs((a.rem + b.rem) - matchable) <= tol
  ),
  allc as (select * from singles union all select * from pairs)
  select coalesce(jsonb_agg(jsonb_build_object('receipts', receipts, 'score', score, 'reason', reason, 'tds_shortfall', tds_shortfall, 'exact', exact,
           'confirms_legacy', m.legacy_paid > 0) order by score desc), '[]'::jsonb)
    into v_out
  from (select * from allc order by score desc limit greatest(1, coalesce(p_limit, 8))) x;
  return v_out;
end $$;

-- Allocate (full or partial). Retires "recorded on invoice" legacy rows it replaces. -------------
create or replace function public.studio_money_allocate(
  p_receipt uuid, p_invoice uuid,
  p_amount_invoice_ccy numeric default null, p_amount_inr numeric default null,
  p_method text default 'manual', p_confidence numeric default null, p_actor text default 'manual',
  p_tds_invoice_ccy numeric default null, p_allow_over boolean default false, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r public.studio_money_receipts; i public.studio_invoices; m record;
  rem_inr numeric; rem_fx numeric; rate numeric; amt numeric; amt_inr numeric; room numeric;
  l record; new_id uuid; retired int := 0; over_retired boolean := false; retired_ids uuid[] := '{}'; ccy text;
begin
  if not public.studio_money_can() then raise exception 'not_permitted'; end if;
  select * into r from public.studio_money_receipts where id = p_receipt for update;
  if r.id is null or r.archived_at is not null then raise exception 'Receipt not found'; end if;
  select * into i from public.studio_invoices where id = p_invoice for update;
  if i.id is null then raise exception 'Invoice not found'; end if;
  if i.status in ('draft', 'cancelled') then raise exception 'Invoice % is %, so it cannot take payments', coalesce(i.number, '(draft)'), i.status; end if;

  if p_tds_invoice_ccy is not null then
    if p_tds_invoice_ccy < 0 or p_tds_invoice_ccy > i.total then raise exception 'TDS amount looks wrong'; end if;
    update public.studio_invoices set tds_withheld = round(p_tds_invoice_ccy, 2) where id = i.id returning * into i;
    perform public.studio_money_log(p_actor, 'invoice', i.id, coalesce(i.number, 'invoice') || ': client deducted TDS ' || i.currency || ' ' || public.studio_money_fmt(p_tds_invoice_ccy),
      jsonb_build_object('tds_withheld', p_tds_invoice_ccy));
  end if;

  ccy := coalesce(r.fx_currency, 'INR');
  rem_inr := r.amount_inr - r.allocated_inr;
  if rem_inr <= 0.01 and not p_allow_over then raise exception 'This receipt is already fully matched'; end if;
  rate := case when r.fx_currency is not null then coalesce(r.fx_rate, r.amount_inr / r.fx_amount) end;
  rem_fx := case when r.fx_currency is not null then round(r.fx_amount * rem_inr / r.amount_inr, 2) end;
  select * into m from public.studio_money_invoice_amounts(i.id);

  if ccy = i.currency then
    amt := coalesce(p_amount_invoice_ccy, least(coalesce(rem_fx, rem_inr), m.due - m.bank_paid));
    amt_inr := coalesce(p_amount_inr,
      case when i.currency = 'INR' then amt
           when amt >= rem_fx - 0.01 then rem_inr
           else round(amt * rate, 2) end);
  else
    if p_amount_invoice_ccy is null then
      raise exception 'Receipt is in % and the invoice in %: give amount_invoice_ccy', ccy, i.currency;
    end if;
    amt := p_amount_invoice_ccy;
    amt_inr := coalesce(p_amount_inr, least(rem_inr, round(amt * coalesce(nullif(i.fx_rate, 0), 1), 2)));
  end if;
  if amt is null or amt <= 0 then raise exception 'Nothing left to allocate on %', coalesce(i.number, 'this invoice'); end if;

  room := m.due - m.bank_paid - m.legacy_paid;
  -- A recorded payment that is this same bank credit (same amount, and the same rupee figure
  -- or within 10 days) is confirmed: replace it rather than count the money twice.
  for l in select * from public.studio_receipt_allocations
           where invoice_id = i.id and archived_at is null and method = 'legacy_migrated'
             and abs(amount_invoice_ccy - amt) <= 0.5
             and (abs(amount_inr - amt_inr) <= 1 or abs(matched_at::date - r.txn_date) <= 10)
           order by abs(matched_at::date - r.txn_date), created_at limit 1 loop
    update public.studio_receipt_allocations set archived_at = now(), archived_by = p_actor,
      archive_reason = 'confirmed by bank receipt of ' || to_char(r.txn_date, 'DD Mon YYYY')
    where id = l.id;
    retired := retired + 1;
    retired_ids := retired_ids || l.id;
    room := room + l.amount_invoice_ccy;
  end loop;
  -- Make room by retiring other legacy "recorded on invoice" rows, oldest first.
  if amt > room + 0.5 then
    for l in select * from public.studio_receipt_allocations
             where invoice_id = i.id and archived_at is null and method = 'legacy_migrated'
             order by matched_at, created_at loop
      exit when amt <= room + 0.5;
      update public.studio_receipt_allocations set archived_at = now(), archived_by = p_actor,
        archive_reason = 'replaced by bank receipt of ' || to_char(r.txn_date, 'DD Mon YYYY')
      where id = l.id;
      retired := retired + 1;
      retired_ids := retired_ids || l.id;
      room := room + l.amount_invoice_ccy;
      over_retired := true;
    end loop;
  end if;

  insert into public.studio_receipt_allocations (receipt_id, invoice_id, amount_inr, amount_invoice_ccy, method, confidence, matched_by, note, allow_over)
  values (r.id, i.id, round(amt_inr, 2), round(amt, 2), p_method::public.studio_alloc_method, p_confidence, p_actor, p_note, p_allow_over)
  returning id into new_id;

  if retired > 0 then
    update public.studio_receipt_allocations set replaced_by = new_id where id = any (retired_ids);
    -- Over-retired? Put the difference back as a remainder legacy row.
    if over_retired and room - amt > 0.5 then
      insert into public.studio_receipt_allocations (invoice_id, amount_invoice_ccy, amount_inr, method, matched_by, note, remainder_of)
      values (i.id, round(room - amt, 2), round((room - amt) * coalesce(nullif(i.fx_rate, 0), 1), 2), 'legacy_migrated', 'system',
              'Remainder of recorded payment not yet matched to a bank receipt', new_id);
    end if;
  end if;

  select * into i from public.studio_invoices where id = i.id;
  select * into r from public.studio_money_receipts where id = r.id;
  return jsonb_build_object('allocation_id', new_id, 'invoice', i.number, 'invoice_status', i.status, 'invoice_paid', i.amount_paid,
    'invoice_currency', i.currency, 'amount_invoice_ccy', round(amt, 2), 'amount_inr', round(amt_inr, 2),
    'receipt_status', r.status, 'receipt_allocated_inr', r.allocated_inr, 'retired_recorded_payments', retired);
end $$;

-- Unallocate (kept, archived, with a reason). Restores any legacy rows it had replaced. ----------
create or replace function public.studio_money_unallocate(p_allocation uuid, p_reason text, p_actor text default 'manual')
returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.studio_receipt_allocations; restored int := 0;
begin
  if not public.studio_money_can() then raise exception 'not_permitted'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason for unmatching'; end if;
  select * into a from public.studio_receipt_allocations where id = p_allocation for update;
  if a.id is null or a.archived_at is not null then raise exception 'Allocation not found'; end if;
  update public.studio_receipt_allocations set archived_at = now(), archived_by = p_actor, archive_reason = left(p_reason, 300) where id = a.id;
  update public.studio_receipt_allocations set archived_at = now(), archived_by = 'system', archive_reason = 'bank match undone'
   where remainder_of = a.id and archived_at is null;
  update public.studio_receipt_allocations set archived_at = null, archived_by = null, archive_reason = null, replaced_by = null
   where replaced_by = a.id and archived_at is not null;
  get diagnostics restored = row_count;
  return jsonb_build_object('unallocated', a.id, 'restored_recorded_payments', restored);
end $$;

-- Auto-allocate: only one exact candidate, same client (non-ambiguous), same currency,
-- no recorded payment involved, and no other open receipt also fits that invoice.
create or replace function public.studio_money_auto_allocate(p_receipt uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r public.studio_money_receipts; s jsonb; exact jsonb; inv_id uuid; amt numeric; tol numeric; others int;
begin
  if not public.studio_money_can() then raise exception 'not_permitted'; end if;
  select * into r from public.studio_money_receipts where id = p_receipt;
  if r.id is null or r.client_id is null or r.category <> 'client_receipt' or r.status <> 'unallocated' or r.archived_at is not null then
    return null;
  end if;
  s := public.studio_suggest_matches(r.id, 50);
  select coalesce(jsonb_agg(x), '[]'::jsonb) into exact
  from jsonb_array_elements(s) x
  where (x->>'exact')::boolean and x->>'kind' = 'single'
    and exists (select 1 from public.studio_invoices i where i.id = (x->'invoices'->0->>'invoice_id')::uuid and i.client_id = r.client_id);
  if jsonb_array_length(exact) <> 1 or (exact->0->>'confirms_legacy')::boolean then
    return null;
  end if;
  inv_id := (exact->0->'invoices'->0->>'invoice_id')::uuid;
  amt := (exact->0->'invoices'->0->>'amount_invoice_ccy')::numeric;
  tol := case when coalesce(r.fx_currency, 'INR') = 'INR' then greatest(500, amt * 0.005) else 0.01 end;
  -- Reverse check: another open receipt that fits this invoice exactly makes it ambiguous.
  select count(*) into others
  from public.studio_money_receipts o
  where o.id <> r.id and o.archived_at is null and o.status in ('unallocated', 'partly_allocated') and o.category = 'client_receipt'
    and coalesce(o.fx_currency, 'INR') = coalesce(r.fx_currency, 'INR')
    and (o.client_id = r.client_id or o.suggested_client_id = r.client_id)
    and abs((case when o.fx_currency is null then o.amount_inr - o.allocated_inr else o.fx_amount * (o.amount_inr - o.allocated_inr) / o.amount_inr end) - amt) <= tol;
  if others > 0 then return null; end if;
  return public.studio_money_allocate(r.id, inv_id, null, null, 'auto_exact', 1, 'system_auto_match', null, false, null);
end $$;

-- Resolve a client by id or by name / organisation.
create or replace function public.studio_money_find_client(p_id uuid, p_name text)
returns uuid language plpgsql stable security definer set search_path = public as $$
declare cid uuid; n int;
begin
  if p_id is not null then return p_id; end if;
  if coalesce(trim(p_name), '') = '' then return null; end if;
  select id into cid from public.studio_clients
   where archived_at is null and (lower(name) = lower(trim(p_name)) or lower(organisation) = lower(trim(p_name))) limit 1;
  if cid is not null then return cid; end if;
  select count(*), min(id::text)::uuid into n, cid from public.studio_clients
   where archived_at is null and (name ilike '%' || trim(p_name) || '%' or organisation ilike '%' || trim(p_name) || '%');
  if n = 1 then return cid; end if;
  return null;
end $$;

-- One receipt upsert (internal). ----------------------------------------------------------------------
create or replace function public.studio_money__upsert_one(p jsonb, p_actor text, p_batch uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  acc uuid; d date; amt numeric; ref text; narr text; payer text;
  fxc text; fxa numeric; fxr numeric; cl uuid; cl_by text; sug uuid; det record; proj uuid; cat text;
  ex public.studio_money_receipts; rid uuid; st text := 'created'; auto jsonb; changed boolean := false; cname text;
begin
  if p ? 'account_id' and nullif(p->>'account_id', '') is not null then
    select id into acc from public.studio_bank_accounts where id = (p->>'account_id')::uuid and archived_at is null;
  else
    select id into acc from public.studio_bank_accounts where account_last4 = coalesce(nullif(p->>'account_last4', ''), '4232') and archived_at is null order by is_company desc limit 1;
  end if;
  if acc is null then raise exception 'Unknown bank account %', coalesce(p->>'account_last4', p->>'account_id'); end if;
  d := nullif(p->>'txn_date', '')::date;
  if d is null then raise exception 'txn_date is required'; end if;
  amt := round(nullif(p->>'amount_inr', '')::numeric, 2);
  if amt is null or amt <= 0 then raise exception 'amount_inr must be a positive number'; end if;
  ref := nullif(regexp_replace(trim(coalesce(p->>'bank_ref', '')), '\s+', '', 'g'), '');
  narr := coalesce(p->>'narration', '');
  payer := nullif(trim(coalesce(p->>'payer_label', '')), '');
  fxc := nullif(upper(trim(coalesce(p->>'fx_currency', ''))), '');
  if fxc = 'INR' then fxc := null; end if;
  fxa := case when fxc is not null then round(nullif(p->>'fx_amount', '')::numeric, 2) end;
  if fxc is not null and (fxa is null or fxa <= 0) then raise exception 'fx_amount is required with fx_currency'; end if;
  fxr := case when fxc is not null then coalesce(nullif(p->>'fx_rate', '')::numeric, round(amt / fxa, 6)) end;
  cat := coalesce(nullif(p->>'category', ''), 'client_receipt');

  -- Client: explicit, then alias on payer text, then alias on narration.
  cl := public.studio_money_find_client(nullif(p->>'client_id', '')::uuid, p->>'client_name');
  if cl is not null then cl_by := 'given';
  elsif nullif(p->>'client_name', '') is not null then cl_by := 'client_name_not_found';
  end if;
  if cl is null then
    select * into det from public.studio_detect_client(coalesce(payer, '') || ' ' || narr);
    if det.client_id is not null then
      if det.is_ambiguous then sug := det.client_id; cl_by := 'alias_suggestion:' || det.pattern;
      else cl := det.client_id; cl_by := 'alias:' || det.pattern; end if;
    end if;
  end if;
  if nullif(p->>'project_id', '') is not null then proj := (p->>'project_id')::uuid;
  elsif nullif(p->>'project_code', '') is not null then
    select id into proj from public.studio_projects where upper(code) = upper(trim(p->>'project_code')) and archived_at is null limit 1;
  end if;

  -- Find an existing row: bank ref, then the fallback key, then a manual row without a ref.
  if ref is not null then
    select * into ex from public.studio_money_receipts where account_id = acc and bank_ref = ref;
  end if;
  if ex.id is null then
    select * into ex from public.studio_money_receipts
     where account_id = acc and bank_ref is null and txn_date = d and amount_inr = amt and narration_norm = public.studio_money_norm(narr);
  end if;
  if ex.id is null and ref is not null then
    select * into ex from public.studio_money_receipts
     where account_id = acc and bank_ref is null and source = 'manual' and archived_at is null and amount_inr = amt and abs(txn_date - d) <= 3
     order by abs(txn_date - d) limit 1;
  end if;

  if ex.id is not null then
    rid := ex.id; st := 'already_existed';
    if (ref is not null and ex.bank_ref is null) or (ex.payer_label is null and payer is not null) or (ex.value_date is null and nullif(p->>'value_date', '') is not null)
       or (ex.fx_currency is null and fxc is not null) or (ex.fx_charges_inr is null and nullif(p->>'fx_charges_inr', '') is not null)
       or (ex.client_id is null and cl is not null) or (ex.narration = '' and narr <> '') then
      update public.studio_money_receipts set
        bank_ref = coalesce(bank_ref, ref),
        narration = case when narration = '' or (bank_ref is null and ref is not null and source = 'manual') then coalesce(nullif(narr, ''), narration) else narration end,
        payer_label = coalesce(payer_label, payer),
        value_date = coalesce(value_date, nullif(p->>'value_date', '')::date),
        fx_currency = coalesce(fx_currency, fxc), fx_amount = coalesce(fx_amount, fxa), fx_rate = coalesce(fx_rate, fxr),
        fx_charges_inr = coalesce(fx_charges_inr, nullif(p->>'fx_charges_inr', '')::numeric),
        client_id = coalesce(client_id, cl), suggested_client_id = case when client_id is null and cl is null then coalesce(suggested_client_id, sug) else suggested_client_id end,
        txn_date = case when source = 'manual' and bank_ref is null and ref is not null then d else txn_date end,
        last_actor = p_actor
      where id = rid;
      st := 'updated'; changed := true;
    end if;
  else
    insert into public.studio_money_receipts (account_id, txn_date, value_date, narration, bank_ref, amount_inr, fx_currency, fx_amount, fx_rate, fx_charges_inr,
      payer_label, client_id, suggested_client_id, project_id, category, status, source, source_batch_id, last_actor, notes)
    values (acc, d, nullif(p->>'value_date', '')::date, narr, ref, amt, fxc, fxa, fxr, nullif(p->>'fx_charges_inr', '')::numeric,
      payer, cl, sug, proj, cat::public.studio_receipt_category,
      case when p->>'status' in ('no_invoice_expected', 'ignored') then (p->>'status')::public.studio_receipt_status else 'unallocated' end,
      case p_actor when 'claude_connector' then 'claude_connector' when 'statement_import' then 'statement_import' else 'manual' end::public.studio_money_source,
      p_batch, p_actor, nullif(p->>'notes', ''))
    returning id into rid;
  end if;

  if st <> 'already_existed' then
    auto := public.studio_money_auto_allocate(rid);
  end if;
  select * into ex from public.studio_money_receipts where id = rid;
  select name into cname from public.studio_clients where id = coalesce(ex.client_id, ex.suggested_client_id);
  return jsonb_build_object(
    'status', st, 'receipt_id', rid, 'txn_date', ex.txn_date, 'amount_inr', ex.amount_inr, 'payer_label', ex.payer_label, 'bank_ref', ex.bank_ref,
    'fx', case when ex.fx_currency is not null then ex.fx_currency || ' ' || public.studio_money_fmt(ex.fx_amount) || ' @ ' || trim(to_char(ex.fx_rate, 'FM9990.0999')) end,
    'client', case when ex.client_id is not null then cname end,
    'suggested_client', case when ex.client_id is null and ex.suggested_client_id is not null then cname end,
    'client_detected_by', cl_by,
    'receipt_status', ex.status,
    'auto_allocated', auto,
    'suggestions', case when ex.status in ('unallocated', 'partly_allocated') then public.studio_suggest_matches(rid, 4) else '[]'::jsonb end);
end $$;

-- Batch upsert (public). Idempotent; dry_run rolls everything back but reports what would happen.
create or replace function public.studio_money_upsert_receipts(p_rows jsonb, p_actor text default 'manual', p_dry_run boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  batch uuid := gen_random_uuid(); r_in jsonb; res jsonb; results jsonb := '[]'::jsonb; err text;
  n_created int := 0; n_existed int := 0; n_updated int := 0; n_err int := 0; n_auto int := 0; n_open int := 0;
begin
  if not public.studio_money_can() then raise exception 'not_permitted'; end if;
  if p_actor not in ('claude_connector', 'manual', 'statement_import') then raise exception 'unknown actor %', p_actor; end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'rows must be an array'; end if;
  if jsonb_array_length(p_rows) > 500 then raise exception 'At most 500 rows per call'; end if;
  for r_in in select value from jsonb_array_elements(p_rows) loop
    res := null;
    begin
      res := public.studio_money__upsert_one(r_in, p_actor, batch);
      if p_dry_run then
        raise exception using errcode = 'P0D01', message = 'dry_run';
      end if;
    exception
      when sqlstate 'P0D01' then null; -- rolled back on purpose, res kept
      when others then
        get stacked diagnostics err = message_text;
        res := jsonb_build_object('status', 'error', 'error', err, 'input', r_in);
    end;
    if p_dry_run and res->>'status' <> 'error' then
      res := (res - 'receipt_id') || jsonb_build_object('status', 'would_' || case res->>'status' when 'created' then 'create' when 'updated' then 'update' else 'skip (already exists)' end);
    end if;
    case res->>'status'
      when 'created' then n_created := n_created + 1;
      when 'would_create' then n_created := n_created + 1;
      when 'updated' then n_updated := n_updated + 1;
      when 'would_update' then n_updated := n_updated + 1;
      when 'error' then n_err := n_err + 1;
      else n_existed := n_existed + 1;
    end case;
    if res->'auto_allocated' is not null and jsonb_typeof(res->'auto_allocated') = 'object' then n_auto := n_auto + 1; end if;
    if res->>'receipt_status' in ('unallocated', 'partly_allocated') and res->>'status' in ('created', 'would_create', 'updated', 'would_update') then n_open := n_open + 1; end if;
    results := results || jsonb_build_array(res);
  end loop;
  if not p_dry_run and n_open > 0 then
    perform public.studio_money_notify('money_unallocated', n_open || ' bank receipt' || case when n_open = 1 then '' else 's' end || ' to match',
      'Logged by ' || case p_actor when 'claude_connector' then 'Claude' else 'you' end || '. Open Money → Reconcile.', '/studio-os/money');
  end if;
  return jsonb_build_object('batch_id', case when p_dry_run then null else batch end, 'dry_run', p_dry_run,
    'created', n_created, 'updated', n_updated, 'already_existed', n_existed, 'errors', n_err, 'auto_allocated', n_auto, 'left_to_match', n_open,
    'rows', results);
end $$;

-- Edit a receipt: client, project, category, notes, status (no_invoice_expected / ignored / unallocated), archive.
create or replace function public.studio_money_update_receipt(p_id uuid, p jsonb, p_actor text default 'manual')
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.studio_money_receipts; cl uuid; proj uuid; auto jsonb;
begin
  if not public.studio_money_can() then raise exception 'not_permitted'; end if;
  select * into r from public.studio_money_receipts where id = p_id for update;
  if r.id is null then raise exception 'Receipt not found'; end if;
  if p ? 'client_id' or p ? 'client_name' then
    cl := public.studio_money_find_client(nullif(p->>'client_id', '')::uuid, p->>'client_name');
    if cl is null and coalesce(nullif(p->>'client_id', ''), nullif(p->>'client_name', '')) is not null then raise exception 'Client not found: %', coalesce(p->>'client_name', p->>'client_id'); end if;
    update public.studio_money_receipts set client_id = cl, suggested_client_id = case when cl is null then suggested_client_id else null end, last_actor = p_actor where id = p_id;
  end if;
  if p ? 'project_id' or p ? 'project_code' then
    if nullif(p->>'project_id', '') is not null then proj := (p->>'project_id')::uuid;
    elsif nullif(p->>'project_code', '') is not null then
      select id into proj from public.studio_projects where upper(code) = upper(trim(p->>'project_code')) and archived_at is null limit 1;
      if proj is null then raise exception 'No project %', p->>'project_code'; end if;
    end if;
    update public.studio_money_receipts set project_id = proj, last_actor = p_actor where id = p_id;
  end if;
  if p ? 'category' then
    update public.studio_money_receipts set category = (p->>'category')::public.studio_receipt_category, last_actor = p_actor where id = p_id;
  end if;
  if p ? 'notes' then
    update public.studio_money_receipts set notes = nullif(p->>'notes', ''), last_actor = p_actor where id = p_id;
  end if;
  if p ? 'status' then
    if p->>'status' in ('no_invoice_expected', 'ignored') then
      if r.allocated_inr > 0 then raise exception 'Unmatch this receipt first'; end if;
      update public.studio_money_receipts set status = (p->>'status')::public.studio_receipt_status, last_actor = p_actor where id = p_id;
    elsif p->>'status' = 'unallocated' then
      update public.studio_money_receipts set status = 'unallocated', last_actor = p_actor where id = p_id and status in ('no_invoice_expected', 'ignored');
    else
      raise exception 'Status can only be set to no_invoice_expected, ignored or unallocated';
    end if;
  end if;
  if p ? 'archived' then
    if (p->>'archived')::boolean then
      if r.allocated_inr > 0 then raise exception 'Unmatch this receipt first'; end if;
      update public.studio_money_receipts set archived_at = now(), last_actor = p_actor where id = p_id;
    else
      update public.studio_money_receipts set archived_at = null, last_actor = p_actor where id = p_id;
    end if;
  end if;
  if cl is not null then auto := public.studio_money_auto_allocate(p_id); end if;
  select * into r from public.studio_money_receipts where id = p_id;
  return jsonb_build_object('receipt_id', r.id, 'status', r.status, 'client_id', r.client_id, 'category', r.category, 'auto_allocated', auto,
    'suggestions', case when r.status in ('unallocated', 'partly_allocated') then public.studio_suggest_matches(r.id, 4) else '[]'::jsonb end);
end $$;

-- Payer aliases: add, then re-detect the client on receipts that have none.
create or replace function public.studio_money_apply_aliases()
returns int language plpgsql security definer set search_path = public as $$
declare r record; det record; n int := 0;
begin
  for r in select id, payer_label, narration from public.studio_money_receipts where client_id is null and archived_at is null loop
    select * into det from public.studio_detect_client(coalesce(r.payer_label, '') || ' ' || r.narration);
    if det.client_id is not null then
      if det.is_ambiguous then
        update public.studio_money_receipts set suggested_client_id = det.client_id, last_actor = 'system' where id = r.id and suggested_client_id is distinct from det.client_id;
      else
        update public.studio_money_receipts set client_id = det.client_id, suggested_client_id = null, last_actor = 'system' where id = r.id;
        perform public.studio_money_auto_allocate(r.id);
      end if;
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

create or replace function public.studio_money_add_alias(p_client uuid, p_client_name text, p_pattern text, p_ambiguous boolean default false, p_actor text default 'manual')
returns jsonb language plpgsql security definer set search_path = public as $$
declare cid uuid; aid uuid; n int;
begin
  if not public.studio_money_can() then raise exception 'not_permitted'; end if;
  cid := public.studio_money_find_client(p_client, p_client_name);
  if cid is null then raise exception 'Client not found: %', coalesce(p_client_name, p_client::text); end if;
  insert into public.studio_client_payer_aliases (client_id, pattern, is_ambiguous) values (cid, trim(p_pattern), coalesce(p_ambiguous, false))
  on conflict do nothing returning id into aid;
  if aid is null then
    select id into aid from public.studio_client_payer_aliases where client_id = cid and pattern_norm = public.studio_money_norm(p_pattern) and archived_at is null;
    update public.studio_client_payer_aliases set is_ambiguous = coalesce(p_ambiguous, false) where id = aid;
  end if;
  perform public.studio_money_log(p_actor, 'payer_alias', aid, 'payer alias "' || trim(p_pattern) || '"' || case when p_ambiguous then ' (shared payer)' else '' end,
    jsonb_build_object('client_id', cid));
  n := public.studio_money_apply_aliases();
  return jsonb_build_object('alias_id', aid, 'client_id', cid, 'receipts_identified', n);
end $$;

-- "Create client from this payer": one tap from an unidentified receipt.
create or replace function public.studio_money_client_from_payer(p_receipt uuid, p_name text, p_pattern text default null, p_actor text default 'manual')
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.studio_money_receipts; cid uuid; pat text; res jsonb;
begin
  if not public.studio_money_can() then raise exception 'not_permitted'; end if;
  select * into r from public.studio_money_receipts where id = p_receipt;
  if r.id is null then raise exception 'Receipt not found'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Give the client a name'; end if;
  cid := public.studio_money_find_client(null, p_name);
  if cid is null then
    insert into public.studio_clients (name, organisation, currency, notes)
    values (trim(p_name), trim(p_name), case when r.fx_currency in ('USD', 'EUR') then r.fx_currency else 'INR' end, 'Created from a bank receipt in Money')
    returning id into cid;
    perform public.studio_money_log(p_actor, 'client', cid, 'created client ' || trim(p_name) || ' from bank payer', jsonb_build_object('receipt_id', r.id));
  end if;
  pat := coalesce(nullif(trim(p_pattern), ''), nullif(trim(r.payer_label), ''));
  update public.studio_money_receipts set client_id = cid, suggested_client_id = null, last_actor = p_actor where id = r.id;
  if pat is not null and length(public.studio_money_norm(pat)) >= 3 then
    res := public.studio_money_add_alias(cid, null, pat, false, p_actor);
  end if;
  perform public.studio_money_auto_allocate(r.id);
  return jsonb_build_object('client_id', cid, 'alias', res);
end $$;

-- Track an invoice issued outside Studio OS (never takes a number from the sequence).
create or replace function public.studio_money_register_external_invoice(p jsonb, p_actor text default 'manual')
returns jsonb language plpgsql security definer set search_path = public as $$
declare cid uuid; inv public.studio_invoices; tot numeric; ccy text; fx numeric; codes text[]; pid uuid; first_pid uuid;
begin
  if not public.studio_money_can() then raise exception 'not_permitted'; end if;
  cid := public.studio_money_find_client(nullif(p->>'client_id', '')::uuid, p->>'client_name');
  if cid is null then raise exception 'Client not found: %', p->>'client_name'; end if;
  if coalesce(trim(p->>'number_text'), '') = '' then raise exception 'number_text is required'; end if;
  tot := round(nullif(p->>'total', '')::numeric, 2);
  if tot is null or tot <= 0 then raise exception 'total must be positive'; end if;
  ccy := upper(coalesce(nullif(p->>'currency', ''), 'INR'));
  fx := coalesce(nullif(p->>'fx_rate', '')::numeric, case when ccy = 'INR' then 1 end, 1);
  if exists (select 1 from public.studio_invoices where number = trim(p->>'number_text')) then
    raise exception 'An invoice numbered % already exists', trim(p->>'number_text');
  end if;
  if jsonb_typeof(p->'project_codes') = 'array' then
    select array_agg(x) into codes from jsonb_array_elements_text(p->'project_codes') x;
  end if;
  if codes is not null then
    select id into first_pid from public.studio_projects where upper(code) = upper(codes[1]) and archived_at is null limit 1;
  end if;
  insert into public.studio_invoices (number, origin, kind, status, client_id, project_id, issue_date, due_date, currency, fx_rate, total, amount_payable, total_in_base, tds_withheld, doc, source)
  values (trim(p->>'number_text'), 'external', 'tax_invoice', 'issued', cid, first_pid, coalesce(nullif(p->>'issue_date', '')::date, current_date), nullif(p->>'due_date', '')::date,
    ccy, fx, tot, tot, round(tot * fx, 2), nullif(p->>'tds_withheld', '')::numeric,
    jsonb_build_object('number', trim(p->>'number_text'), 'external', true, 'currency', ccy, 'total', tot, 'notes', coalesce(p->>'notes', '')), 'external')
  returning * into inv;
  if codes is not null then
    for pid in select id from public.studio_projects where upper(code) = any (select upper(c) from unnest(codes) c) and archived_at is null loop
      insert into public.studio_invoice_projects (invoice_id, project_id) values (inv.id, pid) on conflict do nothing;
    end loop;
  end if;
  perform public.studio_money_log(p_actor, 'invoice', inv.id, 'tracked external invoice ' || inv.number || ' · ' || ccy || ' ' || public.studio_money_fmt(tot), jsonb_build_object('client_id', cid));
  return jsonb_build_object('invoice_id', inv.id, 'number', inv.number, 'status', inv.status, 'suggested_receipts', public.studio_suggest_receipts(inv.id, 4));
end $$;

-- Set / clear TDS the client deducted on an invoice.
create or replace function public.studio_money_set_tds(p_invoice uuid, p_tds numeric, p_actor text default 'manual')
returns jsonb language plpgsql security definer set search_path = public as $$
declare i public.studio_invoices;
begin
  if not public.studio_money_can() then raise exception 'not_permitted'; end if;
  select * into i from public.studio_invoices where id = p_invoice for update;
  if i.id is null then raise exception 'Invoice not found'; end if;
  if p_tds is not null and (p_tds < 0 or p_tds > i.total) then raise exception 'TDS amount looks wrong'; end if;
  update public.studio_invoices set tds_withheld = round(p_tds, 2) where id = i.id returning * into i;
  perform public.studio_money_log(p_actor, 'invoice', i.id,
    coalesce(i.number, 'invoice') || case when p_tds is null then ': TDS deduction cleared' else ': client deducted TDS ' || i.currency || ' ' || public.studio_money_fmt(p_tds) end,
    jsonb_build_object('tds_withheld', p_tds));
  return jsonb_build_object('invoice', i.number, 'status', i.status, 'amount_paid', i.amount_paid, 'amount_payable', i.amount_payable, 'tds_withheld', i.tds_withheld);
end $$;

-- Nightly: invoices overdue by more than 30 days with nothing received → one notification each per week.
create or replace function public.studio_money_flag_overdue()
returns int language plpgsql security definer set search_path = public as $$
declare i record; n int := 0;
begin
  for i in
    select inv.id, inv.number, inv.currency, inv.amount_payable, inv.due_date, c.name
    from public.studio_invoices inv left join public.studio_clients c on c.id = inv.client_id
    where inv.status = 'issued' and inv.due_date < current_date - 30 and not coalesce(c.is_demo, false)
      and not exists (select 1 from public.studio_receipt_allocations a where a.invoice_id = inv.id and a.archived_at is null)
  loop
    if not exists (select 1 from public.studio_notifications where kind = 'money_overdue' and title like i.number || ' %' and created_at > now() - interval '7 days') then
      perform public.studio_money_notify('money_overdue', i.number || ' is ' || (current_date - i.due_date) || ' days overdue',
        coalesce(i.name, 'Client') || ' · ' || i.currency || ' ' || public.studio_money_fmt(i.amount_payable) || ' outstanding, nothing received yet.', '/studio-os/money');
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- Grants: API roles call only the public RPCs (each checks owner / service role).
do $$
declare f text;
begin
  foreach f in array array[
    'studio_suggest_matches(uuid, integer)', 'studio_suggest_receipts(uuid, integer)',
    'studio_money_allocate(uuid, uuid, numeric, numeric, text, numeric, text, numeric, boolean, text)',
    'studio_money_unallocate(uuid, text, text)', 'studio_money_auto_allocate(uuid)',
    'studio_money_upsert_receipts(jsonb, text, boolean)', 'studio_money_update_receipt(uuid, jsonb, text)',
    'studio_money_add_alias(uuid, text, text, boolean, text)', 'studio_money_client_from_payer(uuid, text, text, text)',
    'studio_money_register_external_invoice(jsonb, text)', 'studio_money_set_tds(uuid, numeric, text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
  foreach f in array array[
    'studio_money__upsert_one(jsonb, text, uuid)', 'studio_money_apply_aliases()', 'studio_money_flag_overdue()',
    'studio_detect_client(text)', 'studio_money_find_client(uuid, text)', 'studio_money_invoice_amounts(uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- Money rebuild: accepting a bank receipt that is the same credit as a recorded payment replaces it (no double count).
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

-- ============================================================================
-- Money rebuild 2/4: guards, derived amounts, audit trail, notifications.
--   * allocations can't exceed a receipt or an invoice (unless allow_over, which is logged)
--   * receipt.allocated_inr / status follow allocations
--   * invoice.amount_paid / amount_payable / status are ALWAYS derived from allocations
--     (old write paths that set them directly are overridden)
--   * studio_payments (the per-project mirror the portal and Overview read) follows invoices
--   * new studio_invoice_payments rows become "recorded on invoice" allocations
--   * every create / match / unmatch / edit is written to studio_activity_log
-- ============================================================================

-- Who may call money functions: the owner (UI) or the server's service role (connector).
create or replace function public.studio_money_can()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.studio_os_is_owner(), false) or coalesce(auth.role(), '') = 'service_role';
$$;

-- What the client still has to pay on an invoice (invoice currency): total less TDS.
create or replace function public.studio_invoice_due(i public.studio_invoices)
returns numeric language sql immutable as $$
  select greatest(0, coalesce(i.total, 0) - coalesce(i.tds_withheld, nullif(i.doc->>'tdsAmount', '')::numeric, 0));
$$;

create or replace function public.studio_fy_label(d date)
returns text language sql immutable as $$
  select 'FY ' || (case when extract(month from d) >= 4 then extract(year from d)::int else extract(year from d)::int - 1 end)
    || '-' || lpad(((case when extract(month from d) >= 4 then extract(year from d)::int else extract(year from d)::int - 1 end + 1) % 100)::text, 2, '0');
$$;

-- Audit: actor is claude_connector | manual | system_auto_match | system.
create or replace function public.studio_money_log(p_actor text, p_entity text, p_id uuid, p_action text, p_diff jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.studio_activity_log (actor, actor_name, entity_type, entity_id, action, diff)
  values (
    case p_actor when 'claude_connector' then 'ai' when 'system_auto_match' then 'system' when 'system' then 'system' else 'member' end,
    case p_actor when 'claude_connector' then 'Claude' when 'system_auto_match' then 'Auto-match' when 'system' then 'Studio OS' else 'Shyam' end,
    p_entity, p_id, p_action, coalesce(p_diff, '{}'::jsonb) || jsonb_build_object('source', coalesce(p_actor, 'manual')));
$$;

create or replace function public.studio_money_notify(p_kind text, p_title text, p_body text, p_url text)
returns void language sql security definer set search_path = public as $$
  insert into public.studio_notifications (member_id, kind, title, body, url)
  select m.id, p_kind, p_title, p_body, coalesce(p_url, '/studio-os/money')
  from public.studio_members m
  where m.role = 'owner' and m.is_active and m.archived_at is null
  order by m.created_at limit 1;
$$;

create or replace function public.studio_client_is_demo(p_client uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_demo from public.studio_clients where id = p_client), false);
$$;

-- Allocation guard ------------------------------------------------------------------
create or replace function public.trg_money_alloc_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  inv public.studio_invoices;
  rec public.studio_money_receipts;
  used numeric;
  due numeric;
begin
  if new.archived_at is not null then
    return new; -- archiving (unmatching / retiring) is always allowed
  end if;
  select * into inv from public.studio_invoices where id = new.invoice_id;
  if inv.id is null then raise exception 'Invoice not found'; end if;
  if inv.status in ('draft', 'cancelled') then
    raise exception 'Invoice % is %, so it cannot take payments', coalesce(inv.number, '(draft)'), inv.status;
  end if;
  select coalesce(sum(amount_invoice_ccy), 0) into used
  from public.studio_receipt_allocations where invoice_id = new.invoice_id and archived_at is null and id <> new.id;
  due := public.studio_invoice_due(inv);
  if used + new.amount_invoice_ccy > due + 0.5 and not new.allow_over then
    raise exception 'That would over-pay %: % % already applied of % % due', inv.number, used, inv.currency, due, inv.currency;
  end if;
  if new.receipt_id is not null then
    select * into rec from public.studio_money_receipts where id = new.receipt_id;
    if rec.id is null or rec.archived_at is not null then raise exception 'Receipt not found'; end if;
    select coalesce(sum(amount_inr), 0) into used
    from public.studio_receipt_allocations where receipt_id = new.receipt_id and archived_at is null and id <> new.id;
    if used + new.amount_inr > rec.amount_inr + 0.01 and not new.allow_over then
      raise exception 'That would use more than the receipt: ₹% already applied of ₹%', used, rec.amount_inr;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_money_alloc_guard on public.studio_receipt_allocations;
create trigger trg_money_alloc_guard before insert or update on public.studio_receipt_allocations
  for each row execute function public.trg_money_alloc_guard();

-- Receipt recompute ------------------------------------------------------------------
create or replace function public.studio_money_recompute_receipt(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare amt numeric;
begin
  select coalesce(sum(amount_inr), 0) into amt
  from public.studio_receipt_allocations where receipt_id = p_id and archived_at is null;
  update public.studio_money_receipts r set
    allocated_inr = amt,
    status = case
      when amt <= 0 then case when r.status in ('no_invoice_expected', 'ignored') then r.status else 'unallocated'::public.studio_receipt_status end
      when amt >= r.amount_inr - 0.01 then 'allocated'::public.studio_receipt_status
      else 'partly_allocated'::public.studio_receipt_status end
  where r.id = p_id;
end $$;

-- After allocation changes: recompute both sides, audit, notify ------------------------
create or replace function public.trg_money_alloc_after()
returns trigger language plpgsql security definer set search_path = public as $$
declare inv public.studio_invoices; rec public.studio_money_receipts; label text;
begin
  if tg_op in ('INSERT', 'UPDATE') then
    if new.receipt_id is not null then perform public.studio_money_recompute_receipt(new.receipt_id); end if;
    update public.studio_invoices set updated_at = now() where id = new.invoice_id;
  end if;
  if tg_op in ('UPDATE', 'DELETE') then
    if old.receipt_id is not null and (tg_op = 'DELETE' or old.receipt_id is distinct from new.receipt_id) then
      perform public.studio_money_recompute_receipt(old.receipt_id);
    end if;
    if tg_op = 'DELETE' or old.invoice_id <> new.invoice_id then
      update public.studio_invoices set updated_at = now() where id = old.invoice_id;
    end if;
  end if;

  if tg_op = 'DELETE' then
    return null;
  end if;
  select * into inv from public.studio_invoices where id = new.invoice_id;
  label := coalesce(inv.number, 'invoice') || ' · ' || inv.currency || ' ' || to_char(new.amount_invoice_ccy, 'FM999,999,990.00');

  if tg_op = 'INSERT' and new.archived_at is null then
    perform public.studio_money_log(new.matched_by, 'allocation', new.id,
      case when new.method = 'legacy_migrated' then 'recorded payment on ' else 'matched receipt to ' end || label,
      jsonb_build_object('receipt_id', new.receipt_id, 'invoice_id', new.invoice_id, 'invoice', inv.number, 'amount_invoice_ccy', new.amount_invoice_ccy,
        'amount_inr', new.amount_inr, 'method', new.method, 'confidence', new.confidence, 'allow_over', new.allow_over));
    if new.method = 'auto_exact' and not public.studio_client_is_demo(inv.client_id) then
      select * into rec from public.studio_money_receipts where id = new.receipt_id;
      perform public.studio_money_notify('money_auto_match', 'Payment auto-matched to ' || coalesce(inv.number, 'invoice'),
        coalesce(rec.payer_label, 'Bank receipt') || ' · ₹' || to_char(new.amount_inr, 'FM99,99,99,990.00') || ' on ' || to_char(rec.txn_date, 'DD Mon YYYY'),
        '/studio-os/money');
    end if;
  elsif tg_op = 'UPDATE' and old.archived_at is null and new.archived_at is not null then
    perform public.studio_money_log(coalesce(new.archived_by, 'manual'), 'allocation', new.id,
      case when new.method = 'legacy_migrated' then 'retired recorded payment on ' else 'unmatched receipt from ' end || label,
      jsonb_build_object('receipt_id', new.receipt_id, 'invoice_id', new.invoice_id, 'reason', new.archive_reason));
  end if;
  return null;
end $$;

drop trigger if exists trg_money_alloc_after on public.studio_receipt_allocations;
create trigger trg_money_alloc_after after insert or update or delete on public.studio_receipt_allocations
  for each row execute function public.trg_money_alloc_after();

-- Invoices: derive paid / payable / status from allocations ---------------------------------
create or replace function public.trg_invoice_money_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare paid numeric := 0; due numeric;
begin
  if new.status = 'cancelled' then
    if tg_op = 'UPDATE' and old.status <> 'cancelled' and exists (
      select 1 from public.studio_receipt_allocations
      where invoice_id = new.id and archived_at is null and method <> 'legacy_migrated'
    ) then
      raise exception 'Unmatch the bank receipts on % before cancelling it', coalesce(new.number, 'this invoice');
    end if;
    return new;
  end if;
  if new.status = 'draft' then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    select coalesce(sum(amount_invoice_ccy), 0) into paid
    from public.studio_receipt_allocations where invoice_id = new.id and archived_at is null;
  end if;
  due := public.studio_invoice_due(new);
  new.amount_paid := round(paid, 2);
  new.amount_payable := greatest(0, round(due - paid, 2));
  new.status := case when paid > 0 and paid >= due - 0.5 then 'paid' when paid > 0 then 'partly_paid' else 'issued' end;
  new.doc := jsonb_set(coalesce(new.doc, '{}'::jsonb), '{amountPaid}', to_jsonb(new.amount_paid));
  return new;
end $$;

drop trigger if exists trg_invoice_money_guard on public.studio_invoices;
create trigger trg_invoice_money_guard before insert or update on public.studio_invoices
  for each row execute function public.trg_invoice_money_guard();

-- Invoices → studio_payments mirror, paid notification, audit ----------------------------------
create or replace function public.trg_invoice_money_after()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.payment_id is not null and new.status not in ('draft', 'cancelled')
     and (tg_op = 'INSERT' or new.amount_paid is distinct from old.amount_paid or new.status is distinct from old.status) then
    update public.studio_payments set
      received_amount = new.amount_paid,
      status = case new.status when 'paid' then 'paid' when 'partly_paid' then 'partly_paid'
                 else case when status = 'overdue' then 'overdue' else 'sent' end end,
      received_at = case when new.status = 'paid' then coalesce(received_at, now()) else null end
    where id = new.payment_id and archived_at is null;
  end if;
  if tg_op = 'UPDATE' and new.status is distinct from old.status and old.status not in ('draft', 'cancelled') and new.status <> 'cancelled' then
    perform public.studio_money_log('system', 'invoice', new.id,
      coalesce(new.number, 'invoice') || ' is now ' || replace(new.status, '_', ' '),
      jsonb_build_object('amount_paid', new.amount_paid, 'currency', new.currency, 'from', old.status));
    if new.status = 'paid' and not public.studio_client_is_demo(new.client_id) then
      perform public.studio_money_notify('money_invoice_paid', coalesce(new.number, 'Invoice') || ' is fully paid',
        new.currency || ' ' || to_char(new.amount_paid, 'FM999,999,990.00') || ' received.', '/studio-os/money');
    end if;
  end if;
  return null;
end $$;

drop trigger if exists trg_invoice_money_after on public.studio_invoices;
create trigger trg_invoice_money_after after insert or update on public.studio_invoices
  for each row execute function public.trg_invoice_money_after();

-- Receipts audit ---------------------------------------------------------------------------------
create or replace function public.trg_money_receipt_audit()
returns trigger language plpgsql security definer set search_path = public as $$
declare changes jsonb := '{}'::jsonb;
begin
  if tg_op = 'INSERT' then
    perform public.studio_money_log(new.last_actor, 'receipt', new.id,
      'logged receipt ₹' || to_char(new.amount_inr, 'FM99,99,99,990.00') || ' from ' || coalesce(new.payer_label, 'unknown payer') || ' (' || to_char(new.txn_date, 'DD Mon YYYY') || ')',
      jsonb_build_object('bank_ref', new.bank_ref, 'fx_currency', new.fx_currency, 'fx_amount', new.fx_amount, 'client_id', new.client_id, 'batch', new.source_batch_id));
    return null;
  end if;
  if new.client_id is distinct from old.client_id then changes := changes || jsonb_build_object('client_id', jsonb_build_array(old.client_id, new.client_id)); end if;
  if new.project_id is distinct from old.project_id then changes := changes || jsonb_build_object('project_id', jsonb_build_array(old.project_id, new.project_id)); end if;
  if new.category is distinct from old.category then changes := changes || jsonb_build_object('category', jsonb_build_array(old.category, new.category)); end if;
  if new.notes is distinct from old.notes then changes := changes || jsonb_build_object('notes', true); end if;
  if new.archived_at is distinct from old.archived_at then changes := changes || jsonb_build_object('archived', new.archived_at is not null); end if;
  if new.status is distinct from old.status and (new.status in ('no_invoice_expected', 'ignored') or old.status in ('no_invoice_expected', 'ignored'))
     and new.allocated_inr = old.allocated_inr then
    changes := changes || jsonb_build_object('status', jsonb_build_array(old.status, new.status));
  end if;
  if changes <> '{}'::jsonb then
    perform public.studio_money_log(new.last_actor, 'receipt', new.id, 'updated receipt', changes);
  end if;
  if (new.bank_ref is distinct from old.bank_ref or new.narration is distinct from old.narration or new.amount_inr is distinct from old.amount_inr or new.txn_date is distinct from old.txn_date
      or new.fx_amount is distinct from old.fx_amount or new.fx_rate is distinct from old.fx_rate) then
    perform public.studio_money_log(new.last_actor, 'receipt', new.id, 'updated bank details',
      jsonb_build_object('bank_ref', new.bank_ref, 'amount_inr', new.amount_inr, 'txn_date', new.txn_date));
  end if;
  return null;
end $$;

drop trigger if exists trg_money_receipt_audit on public.studio_money_receipts;
create trigger trg_money_receipt_audit after insert or update on public.studio_money_receipts
  for each row execute function public.trg_money_receipt_audit();

-- Revoke direct execution of trigger functions / internals from API roles.
revoke all on function public.trg_money_alloc_guard() from public, anon, authenticated;
revoke all on function public.trg_money_alloc_after() from public, anon, authenticated;
revoke all on function public.trg_invoice_money_guard() from public, anon, authenticated;
revoke all on function public.trg_invoice_money_after() from public, anon, authenticated;
revoke all on function public.trg_money_receipt_audit() from public, anon, authenticated;
revoke all on function public.studio_money_log(text, text, uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.studio_money_notify(text, text, text, text) from public, anon, authenticated;
revoke all on function public.studio_money_recompute_receipt(uuid) from public, anon, authenticated;
revoke all on function public.studio_client_is_demo(uuid) from public, anon;
revoke all on function public.studio_money_can() from public, anon;
grant execute on function public.studio_client_is_demo(uuid) to authenticated;
grant execute on function public.studio_money_can() to authenticated;

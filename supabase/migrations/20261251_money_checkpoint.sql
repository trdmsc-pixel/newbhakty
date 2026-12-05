-- Bank balance checkpoints (from a statement): set or replace one per account per date.
create or replace function public.studio_money_set_checkpoint(p_last4 text, p_as_of date, p_balance numeric, p_last_txn date default null, p_actor text default 'manual')
returns jsonb language plpgsql security definer set search_path = public as $$
declare acc public.studio_bank_accounts; cid uuid;
begin
  if not public.studio_money_can() then raise exception 'not_permitted'; end if;
  if p_as_of is null or p_balance is null then raise exception 'as_of_date and closing_balance are required'; end if;
  select * into acc from public.studio_bank_accounts where account_last4 = coalesce(nullif(p_last4, ''), '4232') and archived_at is null order by is_company desc limit 1;
  if acc.id is null then raise exception 'Unknown bank account ••%', p_last4; end if;
  insert into public.studio_bank_checkpoints (account_id, as_of_date, closing_balance, last_txn_date, source)
  values (acc.id, p_as_of, round(p_balance, 2), p_last_txn, case p_actor when 'claude_connector' then 'claude_connector' else 'manual' end)
  on conflict (account_id, as_of_date) do update set closing_balance = excluded.closing_balance, last_txn_date = excluded.last_txn_date, source = excluded.source, archived_at = null
  returning id into cid;
  perform public.studio_money_log(p_actor, 'bank_checkpoint', cid,
    acc.name || ' balance on ' || to_char(p_as_of, 'DD Mon YYYY') || ': ₹' || public.studio_money_fmt(p_balance), jsonb_build_object('closing_balance', p_balance, 'last_txn_date', p_last_txn));
  return jsonb_build_object('checkpoint_id', cid, 'account', acc.name || ' ••' || acc.account_last4, 'as_of_date', p_as_of, 'closing_balance', round(p_balance, 2));
end $$;
revoke all on function public.studio_money_set_checkpoint(text, date, numeric, date, text) from public, anon;
grant execute on function public.studio_money_set_checkpoint(text, date, numeric, date, text) to authenticated, service_role;

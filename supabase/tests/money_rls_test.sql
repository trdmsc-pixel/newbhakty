-- Money RLS test. Run inside a transaction; it raises at the end so nothing is kept.
-- Expect: anon gets permission denied or 0 rows; a signed-in non-owner sees 0 rows; RPCs refuse both.
begin;
do $$
declare t text; n int; res text := '';
begin
  -- anon
  perform set_config('role', 'anon', true);
  foreach t in array array['studio_bank_accounts','studio_bank_checkpoints','studio_money_receipts','studio_receipt_allocations','studio_client_payer_aliases'] loop
    begin
      execute format('select count(*) from public.%I', t) into n;
      res := res || format('anon %s=%s; ', t, n);
      if n > 0 then raise exception 'anon can read %', t; end if;
    exception when insufficient_privilege then res := res || format('anon %s=denied; ', t);
    end;
  end loop;
  -- signed-in, not the owner
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', '{"role":"authenticated","sub":"00000000-0000-0000-0000-000000000001"}', true);
  foreach t in array array['studio_bank_accounts','studio_bank_checkpoints','studio_money_receipts','studio_receipt_allocations','studio_client_payer_aliases'] loop
    execute format('select count(*) from public.%I', t) into n;
    res := res || format('member %s=%s; ', t, n);
    if n > 0 then raise exception 'non-owner can read %', t; end if;
  end loop;
  begin
    perform public.studio_money_upsert_receipts('[]'::jsonb, 'manual', true);
    raise exception 'non-owner could call upsert';
  exception when others then
    if sqlerrm not like '%not_permitted%' then raise; end if;
    res := res || 'member upsert=refused; ';
  end;
  raise exception 'MONEY_RLS_OK %', res;
end $$;
rollback;

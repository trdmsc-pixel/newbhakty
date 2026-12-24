-- For every login and a visitor: how many rows of each table and view they see in Postgres, and a fingerprint of which ones. Changes nothing.
create temp table seen(who text, what text, saw text);
do $$ declare u record; t record; k text; v text; begin
  for u in select id::text who, email::text email from auth.users where true union all select 'visitor', null loop
    for t in select c.relname n, (select a.attname from pg_attribute a where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped order by array_position(array['id','key','message_id','invoice_id','project_id'], a.attname::text) nulls last, a.attnum limit 1) k
      from pg_class c where c.relnamespace='public'::regnamespace and c.relkind in ('r','v') loop
      perform set_config('request.jwt.claims', case when u.email is null then '{"role":"anon"}' else jsonb_build_object('role','authenticated','sub',u.who,'email',u.email)::text end, true);
      begin
        execute 'set local role ' || case when u.email is null then 'anon' else 'authenticated' end;
        execute format('select count(*) || '' '' || left(md5(coalesce(string_agg(%1$I::text, '','' order by %1$I::text collate "C"), '''')), 8) from public.%2$I', t.k, t.n) into v;
      exception when insufficient_privilege then v := 'no'; end;
      reset role;
      insert into seen values (u.who, t.n, v);
    end loop;
  end loop;
end $$;

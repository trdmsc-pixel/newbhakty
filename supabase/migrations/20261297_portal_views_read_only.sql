-- The portal reads through these views; every change goes through a function or the server.
do $$ declare v text; begin
  for v in select relname from pg_class where relnamespace='public'::regnamespace and relkind='v' and relname like 'portal\_%' loop
    execute format('revoke insert, update, delete, truncate on public.%I from public, anon, authenticated', v);
  end loop;
end $$;

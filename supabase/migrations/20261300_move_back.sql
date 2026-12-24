-- The way back from the studio's own database to Supabase. Only the server may use these; nothing here runs by itself.
create schema if not exists studio_move;
revoke all on schema studio_move from public;
-- Whatever the way back replaces or takes out is kept here first.
create table if not exists studio_move.kept (id bigint generated always as identity primary key, at timestamptz not null default now(), table_name text not null, old_row jsonb not null);
create table if not exists studio_move.lock (one boolean primary key default true check (one), until timestamptz);
insert into studio_move.lock values (true, null) on conflict do nothing;

-- Puts rows exactly as given: no triggers, no new dates, no notices.
create or replace function public.studio_move_rows(p_table text, p_delete jsonb, p_insert jsonb) returns integer
language plpgsql security definer set search_path to '' as $$
declare v_t regclass; v_key text; v_cols text; v_n integer := 0;
begin
  select c.oid::regclass into v_t from pg_catalog.pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname = p_table;
  if v_t is null then raise exception 'unknown table'; end if;
  execute 'set local session_replication_role = replica'; -- allowed here only as a plain command
  select string_agg(quote_ident(a.attname), ',' order by a.attnum) into v_key from pg_catalog.pg_index i join pg_catalog.pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey) where i.indrelid = v_t and i.indisprimary;
  select string_agg(quote_ident(attname), ',' order by attnum) into v_cols from pg_catalog.pg_attribute where attrelid = v_t and attnum > 0 and not attisdropped and attgenerated = '';
  if jsonb_array_length(p_delete) > 0 then
    execute format('insert into studio_move.kept (table_name, old_row) select %L, to_jsonb(t) from %s t where (%s) in (select %s from jsonb_populate_recordset(null::%s, $1))', p_table, v_t, v_key, v_key, v_t) using p_delete;
    execute format('delete from %s where (%s) in (select %s from jsonb_populate_recordset(null::%s, $1))', v_t, v_key, v_key, v_t) using p_delete;
  end if;
  if jsonb_array_length(p_insert) > 0 then
    execute format('insert into %s (%s) overriding system value select %s from jsonb_populate_recordset(null::%s, $1)', v_t, v_cols, v_cols, v_t) using p_insert;
    get diagnostics v_n = row_count;
  end if;
  execute 'set local session_replication_role = origin';
  return v_n;
end $$;

-- One sign-in: made, brought up to date, or taken out.
create or replace function public.studio_move_login(p_user jsonb, p_remove boolean default false) returns void
language plpgsql security definer set search_path to '' as $$
declare u auth.users := jsonb_populate_record(null::auth.users, p_user);
begin
  if u.id is null then raise exception 'no login given'; end if;
  insert into studio_move.kept (table_name, old_row) select 'auth.users', to_jsonb(x) from auth.users x where x.id = u.id;
  if p_remove then delete from auth.users where id = u.id; return; end if;
  update auth.users set email = u.email, encrypted_password = u.encrypted_password, email_confirmed_at = u.email_confirmed_at, last_sign_in_at = u.last_sign_in_at,
    raw_app_meta_data = u.raw_app_meta_data, raw_user_meta_data = u.raw_user_meta_data, created_at = u.created_at, updated_at = u.updated_at where id = u.id;
  if not found then
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, last_sign_in_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change)
    values ('00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email, u.encrypted_password, u.email_confirmed_at, u.last_sign_in_at, u.raw_app_meta_data, u.raw_user_meta_data, u.created_at, u.updated_at, '', '', '', '');
  end if;
  update auth.identities set identity_data = identity_data || jsonb_build_object('email', u.email) where user_id = u.id and provider = 'email' and identity_data ->> 'email' is distinct from u.email;
  if not exists (select 1 from auth.identities where user_id = u.id and provider = 'email') then
    insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (u.id::text, u.id, jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', u.email_confirmed_at is not null, 'phone_verified', false), 'email', u.last_sign_in_at, u.created_at, u.updated_at);
  end if;
end $$;

-- The Google key of one Gmail or Drive account goes to the vault; a key that was forgotten is forgotten here too.
create or replace function public.studio_move_key(p_kind text, p_account uuid, p_token text, p_forgotten uuid default null) returns void
language plpgsql security definer set search_path to '' as $$
declare v_t text; v_id uuid; v_name text := 'moved_' || p_kind || '_' || p_account;
begin
  if p_kind not in ('gmail', 'drive') then raise exception 'unknown kind'; end if;
  v_t := 'public.studio_' || p_kind || '_accounts';
  if p_forgotten is not null then delete from vault.secrets where id = p_forgotten and name like any (array['studio_' || p_kind || '\_%', 'moved_' || p_kind || '\_%']); end if;
  if coalesce(p_token, '') = '' then return; end if;
  execute format('select s.id from %s a join vault.secrets s on s.id = a.refresh_token_secret_id where a.id = $1', v_t) into v_id using p_account;
  if v_id is null then select id into v_id from vault.secrets where name = v_name; end if;
  if v_id is null then v_id := vault.create_secret(p_token, v_name, 'Studio OS sign-in key');
  elsif (select decrypted_secret from vault.decrypted_secrets where id = v_id) is distinct from p_token then perform vault.update_secret(v_id, p_token); end if;
  execute 'set local session_replication_role = replica';
  execute format('update %s set refresh_token_secret_id = $2 where id = $1 and refresh_token_secret_id is distinct from $2', v_t) using p_account, v_id;
  execute 'set local session_replication_role = origin';
end $$;

-- While locked, nothing can be saved here through the app, so no change lands in the database that is not in use. A lock with an end time ends by itself.
create or replace function public.studio_move_lock(p_until timestamptz) returns void language sql security definer set search_path to '' as $$ update studio_move.lock set until = p_until where one $$;
create or replace function public.studio_move_gate() returns void language plpgsql security definer set search_path to '' as $$
begin
  if coalesce(current_setting('request.method', true), 'GET') in ('GET', 'HEAD') then return; end if;
  if (select until > now() from studio_move.lock where one) and coalesce(current_setting('request.headers', true)::jsonb ->> 'x-studio-move', '') <> '1' then
    raise sqlstate 'PT503' using message = 'The database is being moved. Please reload the page in a minute.';
  end if;
end $$;

revoke all on function public.studio_move_rows(text, jsonb, jsonb), public.studio_move_login(jsonb, boolean), public.studio_move_key(text, uuid, text, uuid), public.studio_move_lock(timestamptz) from public, anon, authenticated;
grant execute on function public.studio_move_rows(text, jsonb, jsonb), public.studio_move_login(jsonb, boolean), public.studio_move_key(text, uuid, text, uuid), public.studio_move_lock(timestamptz) to service_role;
revoke all on function public.studio_move_gate() from public;
grant execute on function public.studio_move_gate() to anon, authenticated, service_role;
-- Turning the gate on is part of the switch itself, not of this file:
--   alter role authenticator set pgrst.db_pre_request = 'public.studio_move_gate'; notify pgrst, 'reload config';

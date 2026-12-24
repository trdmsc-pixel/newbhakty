-- For the move to the studio's own database: lets only the server read the sign-ins (passwords stay locked as they are).
create or replace function public.studio_move_logins() returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object(
    'users', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'email', email, 'encrypted_password', encrypted_password, 'email_confirmed_at', email_confirmed_at, 'last_sign_in_at', last_sign_in_at,
      'raw_app_meta_data', raw_app_meta_data, 'raw_user_meta_data', raw_user_meta_data, 'created_at', created_at, 'updated_at', updated_at)), '[]') from auth.users where deleted_at is null),
    'owners', jsonb_build_object(
      'studio', (select coalesce(jsonb_agg(m[1]), '[]') from pg_catalog.pg_proc p, regexp_matches(p.prosrc, '''([^''\s]+@[^''\s]+)''', 'g') m where p.oid = 'public.studio_os_is_owner()'::regprocedure),
      'site', (select coalesce(jsonb_agg(m[1]), '[]') from pg_catalog.pg_proc p, regexp_matches(p.prosrc, '''([^''\s]+@[^''\s]+)''', 'g') m where p.oid = 'public.is_bhakty_admin()'::regprocedure)))
$$;
revoke all on function public.studio_move_logins() from public, anon, authenticated;
grant execute on function public.studio_move_logins() to service_role;

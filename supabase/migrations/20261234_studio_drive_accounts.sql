-- Google Drive accounts for Studio OS (several can be connected). Refresh tokens live in Supabase Vault;
-- the table holds only the vault secret id. Read and written by the API with the service role only.
create table if not exists public.studio_drive_accounts (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  name text,
  photo_url text,
  label text,
  refresh_token_secret_id uuid,
  granted_scopes text,
  connected_at timestamptz not null default now(),
  needs_reconnect boolean not null default false,
  last_error text,
  is_active boolean not null default true,
  archived_at timestamptz,
  position int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.studio_drive_accounts enable row level security;

create or replace function public.studio_drive_save_token(p_email text, p_token text, p_name text default null, p_photo text default null, p_scopes text default null)
returns uuid language plpgsql security definer set search_path = public, vault as $$
declare v_row public.studio_drive_accounts%rowtype; v_secret uuid; v_id uuid;
begin
  select * into v_row from public.studio_drive_accounts where email = lower(p_email);
  if found and v_row.refresh_token_secret_id is not null then
    perform vault.update_secret(v_row.refresh_token_secret_id, p_token);
    v_secret := v_row.refresh_token_secret_id;
  else
    v_secret := vault.create_secret(p_token, 'studio_drive_' || lower(p_email) || '_' || substr(md5(random()::text), 1, 6), 'Studio OS Google Drive refresh token');
  end if;
  insert into public.studio_drive_accounts (email, name, photo_url, refresh_token_secret_id, granted_scopes, connected_at, needs_reconnect, last_error, is_active, archived_at)
  values (lower(p_email), p_name, p_photo, v_secret, p_scopes, now(), false, null, true, null)
  on conflict (email) do update set
    name = coalesce(excluded.name, public.studio_drive_accounts.name),
    photo_url = coalesce(excluded.photo_url, public.studio_drive_accounts.photo_url),
    refresh_token_secret_id = excluded.refresh_token_secret_id,
    granted_scopes = excluded.granted_scopes,
    connected_at = now(), needs_reconnect = false, last_error = null, is_active = true, archived_at = null, updated_at = now()
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.studio_drive_get_token(p_account_id uuid)
returns text language sql security definer set search_path = public, vault as $$
  select ds.decrypted_secret from public.studio_drive_accounts a
  join vault.decrypted_secrets ds on ds.id = a.refresh_token_secret_id
  where a.id = p_account_id and a.is_active;
$$;

create or replace function public.studio_drive_forget_token(p_account_id uuid)
returns void language plpgsql security definer set search_path = public, vault as $$
declare v_secret uuid;
begin
  select refresh_token_secret_id into v_secret from public.studio_drive_accounts where id = p_account_id;
  if v_secret is not null then delete from vault.secrets where id = v_secret; end if;
  update public.studio_drive_accounts set refresh_token_secret_id = null, is_active = false, archived_at = now(), updated_at = now() where id = p_account_id;
end $$;

revoke all on function public.studio_drive_save_token(text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.studio_drive_get_token(uuid) from public, anon, authenticated;
revoke all on function public.studio_drive_forget_token(uuid) from public, anon, authenticated;
grant execute on function public.studio_drive_save_token(text, text, text, text, text) to service_role;
grant execute on function public.studio_drive_get_token(uuid) to service_role;
grant execute on function public.studio_drive_forget_token(uuid) to service_role;

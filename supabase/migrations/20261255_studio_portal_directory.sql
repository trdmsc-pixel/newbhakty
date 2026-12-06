-- Directory placement must not rewrite portal authorization or history.
-- Portal views still join studio_client_contacts.client_id (the actual data scope).
alter table public.studio_client_contacts
  add column if not exists directory_client_id uuid references public.studio_clients(id) on delete restrict;
alter table public.studio_clients
  add column if not exists directory_archived_at timestamptz;
create index if not exists studio_client_contacts_directory_client_idx
  on public.studio_client_contacts (directory_client_id) where directory_client_id is not null;

create or replace function public.studio_move_portal_directory(
  p_contact_id uuid, p_expected_directory_client_id uuid, p_destination_client_id uuid, p_actor text
) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_contact public.studio_client_contacts%rowtype;
  v_directory uuid;
  v_locked int;
begin
  select * into v_contact from public.studio_client_contacts
    where id = p_contact_id and archived_at is null and (is_portal_user or directory_client_id is not null) for update;
  if not found then
    raise exception 'That portal contact is not active.' using errcode = 'P0002';
  end if;
  v_directory := coalesce(v_contact.directory_client_id, v_contact.client_id);
  if p_expected_directory_client_id is distinct from v_directory then
    raise exception 'The portal placement changed. Refresh Clients before moving it.' using errcode = '40001';
  end if;
  if p_destination_client_id is null or p_destination_client_id = v_directory then
    raise exception 'Choose a different client.' using errcode = '22023';
  end if;
  -- Lock both client rows in a consistent order; an archived target is never selected.
  perform 1 from public.studio_clients where id in (v_contact.client_id, p_destination_client_id)
    and archived_at is null and (id <> p_destination_client_id or directory_archived_at is null)
    order by id for update;
  get diagnostics v_locked = row_count;
  if v_locked <> (case when v_contact.client_id = p_destination_client_id then 1 else 2 end) then
    raise exception 'The original or destination client is unavailable.' using errcode = 'P0002';
  end if;
  -- Directory is owner metadata: no effect on app_metadata, login, role, contacts
  -- with the same credential, or the original client_id and business history.
  if exists(select 1 from public.studio_client_contacts c
    where c.id <> v_contact.id and c.archived_at is null
      and coalesce(c.directory_client_id, c.client_id) = p_destination_client_id
      and ((c.auth_user_id is not null and c.auth_user_id = v_contact.auth_user_id)
        or (nullif(pg_catalog.lower(pg_catalog.btrim(c.email)), '') is not null
          and pg_catalog.lower(pg_catalog.btrim(c.email)) = pg_catalog.lower(pg_catalog.btrim(v_contact.email))))) then
    raise exception 'That person already has a contact in the destination. Resolve the duplicate first.' using errcode = '23505';
  end if;
  update public.studio_client_contacts
     set directory_client_id = nullif(p_destination_client_id, v_contact.client_id), updated_at = now()
   where id = v_contact.id;
  insert into public.studio_activity_log (actor, actor_name, entity_type, entity_id, action, diff)
  values ('member', left(p_actor, 255), 'client', p_destination_client_id, 'moved a portal login in the client directory',
    jsonb_build_object('contact_id', v_contact.id, 'prior_directory_client_id', v_directory,
      'directory_client_id', p_destination_client_id, 'portal_scope_client_id', v_contact.client_id));
  return jsonb_build_object('directory_client_id', p_destination_client_id, 'portal_scope_client_id', v_contact.client_id);
end;
$$;

create or replace function public.studio_set_client_directory_archive(p_client_id uuid, p_hidden boolean, p_actor text)
returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare v_client public.studio_clients%rowtype;
begin
  select * into v_client from public.studio_clients where id = p_client_id and archived_at is null for update;
  if not found then raise exception 'Client record is unavailable.' using errcode = 'P0002'; end if;
  if p_hidden is null then raise exception 'Choose whether to hide the client.' using errcode = '22023'; end if;
  if p_hidden = (v_client.directory_archived_at is not null) then return jsonb_build_object('hidden', p_hidden); end if;
  if p_hidden and (
    v_client.name ~* '^internal'
    or not exists(select 1 from public.studio_client_contacts c where c.archived_at is null
      and c.client_id = p_client_id and c.directory_client_id is not null and c.is_portal_user)
    or exists(select 1 from public.studio_client_contacts c where c.archived_at is null
      and coalesce(c.directory_client_id, c.client_id) = p_client_id)
  ) then
    raise exception 'Only a historical portal client with no contacts listed here can be hidden.' using errcode = '23514';
  end if;
  update public.studio_clients set directory_archived_at = case when p_hidden then now() else null end
    where id = p_client_id;
  insert into public.studio_activity_log (actor, actor_name, entity_type, entity_id, action)
  values ('member', left(p_actor, 255), 'client', p_client_id,
    case when p_hidden then 'hid historical portal client from active directory' else 'restored client to active directory' end);
  return jsonb_build_object('hidden', p_hidden);
end;
$$;

revoke all on function public.studio_move_portal_directory(uuid,uuid,uuid,text) from public, anon, authenticated;
revoke all on function public.studio_set_client_directory_archive(uuid,boolean,text) from public, anon, authenticated;
grant execute on function public.studio_move_portal_directory(uuid,uuid,uuid,text) to service_role;
grant execute on function public.studio_set_client_directory_archive(uuid,boolean,text) to service_role;

-- Backstop for DB/legacy deletion: preserve clients on either end of an active move.
create or replace function public.studio_guard_portal_directory_client()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (new.archived_at is null or old.archived_at is not null) then return new; end if;
  if exists(select 1 from public.studio_client_contacts c where c.archived_at is null
    and c.directory_client_id is not null and (c.client_id = old.id or c.directory_client_id = old.id)) then
    raise exception 'This client is linked to moved portal contacts. Restore their placement before deleting or disabling this client.'
      using errcode = '23514';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.studio_guard_portal_directory_client() from public, anon, authenticated;
drop trigger if exists studio_guard_portal_directory_client on public.studio_clients;
create trigger studio_guard_portal_directory_client before delete or update of archived_at on public.studio_clients
  for each row execute function public.studio_guard_portal_directory_client();

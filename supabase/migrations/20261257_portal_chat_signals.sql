-- No message or draft body travels over Realtime. Clients fetch authorized rows
-- using the same portal views / owner RLS after a private refresh event.
drop policy if exists studio_portal_chat_receive on realtime.messages;
create policy studio_portal_chat_receive on realtime.messages for select to authenticated
using (
  extension = 'broadcast'
  and realtime.topic() ~ '^portal-chat:[0-9a-f-]{36}$'
  and (public.studio_os_is_owner()
    or substring(realtime.topic() from 13) in (select public.portal_client_ids()::text))
);

create or replace function public.portal_chat_context()
returns uuid language sql stable security definer set search_path = '' as $$
  select c.client_id from public.studio_client_contacts c
   join public.studio_clients a on a.id = c.client_id and a.archived_at is null
   where c.id = public.portal_contact_id();
$$;

create or replace function public.portal_chat_typing(p_client uuid,p_thread uuid,p_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_owner boolean;
begin
  if auth.uid() is null or p_client is null or p_active is null then
    raise exception 'not_permitted' using errcode = '42501';
  end if;
  v_owner := coalesce(public.studio_os_is_owner(),false);
  if (not v_owner and p_client not in (select public.portal_client_ids()))
    or not exists(select 1 from public.studio_clients c where c.id=p_client and c.archived_at is null)
    or (p_thread is not null and not exists(select 1 from public.studio_portal_messages m
      where m.id=p_thread and m.client_id=p_client and m.archived_at is null)) then
    raise exception 'not_permitted' using errcode = '42501';
  end if;
  -- No direct client INSERT policy is added. Role and thread are validated here.
  perform realtime.send(jsonb_build_object('side',case when v_owner then 'studio' else 'client' end,
    'active',p_active,'thread',p_thread),'typing','portal-chat:' || p_client::text,true);
end;
$$;

create or replace function public.studio_chat_receipts(p_ids uuid[],p_client uuid,p_read boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not coalesce(public.studio_os_is_owner(),false) or p_read is null
    or (p_read and p_client is null) or coalesce(cardinality(p_ids),0) > 500 then
    raise exception 'not_permitted' using errcode = '42501';
  end if;
  update public.studio_portal_messages m
     set delivered_to_studio_at=coalesce(m.delivered_to_studio_at,now()),
         read_by_studio_at=case when p_read then coalesce(m.read_by_studio_at,now()) else m.read_by_studio_at end
   where m.id=any(p_ids) and m.archived_at is null and not m.from_studio
     and (p_client is null or m.client_id=p_client)
     and (m.delivered_to_studio_at is null or (p_read and m.read_by_studio_at is null));
end;
$$;

create or replace view public.portal_personal_messages as
 select m.id,m.project_id,m.body,m.from_studio,m.author_name,m.created_at,
 coalesce(r.seen_at,case when not exists(select from public.portal_message_receipts any_read where any_read.message_id=m.id) then m.read_by_client_at end) as read_by_client_at,
 m.read_by_studio_at,m.delivered_to_studio_at,m.delivered_to_client_at,m.gate_id,m.parent_id,m.kind,m.subject,m.attachments,
 original.client_id,
 coalesce(not m.from_studio and original.contact_id=public.portal_contact_id(),false) as sent_by_me
 from public.portal_messages m
 join public.studio_portal_messages original on original.id=m.id
 left join public.portal_message_receipts r on r.message_id=m.id and r.contact_id=public.portal_contact_id();

create or replace function public.studio_portal_chat_emit_refresh(p_client uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_key text;
begin
  if p_client is null then return; end if;
  -- Coalesce receipt batches/overlapping trigger paths to one event per scope
  -- in a transaction. This setting is cleared at transaction end.
  v_key := 'studio_chat.studio_' || replace(p_client::text,'-','');
  if current_setting(v_key,true) = '1' then return; end if;
  perform set_config(v_key,'1',true);
  perform realtime.send('{}'::jsonb,'refresh','portal-chat:' || p_client::text,true);
end;
$$;

create or replace function public.studio_portal_chat_refresh()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='UPDATE' and old is not distinct from new then return null; end if;
  perform public.studio_portal_chat_emit_refresh(case when tg_op='DELETE' then old.client_id else new.client_id end);
  if tg_op='UPDATE' and old.client_id is distinct from new.client_id then
    perform public.studio_portal_chat_emit_refresh(old.client_id);
  end if;
  return null;
exception when others then
  -- A Realtime outage must not prevent storage of chat messages/read receipts.
  return null;
end;
$$;
drop trigger if exists studio_portal_chat_refresh on public.studio_portal_messages;
create trigger studio_portal_chat_refresh after insert or update or delete on public.studio_portal_messages
for each row execute function public.studio_portal_chat_refresh();

-- A second contact's read receipt may not change the aggregate message row.
create or replace function public.studio_portal_chat_personal_refresh()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_scope uuid;
begin
  select m.client_id into v_scope from public.studio_portal_messages m where m.id=new.message_id;
  perform public.studio_portal_chat_emit_refresh(v_scope);
  return null;
exception when others then return null;
end;
$$;
drop trigger if exists studio_portal_chat_personal_refresh on public.portal_message_receipts;
create trigger studio_portal_chat_personal_refresh after insert on public.portal_message_receipts
for each row execute function public.studio_portal_chat_personal_refresh();

revoke all on function public.portal_chat_context() from public, anon;
revoke all on function public.portal_chat_typing(uuid,uuid,boolean) from public, anon;
revoke all on function public.studio_chat_receipts(uuid[],uuid,boolean) from public, anon;
revoke all on function public.studio_portal_chat_emit_refresh(uuid) from public, anon, authenticated;
revoke all on function public.studio_portal_chat_refresh() from public, anon, authenticated;
revoke all on function public.studio_portal_chat_personal_refresh() from public, anon, authenticated;
grant execute on function public.portal_chat_context() to authenticated;
grant execute on function public.portal_chat_typing(uuid,uuid,boolean) to authenticated;
grant execute on function public.studio_chat_receipts(uuid[],uuid,boolean) to authenticated;

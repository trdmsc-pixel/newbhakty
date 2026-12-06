-- Synthetic identities and data; rollback even after a successful run.
begin;
do $$
declare
  company_a uuid := gen_random_uuid();
  company_b uuid := gen_random_uuid();
  user_a uuid := gen_random_uuid();
  user_b uuid := gen_random_uuid();
  owner_id uuid := gen_random_uuid();
  contact_a uuid := gen_random_uuid();
  contact_b uuid := gen_random_uuid();
  msg_a uuid := gen_random_uuid();
  msg_b uuid := gen_random_uuid();
  stamp timestamptz := '2026-01-01T12:00:00Z';
begin
  insert into auth.users(id,email) values(user_a,'portal-chat-a@example.invalid'),
    (user_b,'portal-chat-b@example.invalid'),(owner_id,'portal-chat-owner@example.invalid');
  insert into public.studio_members(user_id,name,email,role) values(owner_id,'Chat fixture owner','portal-chat-owner@example.invalid','owner');
  insert into public.studio_clients(id,name,organisation) values(company_a,'Chat A','Chat A'),(company_b,'Chat B','Chat B');
  insert into public.studio_client_contacts(id,client_id,auth_user_id,name,is_portal_user) values
    (contact_a,company_a,user_a,'Contact A',true),(contact_b,company_b,user_b,'Contact B',true);
  insert into public.studio_portal_messages(id,client_id,contact_id,body,from_studio,delivered_to_studio_at)
    values(msg_a,company_a,contact_a,'A private chat',false,stamp),
      (msg_b,company_b,contact_b,'B private chat',false,null);

  if has_function_privilege('anon','public.portal_chat_typing(uuid,uuid,boolean)','execute') or
    has_function_privilege('authenticated','public.studio_portal_chat_emit_refresh(uuid)','execute') then
    raise exception 'Unsafe chat broadcast grants';
  end if;
  perform set_config('request.jwt.claims',json_build_object('sub',user_a)::text,true);
  perform set_config('request.jwt.claim.sub',user_a::text,true);
  if public.portal_chat_context() is distinct from company_a
    or not exists(select from public.portal_personal_messages where id=msg_a and sent_by_me and client_id=company_a)
    or exists(select from public.portal_personal_messages where id=msg_b) then
    raise exception 'Chat metadata widened visibility or changed attribution';
  end if;
  perform public.portal_chat_typing(company_a,msg_a,true);
  begin
    perform public.portal_chat_typing(company_b,msg_b,true);
    raise exception 'Cross-company typing was allowed';
  exception when insufficient_privilege then null; end;
  begin
    perform public.portal_chat_typing(company_a,msg_b,true);
    raise exception 'A thread from another company was accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.studio_chat_receipts(array[msg_a],company_a,true);
    raise exception 'A client could claim the studio read their message';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claims',json_build_object('sub',owner_id)::text,true);
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform public.portal_chat_typing(company_a,msg_a,true);
  perform public.studio_chat_receipts(array[msg_a,msg_b],company_a,true);
  if not exists(select from public.studio_portal_messages where id=msg_a and delivered_to_studio_at=stamp and read_by_studio_at is not null) then
    raise exception 'Read receipt missing or delivery time was overwritten';
  end if;
  if exists(select from public.studio_portal_messages where id=msg_b and (read_by_studio_at is not null or delivered_to_studio_at is not null)) then
    raise exception 'Reading client A changed receipts in client B';
  end if;
end $$;
rollback;

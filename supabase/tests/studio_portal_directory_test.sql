-- Run in a test database after Studio OS migrations; synthetic and rolled back.
begin;
do $$
declare
  root uuid := gen_random_uuid();
  first_company uuid := gen_random_uuid();
  second_company uuid := gen_random_uuid();
  first_user uuid := gen_random_uuid();
  second_user uuid := gen_random_uuid();
  new_user uuid := gen_random_uuid();
  first_contact uuid := gen_random_uuid();
  second_contact uuid := gen_random_uuid();
  new_contact uuid := gen_random_uuid();
  shared_project uuid := gen_random_uuid();
  destination_project uuid := gen_random_uuid();
  saved_count int;
  target_email text := 'move-first@example.invalid';
begin
  if has_function_privilege('authenticated','public.studio_move_portal_directory(uuid,uuid,uuid,text)','execute')
    or has_function_privilege('anon','public.studio_set_client_directory_archive(uuid,boolean,text)','execute')
    or not has_function_privilege('service_role','public.studio_move_portal_directory(uuid,uuid,uuid,text)','execute') then
    raise exception 'Portal directory RPC privileges are incorrect';
  end if;
  insert into auth.users(id,email) values (first_user,target_email),
    (second_user,'move-second@example.invalid'), (new_user,'move-new@example.invalid');
  insert into public.studio_clients(id,name,organisation) values(root,'Historical owner','Historical owner'),
    (first_company,'First company','First company'), (second_company,'Second company','Second company');
  insert into public.studio_projects(id,code,title,client_id,portal_visible) values
    (shared_project,'MOVE-' || shared_project,'Shared historical project',root,true),
    (destination_project,'MOVE-' || destination_project,'First company confidential data',first_company,true);
  insert into public.studio_client_contacts(id,client_id,name,email,is_portal_user,auth_user_id,portal_login_id,portal_role)
    values (first_contact,root,'Existing first',target_email,true,first_user,'MOVE-FIRST','admin'),
      (second_contact,root,'Existing second','move-second@example.invalid',true,second_user,'MOVE-SECOND','approver'),
      (new_contact,first_company,'Unrelated login','move-new@example.invalid',true,new_user,'MOVE-NEW','viewer');

  -- A pre-existing directory contact with the same normalized email blocks the move.
  update public.studio_client_contacts set email = upper(target_email) where id = new_contact;
  begin
    perform public.studio_move_portal_directory(first_contact,root,first_company,'Fixture owner');
    raise exception 'The duplicate was accepted';
  exception when unique_violation then null;
  end;
  update public.studio_client_contacts set email = 'move-new@example.invalid' where id = new_contact;

  perform public.studio_move_portal_directory(first_contact,root,first_company,'Fixture owner');
  begin
    perform public.studio_set_client_directory_archive(root,true,'Fixture owner');
    raise exception 'A company with a remaining contact was hidden';
  exception when check_violation then null;
  end;
  begin
    perform public.studio_move_portal_directory(first_contact,root,second_company,'Fixture owner');
    raise exception 'A stale request was accepted';
  exception when serialization_failure then null;
  end;
  perform public.studio_move_portal_directory(second_contact,root,second_company,'Fixture owner');
  perform public.studio_set_client_directory_archive(root,true,'Fixture owner');
  select count(*) into saved_count from public.studio_client_contacts
   where client_id = root and is_portal_user and ((id = first_contact and auth_user_id = first_user and directory_client_id = first_company and portal_login_id = 'MOVE-FIRST' and portal_role = 'admin')
    or (id = second_contact and auth_user_id = second_user and directory_client_id = second_company and portal_login_id = 'MOVE-SECOND' and portal_role = 'approver'));
  if saved_count <> 2 then raise exception 'Contact identity, role or authority was changed'; end if;
  if not exists(select from public.studio_clients where id=root and archived_at is null and directory_archived_at is not null) then
    raise exception 'The historical owner was actually archived or still shown';
  end if;
  if not exists(select from public.studio_projects where id=shared_project and client_id=root) then
    raise exception 'The historical project was moved';
  end if;

  perform set_config('request.jwt.claims',json_build_object('sub',first_user,'email',target_email)::text,true);
  perform set_config('request.jwt.claim.sub',first_user::text,true);
  if not exists(select from public.portal_projects where id=shared_project)
    or exists(select from public.portal_projects where id=destination_project) then
    raise exception 'First moved login lost access or gained destination access';
  end if;
  perform set_config('request.jwt.claims',json_build_object('sub',second_user,'email','move-second@example.invalid')::text,true);
  perform set_config('request.jwt.claim.sub',second_user::text,true);
  if not exists(select from public.portal_projects where id=shared_project)
    or exists(select from public.portal_projects where id=destination_project) then
    raise exception 'Second moved login lost access or gained destination access';
  end if;
  perform set_config('request.jwt.claims',json_build_object('sub',new_user,'email','move-new@example.invalid')::text,true);
  perform set_config('request.jwt.claim.sub',new_user::text,true);
  if exists(select from public.portal_projects where id=shared_project)
    or not exists(select from public.portal_projects where id=destination_project) then
    raise exception 'A destination-company login inherited the historic shared project';
  end if;

  begin
    update public.studio_clients set archived_at=now() where id=root;
    raise exception 'Destructive archive was allowed';
  exception when check_violation then null;
  end;
  begin
    delete from public.studio_clients where id=second_company;
    raise exception 'Destructive delete of destination was allowed';
  exception when check_violation then null;
  end;
  perform public.studio_set_client_directory_archive(root,false,'Fixture owner');
  perform public.studio_move_portal_directory(first_contact,first_company,root,'Fixture owner');
  if not exists(select from public.studio_client_contacts where id=first_contact and client_id=root and directory_client_id is null) then
    raise exception 'Restore of original directory placement failed';
  end if;
end $$;
rollback;

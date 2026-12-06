begin;
do $$
begin
  if has_table_privilege('anon', 'public.studio_mcp_money_views', 'select')
    or has_table_privilege('authenticated', 'public.studio_mcp_money_views', 'insert')
    or has_table_privilege('service_role', 'public.studio_mcp_money_views', 'delete')
    or not has_table_privilege('service_role', 'public.studio_mcp_money_views', 'update')
    or not (select relrowsecurity from pg_class where oid = 'public.studio_mcp_money_views'::regclass) then
    raise exception 'Saved Money views privileges are not limited to service-role upserts';
  end if;
end
$$;
set local role service_role;
insert into public.studio_mcp_money_views(name_key,name,definition)
values ('test-travel', 'Test Travel', '{"type":"records","filters":{"dataset":"expenses","category":"travel"}}');
update public.studio_mcp_money_views
set revision = revision + 1
where name_key = 'test-travel' and revision = 1;
do $$
begin
  if not exists (select from public.studio_mcp_money_views where name_key = 'test-travel' and revision = 2) then
    raise exception 'Could not change the view revision';
  end if;
  begin
    insert into public.studio_mcp_money_views(name_key,name,definition)
    values ('bad-test-view', 'Bad View', '{}');
    raise exception 'Invalid saved view accepted';
  exception when check_violation then null;
  end;
end
$$;
rollback;

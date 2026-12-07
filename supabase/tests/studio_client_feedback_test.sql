-- Apply the application migrations to an isolated database first. All data below is synthetic.
begin;
insert into auth.users(id) values
 ('10000000-0000-4000-8000-000000000001'),('10000000-0000-4000-8000-000000000002'),('10000000-0000-4000-8000-000000000003');
insert into public.studio_members(id,user_id,name,role) values
 ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','Fixture Owner A','owner'),
 ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','Fixture Owner B','owner');
insert into public.studio_clients(id,name,organisation) values ('30000000-0000-4000-8000-000000000001','Fixture Client','Fixture Org');
insert into public.studio_projects(id,code,title,client_id) values
 ('40000000-0000-4000-8000-000000000001','FBTEST001','Fixture Film','30000000-0000-4000-8000-000000000001');
insert into public.studio_shots(id,project_id,shot_code,episode,title) values
 ('50000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','XSHOT6',6,'Fixture Shot');
insert into public.studio_approvals(id,project_id,client_id,entity_type,entity_id,decision,comment,created_at) values
 ('60000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','deliverable','50000000-0000-4000-8000-000000000001',
  'changes_requested','Tighten framing','2026-12-05T12:00Z');
insert into public.studio_portal_messages(id,client_id,project_id,body,from_studio,created_at,read_by_studio_at) values
 ('70000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','Incoming project note',false,'2026-12-05T12:00Z',null),
 ('70000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000001',null,'General welcome',false,'2026-12-04T12:00Z','2026-12-05T13:00Z'),
 ('70000000-0000-4000-8000-000000000003','30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','Outbound should not show',true,'2026-12-05T14:00Z',null);

set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000003","role":"authenticated"}',true);
do $$
begin
 begin
  perform public.studio_feedback_feed();
  raise exception 'non-owner feed unexpectedly allowed';
 exception when insufficient_privilege then null;
 end;
 begin
  perform public.studio_feedback_set_read('message:70000000-0000-4000-8000-000000000001',true);
  raise exception 'non-owner mutation unexpectedly allowed';
 exception when insufficient_privilege then null;
 end;
 begin
  perform 1 from public.studio_feedback_source;
  raise exception 'non-owner direct view unexpectedly allowed';
 exception when insufficient_privilege then null;
 end;
end $$;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
do $$
declare f jsonb; f2 jsonb; shot text := 'approval:60000000-0000-4000-8000-000000000001'; root uuid:='40000000-0000-4000-8000-000000000001'; item jsonb;
begin
 f:=public.studio_feedback_feed(1);
 if (f->>'unreadCount')::int<>2 or (f->'unreadByProject'->root::text->'tabs'->>'production')::int<>1 then raise exception 'global counts miscomputed: %',f; end if;
 if f->'nextCursor' = 'null'::jsonb then raise exception 'cursor missing'; end if;
 f2:=public.studio_feedback_feed(10,(f->'nextCursor'->>'createdAt')::timestamptz,f->'nextCursor'->>'id');
 if jsonb_array_length(f2->'items')<>2 or exists(select 1 from jsonb_array_elements(f2->'items') as x where x->>'feedback_id'=f->'items'->0->>'feedback_id') then raise exception 'pagination duplicated or skipped an item'; end if;
 f2:=public.studio_feedback_feed(p_search=>'film tighten');
 item:=f2->'items'->0;
 if item->>'feedback_id' is distinct from shot or item->>'tab' is distinct from 'production' or item->>'target_kind' is distinct from 'shot' or (item->>'episode')::int<>6 then raise exception 'shot target lost or search failed: %',item; end if;
 if jsonb_array_length(public.studio_feedback_feed(p_no_project=>true)->'items')<>1 then raise exception 'projectless search failed'; end if;
 perform public.studio_feedback_set_status(shot,'resolved');
 f2:=public.studio_feedback_feed(p_kind=>'approval');
 if f2->'items'->0->>'state' is distinct from 'resolved' or f2->'items'->0->>'read_at' is not null then raise exception 'mutation conflated workflow with read'; end if;
 perform public.studio_feedback_set_read(shot,true);
 if (public.studio_feedback_feed(0)->>'unreadCount')::int<>1 then raise exception 'badge did not update'; end if;
 perform public.studio_feedback_set_read('message:70000000-0000-4000-8000-000000000002',false);
 if (public.studio_feedback_feed(0)->>'unreadCount')::int<>2 then raise exception 'explicit unread did not override old message receipt'; end if;
end $$;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
do $$
declare f jsonb;
begin
 f:=public.studio_feedback_feed(p_kind=>'approval');
 if f->'items'->0->>'state' is distinct from 'resolved' or f->'items'->0->>'read_at' is not null or (f->>'unreadCount')::int<>2 then
 raise exception 'workflow not shared or read receipt leaked across owners'; end if;
end $$;
rollback;

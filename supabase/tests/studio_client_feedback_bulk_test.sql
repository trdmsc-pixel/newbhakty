-- Run only against an isolated database after the feedback migrations.
begin;
insert into auth.users(id) values ('10000000-0000-4000-8000-000000000091'),('10000000-0000-4000-8000-000000000092');
insert into public.studio_members(id,user_id,name,role) values
 ('20000000-0000-4000-8000-000000000091','10000000-0000-4000-8000-000000000091','Bulk Fixture Owner','owner');
insert into public.studio_clients(id,name,organisation) values
 ('30000000-0000-4000-8000-000000000091','Bulk fixture client','Bulk fixture org');
insert into public.studio_portal_messages(id,client_id,body,from_studio,created_at,read_by_studio_at) values
 ('70000000-0000-4000-8000-000000000091','30000000-0000-4000-8000-000000000091','First original message',false,'2026-12-05T12:00Z',null),
 ('70000000-0000-4000-8000-000000000092','30000000-0000-4000-8000-000000000091','Second original message',false,'2026-12-05T12:00Z',null),
 ('70000000-0000-4000-8000-000000000093','30000000-0000-4000-8000-000000000091','Outside selection',false,'2026-12-05T12:00Z',null),
 ('70000000-0000-4000-8000-000000000094','30000000-0000-4000-8000-000000000091','Outbound not part of owner feed',true,'2026-12-05T12:00Z',null);
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000092',true);
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000092","role":"authenticated"}',true);
do $$
begin
 if has_function_privilege('anon','public.studio_feedback_set_statuses(text[],text)','EXECUTE') then raise exception 'anonymous execute granted'; end if;
 begin
  perform public.studio_feedback_set_statuses(array['message:70000000-0000-4000-8000-000000000091'],'reviewing');
  raise exception 'nonowner write unexpectedly allowed';
 exception when insufficient_privilege then null;
 end;
end $$;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000091',true);
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000091","role":"authenticated"}',true);
do $$
declare
 a text := 'message:70000000-0000-4000-8000-000000000091';
 b text := 'message:70000000-0000-4000-8000-000000000092';
 c text := 'message:70000000-0000-4000-8000-000000000093';
 out_id text := 'message:70000000-0000-4000-8000-000000000094';
 missing_id text := 'message:70000000-0000-4000-8000-000000000099';
 f jsonb;
begin
 perform public.studio_feedback_set_read(a,true);
 perform public.studio_feedback_set_status(b,'reviewing');
 begin
  perform public.studio_feedback_set_statuses(array[a,b,missing_id],'resolved');
  raise exception 'unknown item did not reject whole batch';
 exception when no_data_found then null;
 end;
 begin
  perform public.studio_feedback_set_statuses(array[a,b,out_id],'resolved');
  raise exception 'outbound was allowed into inbox workflow';
 exception when no_data_found then null;
 end;
 begin
  perform public.studio_feedback_set_statuses(array[a,b,null],'resolved');
  raise exception 'null item allowed';
 exception when invalid_parameter_value then null;
 end;
 begin
  perform public.studio_feedback_set_statuses(array_fill(a,array[251]),'resolved');
  raise exception 'over-limit input unexpectedly succeeded';
 exception when invalid_parameter_value then null;
 end;
 begin
  perform public.studio_feedback_set_statuses(array[a,b],'archived');
  raise exception 'unknown workflow status unexpectedly succeeded';
 exception when invalid_parameter_value then null;
 end;
 f:=public.studio_feedback_feed(p_kind=>'message');
 if not exists(select 1 from jsonb_array_elements(f->'items') j where j->>'feedback_id'=a and j->>'state'='new') or
    not exists(select 1 from jsonb_array_elements(f->'items') j where j->>'feedback_id'=b and j->>'state'='reviewing') then
  raise exception 'invalid selection partially changed existing entries';
 end if;
 if public.studio_feedback_set_statuses(array[b,a,a],'resolved') <> 2 then raise exception 'deduplication count was wrong'; end if;
 f:=public.studio_feedback_feed(p_kind=>'message');
 if (select count(*) from jsonb_array_elements(f->'items') j where j->>'feedback_id' in (a,b) and j->>'state'='resolved') <>2 or
    not exists(select 1 from jsonb_array_elements(f->'items') j where j->>'feedback_id'=c and j->>'state'='new') or
    not exists(select 1 from jsonb_array_elements(f->'items') j where j->>'feedback_id'=a and j->>'read_at' is not null and j->>'body'='First original message') or
    not exists(select 1 from jsonb_array_elements(f->'items') j where j->>'feedback_id'=b and j->>'read_at' is null and j->>'body'='Second original message')
 then raise exception 'bulk write changed receipts, unrelated state or original message data'; end if;
end $$;
reset role;
do $$
begin
 if exists(select from public.studio_portal_messages where id in ('70000000-0000-4000-8000-000000000091','70000000-0000-4000-8000-000000000092') and read_by_studio_at is not null) then
  raise exception 'bulk write touched original portal receipts';
 end if;
end $$;
rollback;

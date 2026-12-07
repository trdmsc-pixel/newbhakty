-- A private owner feed. Its workflow and per-owner read receipts are intentionally
-- separate from portal-facing receipts, approvals, tasks and project state.
create table if not exists public.studio_feedback_workflow (
  feedback_id text primary key,
  state text not null check (state in ('new','reviewing','in_progress','resolved')),
  updated_by uuid not null,
  updated_at timestamptz not null default now()
);
create table if not exists public.studio_feedback_receipts (
  user_id uuid not null,
  feedback_id text not null,
  read_at timestamptz,
  primary key(user_id, feedback_id)
);
alter table public.studio_feedback_workflow enable row level security;
alter table public.studio_feedback_receipts enable row level security;
revoke all on public.studio_feedback_workflow, public.studio_feedback_receipts from public,anon,authenticated;

-- Use authoritative rows rather than notifications mirroring those rows. The
-- stage approvals log includes a separate event for each client revision round.
create or replace view public.studio_feedback_source as
 select r.*, p.title as project_title, p.code as project_code, c.name as client_name
 from (
   select 'message:'||m.id::text feedback_id, m.id source_id, 'message'::text kind, m.project_id, m.client_id,
     m.author_name, coalesce(nullif(m.subject,''),'Client message') title, m.body, m.created_at, m.read_by_studio_at native_read_at,
     'new'::text initial_state, null::text decision, 'thread'::text target_kind, coalesce(m.parent_id,m.id) target_id,
     null::uuid version_id, m.id comment_id, null::numeric timecode, null::integer episode,
     case when m.project_id is not null then 'emails'::text else null end tab, null::text asset_kind
   from public.studio_portal_messages m where not m.from_studio and m.archived_at is null
   union all
   select 'asset_comment:'||m.id::text, m.id, 'asset_comment', a.project_id,
     coalesce(contact.client_id,p.client_id), m.author_name, a.name, m.body, m.created_at, null,
     'new', null, case when a.kind in ('character','environment','costume','prop','vehicle','brand','background','palette','cinematography','art_direction') then 'bible' else 'asset' end,
     a.id, v.id, m.id, null, case when cardinality(a.episodes)=1 then a.episodes[1] else null end,
     'assets', a.kind
   from public.studio_asset_comments m
   join public.studio_assets a on a.id=m.asset_id and a.project_id=m.project_id and a.archived_at is null
   join public.studio_projects p on p.id=a.project_id
   left join public.studio_client_contacts contact on contact.id=m.contact_id
   left join public.studio_asset_versions v on v.id=m.version_id and v.asset_id=a.id and v.archived_at is null
   where m.from_client
   union all
   select 'review_comment:'||m.id::text,m.id,'review_comment',d.project_id,coalesce(contact.client_id,p.client_id),
     m.author_name,d.title,m.body,m.created_at,null,
     case when m.resolved_at is not null then 'resolved' else 'new' end,null,'deliverable',d.id,null,m.id,m.timecode,g.episode,
     'deliverables',null
   from public.studio_review_comments m
   join public.studio_deliverables d on d.id=m.deliverable_id and d.project_id=m.project_id and d.archived_at is null
   join public.studio_projects p on p.id=d.project_id
   left join public.studio_client_contacts contact on contact.id=m.contact_id
   left join public.studio_gates g on g.id=d.gate_id and g.project_id=d.project_id and g.archived_at is null
   where not m.from_studio and m.archived_at is null
   union all
   select 'change_request:'||r.id::text,r.id,'change_request',r.project_id,r.client_id,r.contact_name,r.title,r.description,r.created_at,null,
     case when r.status in ('done','rejected','withdrawn') then 'resolved' when r.status='accepted' then 'in_progress'
          when r.status in ('under_review','proposed') then 'reviewing' else 'new' end,null,
     'change_request',r.id,null,null,null,null,'changes',null
   from public.studio_change_requests r where r.archived_at is null
   union all
   select 'approval:'||r.id::text,r.id,'approval',r.project_id,coalesce(contact.client_id,r.client_id,p.client_id),r.contact_name,
     coalesce(r.entity_name,a.name,g.name,s.title,d.title,cr.title,'Client decision'),r.comment,r.created_at,null,
     'new',r.decision,
     case when a.id is not null and a.kind in ('character','environment','costume','prop','vehicle','brand','background','palette','cinematography','art_direction') then 'bible'
          when a.id is not null then 'asset' when g.id is not null then 'gate' when s.id is not null then 'shot' when d.id is not null then 'deliverable'
          when cr.id is not null then 'change_request' else null end,
     coalesce(a.id,g.id,s.id,d.id,cr.id),case when a.id is not null then v.id else r.version_id end,null,null,
     coalesce(g.episode,s.episode,dg.episode,case when cardinality(a.episodes)=1 then a.episodes[1] else null end),
     case when a.id is not null then 'assets' when g.id is not null then 'approvals' when s.id is not null then 'production' when d.id is not null then 'deliverables'
          when cr.id is not null then 'changes' else 'overview' end,a.kind
   from public.studio_approvals r
   join public.studio_projects p on p.id=r.project_id
   left join public.studio_client_contacts contact on contact.id=r.contact_id
   left join public.studio_assets a on r.entity_type='asset' and a.id=r.entity_id and a.project_id=r.project_id and a.archived_at is null
   left join public.studio_asset_versions v on v.id=r.version_id and v.asset_id=a.id and v.archived_at is null
   left join public.studio_gates g on r.entity_type='gate' and g.id=r.entity_id and g.project_id=r.project_id and g.archived_at is null
   -- Historical shot-review RPCs write entity_type='deliverable' with entity_id=shot ID.
   left join public.studio_shots s on r.entity_type='deliverable' and s.id=r.entity_id and s.project_id=r.project_id and s.archived_at is null
   left join public.studio_deliverables d on r.entity_type='deliverable' and d.id=r.entity_id and d.project_id=r.project_id and d.archived_at is null
   left join public.studio_gates dg on dg.id=d.gate_id and dg.project_id=r.project_id and dg.archived_at is null
   left join public.studio_change_requests cr on r.entity_type='change_request' and cr.id=r.entity_id and cr.project_id=r.project_id and cr.archived_at is null
   union all
   select 'upload:'||u.id::text,u.id,'upload',u.project_id,u.client_id,u.contact_name,u.name,u.note,u.created_at,null,
     'new',null,'upload',u.id,null,null,null,null,'deliverables',null
   from public.studio_client_uploads u where u.archived_at is null
 ) r
 left join public.studio_projects p on p.id=r.project_id and p.archived_at is null
 left join public.studio_clients c on c.id=r.client_id
 where r.project_id is null or p.id is not null;
revoke all on public.studio_feedback_source from public,anon,authenticated;

create or replace function public.studio_feedback_feed(
  p_limit integer default 80, p_before_at timestamptz default null, p_before_id text default null,
  p_project uuid default null, p_kind text default null, p_status text default null,
  p_unread boolean default false, p_search text default null,
  p_no_project boolean default false, p_client uuid default null, p_exclude_resolved boolean default false
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare actor uuid := auth.uid(); cap integer := greatest(0,least(coalesce(p_limit,80),150)); result jsonb;
begin
 if actor is null or not coalesce(public.studio_os_is_owner(),false) then raise exception 'Owner sign-in required' using errcode='42501'; end if;
 if (p_before_at is null)<>(p_before_id is null) or length(coalesce(p_before_id,''))>90 then raise exception 'Invalid cursor' using errcode='22023'; end if;
 with unseen as (
   select f.project_id,f.tab from public.studio_feedback_source f
   left join public.studio_feedback_receipts rr on rr.feedback_id=f.feedback_id and rr.user_id=actor
   where (case when rr.user_id is not null then rr.read_at else f.native_read_at end) is null
 ), tab_counts as (
   select u.project_id,u.tab,count(*) amount from unseen u where u.project_id is not null group by u.project_id,u.tab
 ), project_counts as (
   select t.project_id,sum(t.amount) total,jsonb_object_agg(coalesce(t.tab,'overview'),t.amount) tabs from tab_counts t group by t.project_id
 ), window_rows as (
   select f.*,coalesce(w.state,f.initial_state) state,
     case when rr.user_id is not null then rr.read_at else f.native_read_at end read_at
   from public.studio_feedback_source f
   left join public.studio_feedback_workflow w on w.feedback_id=f.feedback_id
   left join public.studio_feedback_receipts rr on rr.feedback_id=f.feedback_id and rr.user_id=actor
   where cap>0 and (case when coalesce(p_no_project,false) then f.project_id is null else p_project is null or f.project_id=p_project end)
     and (p_client is null or p_client=f.client_id) and (p_kind is null or f.kind=p_kind)
     and (p_status is null or coalesce(w.state,f.initial_state)=p_status)
     and (not coalesce(p_exclude_resolved,false) or coalesce(w.state,f.initial_state)<>'resolved')
     and (not coalesce(p_unread,false) or (case when rr.user_id is not null then rr.read_at else f.native_read_at end) is null)
     and (nullif(btrim(p_search),'') is null or not exists(select 1 from regexp_split_to_table(lower(left(btrim(p_search),120)), '\s+') token
       where strpos(lower(concat_ws(' ',f.title,f.body,f.project_title,f.project_code,f.client_name,f.author_name)),token)=0))
     and (p_before_at is null or (f.created_at,f.feedback_id)<(p_before_at,p_before_id))
   order by f.created_at desc,f.feedback_id desc limit cap+1
 ), page as (
   select * from window_rows order by created_at desc,feedback_id desc limit cap
 )
 select jsonb_build_object(
   'items',coalesce((select jsonb_agg(to_jsonb(r)-'native_read_at'-'initial_state' order by r.created_at desc,r.feedback_id desc) from page r),'[]'::jsonb),
   'unreadCount',(select count(*) from unseen),
   'unreadByProject',coalesce((select jsonb_object_agg(q.project_id::text,jsonb_build_object('total',q.total,'tabs',q.tabs)) from project_counts q),'{}'::jsonb),
   'nextCursor',case when cap>0 and (select count(*) from window_rows)>cap
     then (select jsonb_build_object('createdAt',r.created_at,'id',r.feedback_id) from page r order by r.created_at,r.feedback_id limit 1) else null end
 ) into result;
 return result;
end $$;

create or replace function public.studio_feedback_set_read(p_feedback text,p_read boolean)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare actor uuid := auth.uid();
begin
 if actor is null or not coalesce(public.studio_os_is_owner(),false) then raise exception 'Owner sign-in required' using errcode='42501'; end if;
 if p_read is null or coalesce(p_feedback,'') !~ '^(approval|message|asset_comment|review_comment|change_request|upload):[a-f0-9-]{36}$'
   or not exists(select 1 from public.studio_feedback_source f where f.feedback_id=p_feedback)
 then raise exception 'Feedback no longer available' using errcode='P0002'; end if;
 insert into public.studio_feedback_receipts(user_id,feedback_id,read_at) values(actor,p_feedback,case when p_read then now() else null end)
 on conflict(user_id,feedback_id) do update set read_at=case when p_read then coalesce(studio_feedback_receipts.read_at,excluded.read_at) else null end;
end $$;

create or replace function public.studio_feedback_set_status(p_feedback text,p_status text)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare actor uuid := auth.uid();
begin
 if actor is null or not coalesce(public.studio_os_is_owner(),false) then raise exception 'Owner sign-in required' using errcode='42501'; end if;
 if p_status is null or p_status not in ('new','reviewing','in_progress','resolved') then raise exception 'Invalid status' using errcode='22023'; end if;
 if coalesce(p_feedback,'') !~ '^(approval|message|asset_comment|review_comment|change_request|upload):[a-f0-9-]{36}$'
   or not exists(select 1 from public.studio_feedback_source f where f.feedback_id=p_feedback)
 then raise exception 'Feedback no longer available' using errcode='P0002'; end if;
 insert into public.studio_feedback_workflow(feedback_id,state,updated_by) values(p_feedback,p_status,actor)
 on conflict(feedback_id) do update set state=excluded.state,updated_by=actor,updated_at=now();
end $$;
revoke all on function public.studio_feedback_feed(integer,timestamptz,text,uuid,text,text,boolean,text,boolean,uuid,boolean) from public,anon,authenticated;
revoke all on function public.studio_feedback_set_read(text,boolean) from public,anon,authenticated;
revoke all on function public.studio_feedback_set_status(text,text) from public,anon,authenticated;
grant execute on function public.studio_feedback_feed(integer,timestamptz,text,uuid,text,text,boolean,text,boolean,uuid,boolean) to authenticated;
grant execute on function public.studio_feedback_set_read(text,boolean) to authenticated;
grant execute on function public.studio_feedback_set_status(text,text) to authenticated;

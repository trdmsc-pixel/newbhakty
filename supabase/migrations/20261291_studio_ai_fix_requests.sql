-- "Call an AI" to fix a prompt: requests, their messages, how each AI is woken, and script page text.
-- Additive only. Secrets live in tables only the service role can read.

alter table public.studio_scripts add column if not exists page_text jsonb; -- [{page, text}] the original script's own words

create table if not exists public.studio_ai_fix_requests (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  prompt_id uuid not null references public.studio_prompts(id) on delete cascade,
  episode int,
  ai_key text not null,                -- claude | chatgpt | gemini | other:<client id>
  client_id text,                      -- the connection it was addressed to; null for the older Claude link
  provider text not null,
  ai_name text not null,
  status text not null default 'queued' check (status in ('queued','called','reading','question','proposed','redirected','applied','refused','cancelled','failed')),
  issues text[] not null default '{}',
  base_version int,
  base_hash text not null,
  round int not null default 1,
  call_attempts int not null default 0,
  called_at timestamptz,
  arrived_at timestamptz,
  checking_at timestamptz,
  writing_at timestamptz,
  last_seen_at timestamptz,
  closed_at timestamptz,
  applied_revision int,
  previous_version int,                -- the version Undo goes back to
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Failed still counts as open: it can be called again.
create unique index if not exists studio_ai_fix_one_open on public.studio_ai_fix_requests(prompt_id)
  where status in ('queued','called','reading','question','proposed','redirected','failed');
create index if not exists studio_ai_fix_project on public.studio_ai_fix_requests(project_id, created_at desc);
create index if not exists studio_ai_fix_ai on public.studio_ai_fix_requests(ai_key, status, created_at);

create table if not exists public.studio_ai_fix_messages (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.studio_ai_fix_requests(id) on delete cascade,
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  round int not null,
  author text not null check (author in ('owner','ai')),
  type text not null check (type in ('comment','proposal','question','decision','system')),
  body text not null default '',
  proposal jsonb,
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists studio_ai_fix_messages_req on public.studio_ai_fix_messages(request_id, created_at);
create index if not exists studio_ai_fix_messages_project on public.studio_ai_fix_messages(project_id);

create table if not exists public.studio_ai_wake_targets (
  ai_key text primary key,
  display_name text,
  enabled boolean not null default true,
  fire_url text,
  fire_token text,
  bell_hash text unique,
  last_check_at timestamptz,           -- the AI really came and looked
  last_success_at timestamptz,
  last_error text,
  last_error_at timestamptz,
  updated_at timestamptz not null default now()
);
create table if not exists public.studio_ai_event_subscriptions (
  id text primary key,
  ai_key text not null,
  client_id text not null references public.studio_mcp_access_clients(id) on delete cascade,
  grant_id uuid not null,
  event_name text not null,
  url text not null,
  secret text not null,
  refresh_before timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists studio_ai_event_subscriptions_client on public.studio_ai_event_subscriptions(client_id);
create index if not exists studio_ai_event_subscriptions_ai on public.studio_ai_event_subscriptions(ai_key);

alter table public.studio_ai_fix_requests enable row level security;
alter table public.studio_ai_fix_messages enable row level security;
alter table public.studio_ai_wake_targets enable row level security;
alter table public.studio_ai_event_subscriptions enable row level security;
revoke all on public.studio_ai_fix_requests, public.studio_ai_fix_messages, public.studio_ai_wake_targets, public.studio_ai_event_subscriptions from public, anon, authenticated;
grant select on public.studio_ai_fix_requests, public.studio_ai_fix_messages to authenticated; -- changes only through the server
grant all on public.studio_ai_fix_requests, public.studio_ai_fix_messages, public.studio_ai_wake_targets, public.studio_ai_event_subscriptions to service_role;

drop policy if exists fix_requests_read on public.studio_ai_fix_requests;
create policy fix_requests_read on public.studio_ai_fix_requests for select to authenticated
  using ((select public.studio_os_is_owner()) or ((select public.studio_os_member_id()) is not null and public.studio_os_can_access_project(project_id)));
drop policy if exists fix_messages_read on public.studio_ai_fix_messages;
create policy fix_messages_read on public.studio_ai_fix_messages for select to authenticated
  using ((select public.studio_os_is_owner()) or ((select public.studio_os_member_id()) is not null and public.studio_os_can_access_project(project_id)));

create or replace function public.studio_prompt_text_hash(p_prompt text, p_negative text) returns text
language sql immutable set search_path = '' as $$ select md5(coalesce(p_prompt,'') || chr(31) || coalesce(p_negative,'')) $$;

-- Ask: one open request per prompt.
create or replace function public.studio_ai_fix_create(p_prompt uuid, p_key text, p_client text, p_provider text, p_name text, p_issues text[], p_body text)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare pr public.studio_prompts%rowtype; rid uuid; ver int;
begin
  select * into pr from public.studio_prompts where id = p_prompt and archived_at is null for update;
  if not found then raise exception 'That prompt is not available.'; end if;
  select max(version) into ver from public.studio_prompt_versions where prompt_id = p_prompt;
  insert into public.studio_ai_fix_requests(project_id, prompt_id, episode, ai_key, client_id, provider, ai_name, issues, base_version, base_hash)
    values (pr.project_id, pr.id, pr.episode, p_key, p_client, p_provider, p_name, coalesce(p_issues,'{}'), coalesce(pr.current_version, ver, 1),
            public.studio_prompt_text_hash(pr.prompt, pr.negative)) returning id into rid;
  insert into public.studio_ai_fix_messages(request_id, project_id, round, author, type, body) values (rid, pr.project_id, 1, 'owner', 'comment', coalesce(p_body,''));
  update public.studio_prompts set revision_request = jsonb_build_object('status','open','feedback',coalesce(nullif(p_body,''), array_to_string(p_issues, ', ')),
    'issues', to_jsonb(coalesce(p_issues,'{}')), 'at', now(), 'fix_request', rid) where id = pr.id;
  return rid;
end $$;

-- The AI answers: a suggestion or one question.
create or replace function public.studio_ai_fix_reply(p_request uuid, p_round int, p_type text, p_body text, p_proposal jsonb)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare r public.studio_ai_fix_requests%rowtype;
begin
  if p_type not in ('proposal','question') then raise exception 'Bad reply type'; end if;
  update public.studio_ai_fix_requests set status = case when p_type = 'proposal' then 'proposed' else 'question' end,
      arrived_at = coalesce(arrived_at, now()), last_seen_at = now(), error = null, updated_at = now()
    where id = p_request and round = p_round and status in ('queued','called','reading','redirected','failed') returning * into r;
  if not found then return false; end if;
  insert into public.studio_ai_fix_messages(request_id, project_id, round, author, type, body, proposal) values (r.id, r.project_id, r.round, 'ai', p_type, p_body, p_proposal);
  return true;
end $$;

-- The owner decides: redirect (next round), answer (same round), refuse or cancel.
create or replace function public.studio_ai_fix_decide(p_request uuid, p_action text, p_round int, p_body text)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare r public.studio_ai_fix_requests%rowtype;
begin
  if p_action = 'redirect' then
    update public.studio_ai_fix_requests set status='redirected', round=round+1, call_attempts=0, arrived_at=null, checking_at=null, writing_at=null, called_at=now(), error=null, updated_at=now()
      where id=p_request and status='proposed' and round=p_round returning * into r;
  elsif p_action = 'answer' then
    update public.studio_ai_fix_requests set status='redirected', arrived_at=null, checking_at=null, writing_at=null, called_at=now(), call_attempts=0, error=null, updated_at=now()
      where id=p_request and status='question' and round=p_round returning * into r;
  elsif p_action = 'refuse' then
    update public.studio_ai_fix_requests set status='refused', closed_at=now(), updated_at=now()
      where id=p_request and status='proposed' and round=p_round returning * into r;
  elsif p_action = 'cancel' then
    update public.studio_ai_fix_requests set status='cancelled', closed_at=now(), updated_at=now()
      where id=p_request and status in ('queued','called','reading','question','proposed','redirected','failed') returning * into r;
  else raise exception 'Bad action'; end if;
  if r.id is null then return false; end if;
  insert into public.studio_ai_fix_messages(request_id, project_id, round, author, type, body)
    values (r.id, r.project_id, r.round, 'owner', case when p_action in ('redirect','answer') then 'comment' else 'decision' end,
      case when p_action in ('redirect','answer') then coalesce(p_body,'') else concat_ws(': ', case p_action when 'refuse' then 'Refused' else 'Cancelled' end, nullif(p_body,'')) end);
  if p_action in ('refuse','cancel') then
    update public.studio_prompts set revision_request = revision_request || jsonb_build_object('status','cancelled','done_at',now())
      where id = r.prompt_id and revision_request->>'fix_request' = r.id::text and revision_request->>'status' = 'open';
  end if;
  return true;
end $$;

-- Accept, in one step. p_hash is the text the owner saw the suggestion against: if the prompt is different now, nothing is written.
create or replace function public.studio_ai_fix_accept(p_request uuid, p_round int, p_hash text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare r public.studio_ai_fix_requests%rowtype; pr public.studio_prompts%rowtype; m jsonb; note text; rev int; neg text; prev int;
begin
  select * into r from public.studio_ai_fix_requests where id = p_request for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'missing'); end if;
  if r.status = 'applied' then return jsonb_build_object('ok', true, 'already', true, 'revision', r.applied_revision); end if;
  if r.status <> 'proposed' or r.round <> p_round then return jsonb_build_object('ok', false, 'reason', 'closed', 'status', r.status); end if;
  select proposal, body into m, note from public.studio_ai_fix_messages where request_id = r.id and round = r.round and type = 'proposal' order by created_at desc limit 1;
  if coalesce(m->>'new_prompt','') = '' then return jsonb_build_object('ok', false, 'reason', 'missing'); end if;
  select * into pr from public.studio_prompts where id = r.prompt_id and archived_at is null for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'missing'); end if;
  if public.studio_prompt_text_hash(pr.prompt, pr.negative) <> p_hash then
    return jsonb_build_object('ok', false, 'reason', 'changed', 'hash', public.studio_prompt_text_hash(pr.prompt, pr.negative));
  end if;
  select coalesce(pr.current_version, max(version), 1) into prev from public.studio_prompt_versions where prompt_id = pr.id;
  neg := case when m ? 'new_negative' then nullif(m->>'new_negative','') else pr.negative end;
  update public.studio_prompts set prompt = m->>'new_prompt', negative = neg, status = 'ready', revised_at = clock_timestamp(),
      revised_by = case when r.provider in ('claude','chatgpt','gemini') then r.provider
                        else coalesce(nullif(trim(both '-' from regexp_replace(lower(r.ai_name), '[^a-z0-9]+', '-', 'g')), ''), 'mcp') end,
      revision_note = left(coalesce(nullif(note,''), 'Fixed by ' || r.ai_name), 600)
    where id = pr.id returning revision into rev;
  update public.studio_prompts set revision_request = revision_request || jsonb_build_object('status','done','done_at',now(),'revision',rev)
    where id = pr.id and revision_request->>'fix_request' = r.id::text;
  update public.studio_ai_fix_requests set status='applied', closed_at=now(), applied_revision=rev, previous_version=prev, updated_at=now() where id = r.id;
  insert into public.studio_ai_fix_messages(request_id, project_id, round, author, type, body) values (r.id, r.project_id, r.round, 'owner', 'decision', 'Accepted');
  return jsonb_build_object('ok', true, 'revision', rev);
end $$;

revoke execute on function public.studio_ai_fix_create(uuid,text,text,text,text,text[],text), public.studio_ai_fix_reply(uuid,int,text,text,jsonb),
  public.studio_ai_fix_decide(uuid,text,int,text), public.studio_ai_fix_accept(uuid,int,text), public.studio_prompt_text_hash(text,text) from public, anon, authenticated;
grant execute on function public.studio_ai_fix_create(uuid,text,text,text,text,text[],text), public.studio_ai_fix_reply(uuid,int,text,text,jsonb),
  public.studio_ai_fix_decide(uuid,text,int,text), public.studio_ai_fix_accept(uuid,int,text), public.studio_prompt_text_hash(text,text) to service_role;

do $$ declare t text; begin
  foreach t in array array['studio_ai_fix_requests','studio_ai_fix_messages'] loop
    if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

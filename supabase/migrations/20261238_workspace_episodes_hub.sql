-- Workspace ↔ Creative Hub ↔ Client portal, per episode.
-- 1) Prompts belong to an episode (series projects).
alter table public.studio_prompts add column if not exists episode int check (episode is null or episode between 1 and 500);
create index if not exists studio_prompts_project_episode on public.studio_prompts (project_id, episode);

-- 2) Hub assets: which episodes they appear in, the milestone they belong to, where they came from,
--    and whether the last share to the client was quiet (portal notification only, no email).
alter table public.studio_assets add column if not exists episodes int[] not null default '{}';
alter table public.studio_assets add column if not exists gate_id uuid references public.studio_gates(id) on delete set null;
alter table public.studio_assets add column if not exists source_prompt_id uuid references public.studio_prompts(id) on delete set null;
alter table public.studio_assets add column if not exists share_quiet boolean not null default false;
create index if not exists studio_assets_episodes on public.studio_assets using gin (episodes);
alter table public.studio_asset_versions add column if not exists source_prompt_id uuid references public.studio_prompts(id) on delete set null;

create or replace function public.trg_notify_asset()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if new.portal_visible and new.status = 'in_review' and (tg_op = 'INSERT' or old.status is distinct from 'in_review' or old.current_version_id is distinct from new.current_version_id) then
    -- quiet share: shows in the client's portal notifications, no email
    perform public.studio_notify_client(new.project_id, 'review_ready', new.name || ' is ready for your review', coalesce(new.description, ''), not new.share_quiet, new.gate_id, new.id);
  end if;
  return new;
end $function$;

-- 3) Conversation on each asset (client and studio), separate from the approve / changes decision.
create table if not exists public.studio_asset_comments (
  id uuid primary key default gen_random_uuid(),
  asset_id uuid not null references public.studio_assets(id) on delete cascade,
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  version_id uuid references public.studio_asset_versions(id) on delete set null,
  body text not null check (length(btrim(body)) between 1 and 4000),
  from_client boolean not null default false,
  author_name text,
  contact_id uuid references public.studio_client_contacts(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists studio_asset_comments_asset on public.studio_asset_comments (asset_id, created_at);
alter table public.studio_asset_comments enable row level security;
drop policy if exists owner_full_access on public.studio_asset_comments;
create policy owner_full_access on public.studio_asset_comments for all to authenticated using (public.studio_os_is_owner()) with check (public.studio_os_is_owner());
drop policy if exists member_project_access on public.studio_asset_comments;
create policy member_project_access on public.studio_asset_comments for all to authenticated
  using (public.studio_os_can_access_project(project_id)) with check (public.studio_os_can_access_project(project_id));

-- Portal: read comments on assets the client can see; post through the RPC only.
create or replace view public.portal_asset_comments with (security_barrier = true) as
  select c.id, c.asset_id, c.version_id, c.body, c.from_client, c.author_name, c.created_at
  from public.studio_asset_comments c join public.portal_assets a on a.id = c.asset_id;
grant select on public.portal_asset_comments to authenticated;

create or replace function public.portal_comment_asset(p_asset uuid, p_body text, p_version uuid default null)
returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare v_asset public.studio_assets%rowtype; v_name text; v_code text; v_id uuid;
begin
  select a.* into v_asset from public.studio_assets a where a.id = p_asset and a.portal_visible and a.archived_at is null and a.status <> 'draft'
    and a.project_id in (select public.portal_project_ids());
  if not found then raise exception 'not_found'; end if;
  if coalesce(public.portal_contact_role(), 'viewer') in ('viewer', 'finance') then raise exception 'not_permitted'; end if;
  if length(btrim(coalesce(p_body, ''))) < 1 then raise exception 'comment_required'; end if;
  select name into v_name from public.studio_client_contacts where id = public.portal_contact_id();
  select code into v_code from public.studio_projects where id = v_asset.project_id;
  insert into public.studio_asset_comments (asset_id, project_id, version_id, body, from_client, author_name, contact_id)
  values (p_asset, v_asset.project_id, coalesce(p_version, v_asset.current_version_id), left(btrim(p_body), 4000), true, v_name, public.portal_contact_id())
  returning id into v_id;
  insert into public.studio_notifications (member_id, kind, title, body, url)
  values (public.studio_owner_member(), 'portal_comment', coalesce(v_code || ' — ', '') || coalesce(v_name, 'Client') || ' commented on ' || v_asset.name,
    left(p_body, 240), '/studio-os?project=' || v_asset.project_id || '&tab=assets&focus=asset:' || p_asset);
  return v_id;
end $function$;
revoke execute on function public.portal_comment_asset(uuid, text, uuid) from public, anon;
grant execute on function public.portal_comment_asset(uuid, text, uuid) to authenticated;

-- Studio replies notify the client quietly (portal only).
create or replace function public.trg_notify_asset_comment()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare v_asset public.studio_assets%rowtype;
begin
  if new.from_client then return new; end if;
  select * into v_asset from public.studio_assets where id = new.asset_id;
  if v_asset.portal_visible and v_asset.status <> 'draft' then
    perform public.studio_notify_client(new.project_id, 'asset_comment', 'The studio replied on ' || v_asset.name, left(new.body, 400), false, v_asset.gate_id, v_asset.id);
  end if;
  return new;
end $function$;
drop trigger if exists notify_asset_comment on public.studio_asset_comments;
create trigger notify_asset_comment after insert on public.studio_asset_comments for each row execute function public.trg_notify_asset_comment();
revoke execute on function public.trg_notify_asset_comment() from public, anon, authenticated;

-- 4) Portal view exposes episodes and the milestone (appended columns).
create or replace view public.portal_assets as
 SELECT a.id, a.project_id, a.kind, a.name, a.description, a.details, a.status, a.current_version_id, a.approved_version_id,
    a.downloadable, a.sort, a.updated_at,
    ( SELECT array_agg(sa.shot_id) FROM studio_shot_assets sa WHERE sa.asset_id = a.id) AS shot_ids,
    a.episodes,
    a.gate_id,
    ( SELECT g.name FROM studio_gates g WHERE g.id = a.gate_id AND g.portal_visible AND g.archived_at IS NULL) AS milestone
   FROM studio_assets a
   JOIN portal_projects p ON p.id = a.project_id
  WHERE a.portal_visible AND a.archived_at IS NULL AND a.status <> 'draft';

-- 5) Everything Claude already pushed for the Chaitanya series was for Episode 5.
update public.studio_prompts set episode = 5
where episode is null and project_id in (select id from public.studio_projects where code = 'JOS');

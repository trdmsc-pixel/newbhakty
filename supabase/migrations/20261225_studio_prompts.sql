-- Studio OS Workspace: per-project image/video prompts. Claude pushes them through the Studio OS
-- MCP connector; generation happens via the Higgsfield / PixVerse MCPs and results are saved back.
create table if not exists public.studio_prompts (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  project_id uuid references public.studio_projects on delete cascade,
  title text not null check (char_length(title) between 1 and 160),
  kind text not null default 'image' check (kind in ('image','video')),
  tool text not null default 'any' check (tool in ('higgsfield','pixverse','any')),
  prompt text not null check (char_length(prompt) between 1 and 8000),
  negative text,
  settings jsonb not null default '{}',
  tags text[] not null default '{}',
  status text not null default 'ready' check (status in ('draft','ready','generating','generated','approved')),
  results jsonb not null default '[]',
  position integer not null default 0,
  source text not null default 'studio' check (source in ('studio','claude')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists studio_prompts_project_idx on public.studio_prompts (project_id, position);
alter table public.studio_prompts enable row level security;
drop policy if exists owner_full_access on public.studio_prompts;
create policy owner_full_access on public.studio_prompts for all to authenticated using (public.studio_os_is_owner()) with check (public.studio_os_is_owner());
drop policy if exists member_project_access on public.studio_prompts;
create policy member_project_access on public.studio_prompts for all to authenticated
  using (public.studio_os_member_id() is not null and project_id is not null and public.studio_os_can_access_project(project_id))
  with check (public.studio_os_member_id() is not null and project_id is not null and public.studio_os_can_access_project(project_id));
grant select, insert, update, delete on public.studio_prompts to authenticated;
create or replace function public.studio_prompts_touch() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists studio_prompts_touch on public.studio_prompts;
create trigger studio_prompts_touch before update on public.studio_prompts for each row execute function public.studio_prompts_touch();
revoke execute on function public.studio_prompts_touch() from public, anon, authenticated;

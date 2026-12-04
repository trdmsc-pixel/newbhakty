-- Client scripts per project / episode, broken into beats; prompts link to a beat.
create table if not exists public.studio_scripts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  episode int check (episode is null or episode between 1 and 500),
  version int not null default 1,
  title text,
  file_name text,
  file_path text,                 -- storage://studio-scripts/<path>
  pages int,
  profile text not null default 'generic',
  status text not null default 'ready' check (status in ('pending','ready')),
  beats jsonb not null default '[]',
  cast_list jsonb not null default '[]',
  notes jsonb not null default '[]',
  source text not null default 'upload',
  is_current boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists studio_scripts_project_idx on public.studio_scripts(project_id, episode, is_current);
alter table public.studio_scripts enable row level security;
drop policy if exists owner_full_access on public.studio_scripts;
create policy owner_full_access on public.studio_scripts for all to authenticated using (public.studio_os_is_owner()) with check (public.studio_os_is_owner());
drop policy if exists member_project_access on public.studio_scripts;
create policy member_project_access on public.studio_scripts for all to authenticated
  using (public.studio_os_member_id() is not null and public.studio_os_can_access_project(project_id))
  with check (public.studio_os_member_id() is not null and public.studio_os_can_access_project(project_id));
grant select, insert, update, delete on public.studio_scripts to authenticated;

alter table public.studio_prompts add column if not exists script_beat text;
alter table public.studio_prompts add column if not exists script_version int;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('studio-scripts', 'studio-scripts', false, 52428800, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists studio_scripts_owner on storage.objects;
create policy studio_scripts_owner on storage.objects for all to authenticated
  using (bucket_id = 'studio-scripts' and (public.studio_os_is_owner() or public.studio_os_member_id() is not null))
  with check (bucket_id = 'studio-scripts' and (public.studio_os_is_owner() or public.studio_os_member_id() is not null));

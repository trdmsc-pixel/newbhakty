-- Prompt revisions: every change to a prompt's text is kept as a version. Claude's revisions are marked.
alter table public.studio_prompts
  add column if not exists revision int not null default 0,
  add column if not exists revised_at timestamptz,
  add column if not exists revised_by text,
  add column if not exists revision_note text,
  add column if not exists revision_request jsonb;

create table if not exists public.studio_prompt_versions (
  id uuid primary key default gen_random_uuid(),
  prompt_id uuid not null references public.studio_prompts(id) on delete cascade,
  project_id uuid,
  version int not null,
  title text,
  prompt text not null,
  negative text,
  settings jsonb not null default '{}'::jsonb,
  source text not null default 'studio',   -- original | studio | claude
  note text,
  feedback text,
  created_at timestamptz not null default now(),
  unique (prompt_id, version)
);
create index if not exists studio_prompt_versions_prompt on public.studio_prompt_versions (prompt_id, version desc);
alter table public.studio_prompt_versions enable row level security;
drop policy if exists owner_full_access on public.studio_prompt_versions;
create policy owner_full_access on public.studio_prompt_versions for all to authenticated using (studio_os_is_owner()) with check (studio_os_is_owner());
drop policy if exists member_project_access on public.studio_prompt_versions;
create policy member_project_access on public.studio_prompt_versions for all to authenticated
  using (studio_os_member_id() is not null and project_id is not null and studio_os_can_access_project(project_id))
  with check (studio_os_member_id() is not null and project_id is not null and studio_os_can_access_project(project_id));

-- On a text change: keep the old text as v1 (first time), then the new text as the next version.
-- Whoever sets revised_at in the update names the source (revised_by) and note; any other edit counts as a Studio edit.
create or replace function public.studio_prompt_versioning() returns trigger language plpgsql security definer set search_path = public as $$
declare
  v int;
  src text;
  note text;
begin
  if new.prompt is not distinct from old.prompt and new.negative is not distinct from old.negative then
    return new;
  end if;
  select coalesce(max(version), 0) into v from studio_prompt_versions where prompt_id = new.id;
  if v = 0 then
    insert into studio_prompt_versions (prompt_id, project_id, version, title, prompt, negative, settings, source, note, created_at)
    values (old.id, old.project_id, 1, old.title, old.prompt, old.negative, coalesce(old.settings, '{}'::jsonb), case when old.source = 'claude' then 'claude' else 'original' end, 'Original', old.created_at);
    v := 1;
  end if;
  if new.revised_at is distinct from old.revised_at then
    src := coalesce(new.revised_by, 'studio');
    note := new.revision_note;
  else
    src := 'studio';
    note := 'Edited in Studio OS';
  end if;
  insert into studio_prompt_versions (prompt_id, project_id, version, title, prompt, negative, settings, source, note, feedback)
  values (new.id, new.project_id, v + 1, new.title, new.prompt, new.negative, coalesce(new.settings, '{}'::jsonb), src, note,
          case when src = 'claude' then new.revision_request->>'feedback' end);
  new.revision := v;            -- v1 is the original, so version N = revision N-1
  new.revised_at := now();
  new.revised_by := src;
  new.revision_note := note;
  return new;
end $$;
drop trigger if exists studio_prompt_versioning on public.studio_prompts;
create trigger studio_prompt_versioning before update on public.studio_prompts for each row execute function public.studio_prompt_versioning();

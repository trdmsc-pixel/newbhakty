-- Any Claude revision closes the prompt's open "Fix with Claude" request,
-- whichever connector tool wrote it (revise_prompt or update_prompt).
create or replace function public.studio_prompt_versioning()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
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
  new.revision := v;
  new.revised_at := now();
  new.revised_by := src;
  new.revision_note := note;
  if src = 'claude' and new.revision_request->>'status' = 'open' then
    new.revision_request := new.revision_request
      || jsonb_build_object('status', 'done', 'done_at', now(), 'revision', v);
  end if;
  return new;
end $function$;

revoke execute on function public.studio_prompt_versioning() from public, anon, authenticated;

-- Close requests Claude already answered.
update studio_prompts
set revision_request = revision_request || jsonb_build_object('status', 'done', 'done_at', revised_at, 'revision', revision)
where revision_request->>'status' = 'open'
  and revised_by = 'claude'
  and revised_at > (revision_request->>'at')::timestamptz;

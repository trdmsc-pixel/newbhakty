-- Applied to production via the Supabase connector on 2026-12-20 (studio_prompt_restore_version_pointer).
-- Restoring an earlier version moves studio_prompts.current_version instead of creating a new version;
-- studio_restore_prompt_version(prompt, version) does it, skips versioning via the studio.restoring flag
-- and writes a separate "restored prompt version vN" row to studio_activity_log. The next edit appends max+1,
-- noted "(from vN)", and clears the pointer (latest = current).
alter table public.studio_prompts add column if not exists current_version int;
-- Full function bodies: see the migration recorded in Supabase (studio_prompt_versioning, studio_restore_prompt_version).

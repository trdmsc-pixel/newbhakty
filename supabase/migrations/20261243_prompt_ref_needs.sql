-- Which references a prompt needs attached (pushed by Claude): [{key, name, kind, type, note}]
alter table public.studio_prompts add column if not exists ref_needs jsonb not null default '[]';

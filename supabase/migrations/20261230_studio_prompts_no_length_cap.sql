-- The composer has no prompt length limit; drop the old 8000-char cap (it rejected long prompts on "Add prompt").
alter table public.studio_prompts drop constraint if exists studio_prompts_prompt_check;
alter table public.studio_prompts add constraint studio_prompts_prompt_check check (char_length(btrim(prompt)) >= 1);
alter table public.studio_prompts drop constraint if exists studio_prompts_title_check;
alter table public.studio_prompts add constraint studio_prompts_title_check check (char_length(title) >= 1 and char_length(title) <= 300);

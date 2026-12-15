-- AI remote control: ChatGPT / Claude / Gemini queue UI actions (open a screen, switch a tab, search,
-- press a button) through the Studio OS connector; the owner's open Studio OS runs them live and
-- writes back the result. Only the server (service role) inserts; the owner's app reads and updates.
create table if not exists public.studio_ai_commands (
  id uuid primary key default gen_random_uuid(),
  client text not null check (client in ('claude', 'chatgpt', 'gemini', 'mcp')),
  action text not null,
  args jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'done', 'failed', 'expired')),
  result text,
  created_at timestamptz not null default now(),
  done_at timestamptz
);
create index if not exists studio_ai_commands_recent on public.studio_ai_commands (created_at desc);
alter table public.studio_ai_commands enable row level security;
drop policy if exists owner_read on public.studio_ai_commands;
create policy owner_read on public.studio_ai_commands for select to authenticated using (studio_os_is_owner());
drop policy if exists owner_update on public.studio_ai_commands;
create policy owner_update on public.studio_ai_commands for update to authenticated using (studio_os_is_owner()) with check (studio_os_is_owner());

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'studio_ai_commands') then
    alter publication supabase_realtime add table public.studio_ai_commands;
  end if;
end $$;

-- Live AI presence: one row per connector tool call (ChatGPT, Claude, Gemini…), kept ~7 days.
-- Rows hold only who, which tool and which item (codes) — never tool arguments or results.
create table if not exists public.studio_ai_activity (
  id uuid primary key default gen_random_uuid(),
  client text not null check (client in ('claude', 'chatgpt', 'gemini', 'mcp')),
  tool text not null,
  kind text not null default 'read' check (kind in ('read', 'write')),
  target_type text,
  target_key text,
  summary text not null,
  status text not null default 'running' check (status in ('running', 'done', 'failed')),
  error text,
  ms int,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists studio_ai_activity_recent on public.studio_ai_activity (created_at desc);
alter table public.studio_ai_activity enable row level security;
drop policy if exists owner_read on public.studio_ai_activity;
create policy owner_read on public.studio_ai_activity for select to authenticated using (studio_os_is_owner());

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'studio_ai_activity') then
    alter publication supabase_realtime add table public.studio_ai_activity;
  end if;
end $$;

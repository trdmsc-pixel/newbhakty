-- Workspace Settings tab (Signal Deck) — studio-wide so ChatGPT / Claude can read and change them over MCP.
alter table public.studio_settings add column if not exists workspace_prefs jsonb not null default '{}'::jsonb;

-- Open apps follow changes made over MCP live.
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='studio_settings') then
    alter publication supabase_realtime add table public.studio_settings;
  end if;
end $$;

-- Workspace Settings tab (Signal Deck) — studio-wide so ChatGPT / Claude can read and change them over MCP.
alter table public.studio_settings add column if not exists workspace_prefs jsonb not null default '{}'::jsonb;

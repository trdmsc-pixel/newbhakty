-- What a signed-in MCP exposes (tools/list summary) and the last model-sync report.
alter table public.studio_mcp_connections add column if not exists tools jsonb, add column if not exists sync_report jsonb, add column if not exists tools_synced_at timestamptz;

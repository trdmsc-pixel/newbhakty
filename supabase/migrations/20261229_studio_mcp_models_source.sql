-- Models can also be synced straight from a signed-in MCP's tools/list (source 'mcp').
alter table public.studio_mcp_models drop constraint if exists studio_mcp_models_source_check;
alter table public.studio_mcp_models add constraint studio_mcp_models_source_check check (source in ('seed', 'claude', 'manual', 'mcp'));

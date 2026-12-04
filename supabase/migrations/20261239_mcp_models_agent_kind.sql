-- MCPs like Descript only expose AI-agent models (Agent Underlord's model picker), not image/video generators.
alter table public.studio_mcp_models drop constraint if exists studio_mcp_models_kind_check;
alter table public.studio_mcp_models add constraint studio_mcp_models_kind_check check (kind in ('video','image','agent'));

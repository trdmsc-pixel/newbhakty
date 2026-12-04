-- Live state of a direct MCP generation: { server_id, server, tool, job_ids, status, previews, error, started_at, updated_at, params }
alter table public.studio_prompts add column if not exists generation jsonb;

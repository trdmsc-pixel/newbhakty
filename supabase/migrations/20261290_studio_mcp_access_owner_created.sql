-- Owner-created OAuth clients (manual client ID/secret for AI apps like Gemini web).
alter table public.studio_mcp_access_clients add column if not exists owner_created boolean not null default false;

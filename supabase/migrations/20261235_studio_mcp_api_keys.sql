-- API keys for MCP connectors (sealed with AES-GCM by the server, like OAuth tokens). Used when there's no OAuth sign-in.
alter table public.studio_mcp_connections
  add column if not exists api_key_sealed text,
  add column if not exists api_key_header text,
  add column if not exists api_key_hint text,
  add column if not exists api_key_set_at timestamptz;

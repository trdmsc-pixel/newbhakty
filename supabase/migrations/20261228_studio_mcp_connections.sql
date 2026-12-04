-- OAuth connections Studio OS holds for each MCP server (tokens sealed with AES-GCM by the server).
-- RLS on with no policies: only the service role (API) can read or write.
create table if not exists public.studio_mcp_connections (
  server_id uuid primary key references public.studio_mcp_servers(id) on delete cascade,
  issuer text,
  token_endpoint text,
  authorization_endpoint text,
  registration_endpoint text,
  resource text,
  client_id text,
  client_secret_sealed text,
  redirect_uri text,
  access_token_sealed text,
  refresh_token_sealed text,
  expires_at timestamptz,
  scope text,
  account_label text,
  connected_at timestamptz,
  last_error text,
  updated_at timestamptz not null default now()
);
alter table public.studio_mcp_connections enable row level security;
revoke all on public.studio_mcp_connections from anon, authenticated;

create table if not exists public.studio_mcp_oauth_states (
  state text primary key,
  server_id uuid not null references public.studio_mcp_servers(id) on delete cascade,
  verifier_sealed text not null,
  redirect_uri text not null,
  created_at timestamptz not null default now()
);
alter table public.studio_mcp_oauth_states enable row level security;
revoke all on public.studio_mcp_oauth_states from anon, authenticated;

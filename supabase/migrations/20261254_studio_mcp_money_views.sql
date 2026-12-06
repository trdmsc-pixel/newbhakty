-- Owner-consented MCP Money filters only. No financial records, access tokens,
-- SQL, rendering, or workspace-wide default configuration are stored here.
create table if not exists public.studio_mcp_money_views (
  name_key text primary key check (length(name_key) between 1 and 240),
  name text not null check (length(name) between 1 and 80),
  definition jsonb not null check (coalesce((
    jsonb_typeof(definition) = 'object'
    and definition ->> 'type' in ('records', 'report', 'balances')
    and jsonb_typeof(definition -> 'filters') = 'object'
    and octet_length(definition::text) <= 4096
  ), false)),
  revision integer not null default 1 check (revision > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.studio_mcp_money_views enable row level security;
revoke all on public.studio_mcp_money_views from public, anon, authenticated, service_role;
grant select, insert, update on public.studio_mcp_money_views to service_role;

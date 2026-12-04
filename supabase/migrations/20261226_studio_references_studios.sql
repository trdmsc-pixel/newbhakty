-- Prompt references (links / MCP media ids only — no files stored) + registered generation MCP servers ("Studios").
alter table public.studio_prompts add column if not exists "references" jsonb not null default '[]'::jsonb;

create table if not exists public.studio_mcp_servers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  url text not null check (url ~ '^https://'),
  transport text not null default 'streamable_http' check (transport in ('streamable_http', 'sse')),
  auth text not null default 'oauth' check (auth in ('oauth', 'none', 'api_key')),
  capabilities text[] not null default '{}',
  website text,
  notes text,
  enabled boolean not null default true,
  position int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (url)
);
alter table public.studio_mcp_servers enable row level security;
drop policy if exists owner_full_access on public.studio_mcp_servers;
create policy owner_full_access on public.studio_mcp_servers for all to authenticated
  using (public.studio_os_is_owner()) with check (public.studio_os_is_owner());
drop policy if exists member_read on public.studio_mcp_servers;
create policy member_read on public.studio_mcp_servers for select to authenticated using (public.studio_os_member_id() is not null);

drop trigger if exists studio_mcp_servers_touch on public.studio_mcp_servers;
create trigger studio_mcp_servers_touch before update on public.studio_mcp_servers
  for each row execute function public.studio_prompts_touch();

insert into public.studio_mcp_servers (name, url, transport, auth, capabilities, website, notes, position)
values ('PixVerse', 'https://mcp.pixverse.ai/mcp', 'streamable_http', 'oauth', array['video', 'image'], 'https://app.pixverse.ai',
        'Connected in Claude as a custom connector (OAuth sign-in).', 1)
on conflict (url) do nothing;

insert into public.studio_mcp_servers (name, url, transport, auth, capabilities, website, notes, position)
values ('Higgsfield', 'https://mcp.higgsfield.ai/mcp', 'streamable_http', 'oauth', array['video', 'image', 'audio'], 'https://higgsfield.ai',
        'Connected in Claude as a custom connector (OAuth sign-in).', 0)
on conflict (url) do nothing;

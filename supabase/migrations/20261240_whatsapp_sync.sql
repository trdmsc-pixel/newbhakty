-- WhatsApp (through the WhatSync MCP): chats + messages mirrored into Studio OS, linked to clients/projects.
alter table public.studio_mcp_servers add column if not exists purpose text not null default 'generate';
alter table public.studio_mcp_servers drop constraint if exists studio_mcp_servers_purpose_check;
alter table public.studio_mcp_servers add constraint studio_mcp_servers_purpose_check check (purpose in ('generate','whatsapp'));

create table if not exists public.studio_wa_chats (
  id uuid primary key default gen_random_uuid(),
  server_id uuid references public.studio_mcp_servers(id) on delete cascade,
  conversation_id text not null unique,
  name text,
  phone text,
  is_group boolean not null default false,
  channel text,
  last_message_at timestamptz,
  last_preview text,
  last_direction text,
  message_count int not null default 0,
  unread_count int not null default 0,
  client_id uuid references public.studio_clients(id) on delete set null,
  project_id uuid references public.studio_projects(id) on delete set null,
  contact_id uuid references public.studio_client_contacts(id) on delete set null,
  link_source text check (link_source in ('phone','ai','manual')),
  hidden boolean not null default false,
  synced_through timestamptz,          -- newest message we hold
  backfill_cursor text,                -- paging back through older history
  backfilled boolean not null default false,
  summary jsonb,                       -- AI digest: status of work, requests, decisions, next steps
  summarized_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists studio_wa_chats_last_idx on public.studio_wa_chats (last_message_at desc);
create index if not exists studio_wa_chats_client_idx on public.studio_wa_chats (client_id);
create index if not exists studio_wa_chats_project_idx on public.studio_wa_chats (project_id);

create table if not exists public.studio_wa_messages (
  id text primary key,                 -- WhatSync message_id
  chat_id uuid not null references public.studio_wa_chats(id) on delete cascade,
  sent_at timestamptz not null,
  direction text not null check (direction in ('inbound','outbound')),
  sender text,
  sender_name text,
  type text not null default 'text',
  text text,
  attachment jsonb,
  quoted_text text,
  delivery_status text,
  created_at timestamptz not null default now()
);
create index if not exists studio_wa_messages_chat_idx on public.studio_wa_messages (chat_id, sent_at desc);
create index if not exists studio_wa_messages_fts on public.studio_wa_messages using gin (to_tsvector('simple', coalesce(text,'')));

alter table public.studio_wa_chats enable row level security;
alter table public.studio_wa_messages enable row level security;
drop policy if exists owner_full_access on public.studio_wa_chats;
drop policy if exists owner_full_access on public.studio_wa_messages;
create policy owner_full_access on public.studio_wa_chats for all to authenticated using (public.studio_os_is_owner()) with check (public.studio_os_is_owner());
create policy owner_full_access on public.studio_wa_messages for all to authenticated using (public.studio_os_is_owner()) with check (public.studio_os_is_owner());

do $$ begin
  alter publication supabase_realtime add table public.studio_wa_chats;
exception when others then null; end $$;
alter table public.studio_mcp_servers add column if not exists state jsonb not null default '{}'::jsonb;

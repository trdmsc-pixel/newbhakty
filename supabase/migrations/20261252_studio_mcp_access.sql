-- Separate inbound connector grants. Existing Claude URL capabilities and
-- outbound generation MCP credentials are untouched.
create table public.studio_mcp_access_clients (
  id text primary key,
  name text not null,
  provider text not null check (provider in ('chatgpt','claude','gemini','other')),
  redirect_uri text not null,
  redirect_uris text[] not null default '{}',
  auth_method text not null check (auth_method in ('none','client_secret_basic','client_secret_post')),
  secret_hash text,
  scopes text[] not null default '{}',
  approved_by text,
  grant_id uuid,
  created_at timestamptz not null default now(),
  connected_at timestamptz,
  revoked_at timestamptz
);
create table public.studio_mcp_access_requests (
  id text primary key,
  client_id text not null references public.studio_mcp_access_clients(id) on delete cascade,
  state text not null,
  challenge text not null,
  redirect_uri text,
  resource text not null,
  requested_scopes text[] not null,
  expires_at timestamptz not null,
  decided_at timestamptz,
  grant_id uuid,
  code_hash text unique,
  code_expires_at timestamptz,
  consumed_at timestamptz
);
create table public.studio_mcp_access_tokens (
  access_hash text primary key,
  refresh_hash text not null unique,
  client_id text not null references public.studio_mcp_access_clients(id) on delete cascade,
  grant_id uuid not null,
  resource text not null,
  expires_at timestamptz not null,
  refresh_expires_at timestamptz not null,
  refresh_used_at timestamptz
);
create index studio_mcp_access_request_expiry on public.studio_mcp_access_requests(expires_at);
create index studio_mcp_access_token_expiry on public.studio_mcp_access_tokens(refresh_expires_at);
alter table public.studio_mcp_access_clients enable row level security;
alter table public.studio_mcp_access_requests enable row level security;
alter table public.studio_mcp_access_tokens enable row level security;
revoke all on public.studio_mcp_access_clients, public.studio_mcp_access_requests, public.studio_mcp_access_tokens from public, anon, authenticated;
grant select, insert, update, delete on public.studio_mcp_access_clients, public.studio_mcp_access_requests, public.studio_mcp_access_tokens to service_role;

create function public.studio_mcp_access_decide(
  p_request text, p_code text, p_scopes text[], p_owner text
) returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  r public.studio_mcp_access_requests%rowtype;
  c public.studio_mcp_access_clients%rowtype;
  g uuid;
begin
  select * into r from public.studio_mcp_access_requests
    where id=p_request and decided_at is null and expires_at > now() for update;
  if not found then return false; end if;
  select * into c from public.studio_mcp_access_clients where id=r.client_id and revoked_at is null for update;
  if not found then return false; end if;
  if p_code is not null then
    if cardinality(p_scopes) = 0 or not (p_scopes <@ r.requested_scopes) then return false; end if;
    g := gen_random_uuid();
    update public.studio_mcp_access_clients
      set scopes=p_scopes, approved_by=p_owner, grant_id=g, connected_at=null where id=c.id;
  end if;
  update public.studio_mcp_access_requests set decided_at=now(), grant_id=g,
    code_hash=p_code, code_expires_at=now()+interval '5 minutes' where id=r.id;
  return true;
end $$;

create function public.studio_mcp_access_exchange(
  p_client text, p_resource text, p_code text, p_challenge text, p_refresh text,
  p_access_next text, p_refresh_next text
) returns text[] language plpgsql security invoker set search_path = '' as $$
declare
  c public.studio_mcp_access_clients%rowtype;
  prior public.studio_mcp_access_tokens%rowtype;
  rid text;
  refresh_expiry timestamptz := now()+interval '30 days';
begin
  select * into c from public.studio_mcp_access_clients where id=p_client and revoked_at is null and grant_id is not null and cardinality(scopes)>0 for update;
  if not found then return null; end if;
  if p_code is not null then
    update public.studio_mcp_access_requests set consumed_at=now()
      where code_hash=p_code and client_id=c.id and grant_id=c.grant_id and resource=p_resource
        and challenge=p_challenge and consumed_at is null and code_expires_at>now() returning id into rid;
    if rid is null then return null; end if;
  elsif p_refresh is not null then
    select * into prior from public.studio_mcp_access_tokens
      where refresh_hash=p_refresh and client_id=c.id and grant_id=c.grant_id
      and resource=p_resource and refresh_expires_at>now() for update;
    if not found then return null; end if;
    if prior.refresh_used_at is not null then
      -- Known refresh replay: invalidate the full grant; require fresh consent.
      update public.studio_mcp_access_clients set grant_id=null, scopes='{}', connected_at=null where id=c.id;
      return null;
    end if;
    refresh_expiry := prior.refresh_expires_at;
    update public.studio_mcp_access_tokens set refresh_used_at=now(), expires_at=least(now(),expires_at) where access_hash=prior.access_hash;
  else
    return null;
  end if;
  insert into public.studio_mcp_access_tokens (access_hash,refresh_hash,client_id,grant_id,resource,expires_at,refresh_expires_at)
    values (p_access_next,p_refresh_next,c.id,c.grant_id,p_resource,least(now()+interval '15 minutes',refresh_expiry),refresh_expiry);
  update public.studio_mcp_access_clients set connected_at=coalesce(connected_at,now()) where id=c.id;
  return c.scopes;
end $$;

revoke execute on function public.studio_mcp_access_decide(text,text,text[],text) from public, anon, authenticated;
revoke execute on function public.studio_mcp_access_exchange(text,text,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.studio_mcp_access_decide(text,text,text[],text) to service_role;
grant execute on function public.studio_mcp_access_exchange(text,text,text,text,text,text,text) to service_role;

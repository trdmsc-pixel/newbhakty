-- Serialize MCP draft approval with existing invoice numbering. An owner session,
-- not the service connector's OAuth token, must authorize this operation.
create or replace function public.studio_issue_mcp_invoice(p_id uuid, p_revision timestamptz)
returns public.studio_invoices
language plpgsql security invoker set search_path = ''
as $$
declare
  inv public.studio_invoices;
begin
  if public.studio_os_is_owner() is not true then
    raise exception 'not_permitted';
  end if;
  select i.* into inv from public.studio_invoices i where i.id=p_id for update;
  if not found or inv.updated_at is distinct from p_revision or inv.status<>'draft' or inv.number is not null then
    raise exception 'invoice_revision_changed';
  end if;
  -- Retain the primary project in the existing many-to-many portal view.
  if inv.project_id is not null then
    if not exists(select 1 from public.studio_projects p where p.id=inv.project_id and p.client_id=inv.client_id and p.archived_at is null) then
      raise exception 'invoice_project_client_mismatch';
    end if;
    insert into public.studio_invoice_projects(invoice_id,project_id) values(inv.id,inv.project_id) on conflict do nothing;
  end if;
  return public.studio_issue_invoice(p_id);
end
$$;
revoke all on function public.studio_issue_mcp_invoice(uuid,timestamptz) from public,anon;
grant execute on function public.studio_issue_mcp_invoice(uuid,timestamptz) to authenticated;

-- MCP memos never enter the invoice document or public/client portal payloads.
create table public.studio_mcp_invoice_memos (
  invoice_id uuid primary key references public.studio_invoices(id) on delete cascade,
  notes text check (notes is null or char_length(notes)<=4000),
  updated_at timestamptz not null default now()
);
alter table public.studio_mcp_invoice_memos enable row level security;
revoke all on public.studio_mcp_invoice_memos from public,anon,authenticated;
grant select,insert,update on public.studio_mcp_invoice_memos to service_role;

create or replace function public.studio_mcp_set_invoice_memo(p_id uuid,p_revision timestamptz,p_notes text)
returns public.studio_mcp_invoice_memos
language plpgsql security invoker set search_path = ''
as $$
declare
  inv public.studio_invoices;
  memo public.studio_mcp_invoice_memos;
begin
  select i.* into inv from public.studio_invoices i where i.id=p_id for update;
  if not found or inv.updated_at is distinct from p_revision or inv.status in ('draft','cancelled') or inv.number is null then
    raise exception 'invoice_revision_changed';
  end if;
  insert into public.studio_mcp_invoice_memos(invoice_id,notes,updated_at) values(p_id,p_notes,now())
  on conflict(invoice_id) do update set notes=excluded.notes,updated_at=excluded.updated_at returning * into memo;
  return memo;
end
$$;
revoke all on function public.studio_mcp_set_invoice_memo(uuid,timestamptz,text) from public,anon,authenticated;
grant execute on function public.studio_mcp_set_invoice_memo(uuid,timestamptz,text) to service_role;

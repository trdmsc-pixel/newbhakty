-- An invoice can cover several projects; each linked project shows it (Studio OS + client portal).
create table if not exists public.studio_invoice_projects (
  invoice_id uuid not null references public.studio_invoices(id) on delete cascade,
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (invoice_id, project_id)
);
create index if not exists studio_invoice_projects_project on public.studio_invoice_projects(project_id);
alter table public.studio_invoice_projects enable row level security;
drop policy if exists "owner_full_access" on public.studio_invoice_projects;
create policy "owner_full_access" on public.studio_invoice_projects for all to authenticated using (public.studio_os_is_owner()) with check (public.studio_os_is_owner());
insert into public.studio_invoice_projects (invoice_id, project_id)
select id, project_id from public.studio_invoices where project_id is not null on conflict do nothing;

-- Money mirrors every issued invoice (on its primary project); the portal shows only shared
-- invoices, on every project they're linked to.
create or replace view public.portal_invoices as
  select i.id, i.project_id, i.invoice_no, i.amount, i.currency, i.tds_amount,
    case when i.status <> 'paid' and i.due_at is not null and i.due_at < current_date then 'overdue' else i.status end as status,
    i.sent_at, i.due_at, i.received_at, i.file_url
  from public.studio_payments i join public.portal_projects p on p.id = i.project_id
  where i.status <> 'draft' and i.archived_at is null and public.portal_contact_role() in ('admin', 'finance')
    and not exists (select 1 from public.studio_invoices x where x.payment_id = i.id and not x.shared_with_client)
  union all
  select inv.id, l.project_id, inv.number, inv.total, inv.currency, coalesce((inv.doc->>'tdsAmount')::numeric, 0),
    case when inv.status = 'paid' then 'paid'
         when inv.due_date is not null and inv.due_date < current_date then 'overdue'
         when inv.status = 'partly_paid' then 'partly_paid' else 'sent' end,
    inv.sent_at, inv.due_date, null::timestamptz, '/i/' || inv.public_token
  from public.studio_invoices inv
  join public.studio_invoice_projects l on l.invoice_id = inv.id
  join public.portal_projects p on p.id = l.project_id
  where inv.shared_with_client and inv.status <> 'cancelled' and inv.number is not null
    and l.project_id is distinct from inv.project_id
    and public.portal_contact_role() in ('admin', 'finance');

-- (applied 2026-12-01) Portal reads shared invoices straight from studio_invoices — every linked project,
-- or no project (shown under All invoices) — and skips the Money mirror rows to avoid duplicates.
-- See migration "portal_invoices_from_invoices" in the database for the final view definition.

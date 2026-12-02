-- Append-only client receipts preserve individual reads while the studio's existing
-- aggregate receipt still indicates the first person to open the message.
create table public.portal_message_receipts (
 message_id uuid references public.studio_portal_messages on delete cascade,
 contact_id uuid references public.studio_client_contacts on delete cascade,
 seen_at timestamptz not null default now(), primary key(message_id,contact_id)
);
alter table public.portal_message_receipts enable row level security;
create policy personal_receipt on public.portal_message_receipts for select to authenticated using(contact_id=public.portal_contact_id() or public.studio_os_is_owner());
grant select on public.portal_message_receipts to authenticated;
create function public.portal_read_visible_messages(p_ids uuid[]) returns void language plpgsql security definer set search_path=public as $$
begin
 insert into portal_message_receipts(message_id,contact_id)
 select id,public.portal_contact_id() from studio_portal_messages where id=any(p_ids) and archived_at is null and from_studio and client_id in(select public.portal_client_ids()) on conflict do nothing;
 update studio_portal_messages m set read_by_client_at=now(),delivered_to_client_at=coalesce(delivered_to_client_at,now()) where m.id=any(p_ids) and read_by_client_at is null and exists(select from portal_message_receipts r where r.message_id=m.id and r.contact_id=public.portal_contact_id());
end $$;
create function public.studio_publish_asset_version(p_asset uuid,p_url text,p_label text) returns integer language plpgsql security invoker set search_path=public as $$
declare n integer; v uuid;
begin
 perform 1 from studio_assets where id=p_asset and archived_at is null for update;
 if not found then raise exception 'Asset unavailable'; end if;
 select coalesce(max(version),0)+1 into n from studio_asset_versions where asset_id=p_asset;
 insert into studio_asset_versions(asset_id,version,url,label) values(p_asset,n,p_url,coalesce(nullif(p_label,''),'v'||n)) returning id into v;
 update studio_assets set current_version_id=v where id=p_asset;
 if not found then raise exception 'Could not publish version'; end if;
 return n;
end $$;

create table public.studio_transfer_reports (
 id uuid primary key default gen_random_uuid(), invoice_id uuid not null, client_id uuid not null references public.studio_clients,
 contact_id uuid not null references public.studio_client_contacts, amount numeric(16,2) not null check(amount>0),
 paid_on date not null, reference text not null, confirmed_at timestamptz, created_at timestamptz default now(),
 unique(client_id,invoice_id,reference)
);
alter table public.studio_transfer_reports enable row level security;
create policy transfer_visible on public.studio_transfer_reports for select to authenticated using(public.studio_os_is_owner() or (public.portal_contact_role() in ('finance','admin') and client_id in(select public.portal_client_ids())));
grant select on public.studio_transfer_reports to authenticated;
create function public.portal_report_transfer(p_invoice uuid,p_amount numeric,p_date date,p_reference text) returns void language plpgsql security definer set search_path=public as $$
declare c uuid;
begin
 perform portal_require_role(array['admin','finance']);
 if p_amount<=0 or p_date>current_date+1 or length(trim(p_reference)) not between 1 and 150 then raise exception 'Check the transfer details'; end if;
 if not exists(select from portal_invoices where id=p_invoice and status<>'paid') then raise exception 'Invoice unavailable'; end if;
 select client_id into c from studio_client_contacts where id=portal_contact_id();
 insert into studio_transfer_reports(invoice_id,client_id,contact_id,amount,paid_on,reference) values(p_invoice,c,portal_contact_id(),p_amount,p_date,trim(p_reference));
end $$;
create function public.studio_confirm_transfer(p_report uuid) returns void language plpgsql security definer set search_path=public as $$
declare r studio_transfer_reports; i studio_invoices; p studio_payments; due numeric; total_paid numeric; mirror uuid;
begin
 if not studio_os_is_owner() then raise exception 'Owner required'; end if;
 select * into strict r from studio_transfer_reports where id=p_report for update;
 if r.confirmed_at is not null then return; end if;
 select * into i from studio_invoices where (id=r.invoice_id or payment_id=r.invoice_id) and client_id=r.client_id for update;
 if found then
  if i.status in ('cancelled','draft') then raise exception 'Invoice unavailable'; end if;
  due:=greatest(0,i.total-coalesce((i.doc->>'tdsAmount')::numeric,0));
  total_paid:=coalesce(i.amount_paid,0)+r.amount;
  if total_paid>due then raise exception 'Transfer exceeds the remaining balance. Reconcile manually.'; end if;
  update studio_invoices set status=case when total_paid=due then 'paid' else 'partly_paid' end, amount_paid=total_paid,amount_payable=due-total_paid,doc=coalesce(doc,'{}'::jsonb)||jsonb_build_object('amountPaid',total_paid),updated_at=now() where id=i.id;
  insert into studio_invoice_payments(invoice_id,amount,currency,amount_in_base,paid_on,method,reference) values(i.id,r.amount,i.currency,round(r.amount*coalesce(i.fx_rate,1),2),r.paid_on,'Bank transfer',r.reference);
  mirror:=i.payment_id;
  if mirror is null then select id into mirror from studio_payments where project_id=i.project_id and invoice_no=i.number and archived_at is null; end if;
 else
  select m.* into strict p from studio_payments m join studio_projects j on j.id=m.project_id and j.client_id=r.client_id where m.id=r.invoice_id and m.archived_at is null for update of m;
  due:=p.amount-coalesce(p.tds_amount,0);total_paid:=coalesce(p.received_amount,0)+r.amount;mirror:=p.id;
  if total_paid>due then raise exception 'Transfer exceeds the remaining balance'; end if;
 end if;
 if mirror is not null then
  update studio_payments set received_amount=total_paid,status=case when total_paid=due then 'paid' else 'partly_paid' end,received_at=case when total_paid=due then now() else null end,updated_at=now() where id=mirror and archived_at is null;
  if not found then raise exception 'Linked payment unavailable'; end if;
 end if;
 update studio_transfer_reports set confirmed_at=now() where id=r.id;
end $$;
create view public.portal_personal_messages as
 select m.id,m.project_id,m.body,m.from_studio,m.author_name,m.created_at,
 coalesce(r.seen_at,case when not exists(select from public.portal_message_receipts any_read where any_read.message_id=m.id) then m.read_by_client_at end) as read_by_client_at,
 m.read_by_studio_at,m.delivered_to_studio_at,m.delivered_to_client_at,m.gate_id,m.parent_id,m.kind,m.subject,m.attachments
 from public.portal_messages m left join public.portal_message_receipts r on r.message_id=m.id and r.contact_id=public.portal_contact_id();
revoke all on public.portal_personal_messages from anon,public;
grant select on public.portal_personal_messages to authenticated;
create table public.studio_handoffs (
 id uuid primary key default gen_random_uuid(), project_id uuid not null references public.studio_projects on delete cascade,
 kind text not null check(kind in ('cut','decision','delivery')), title text not null check(length(trim(title)) between 1 and 400),
 approver uuid references public.studio_client_contacts, items jsonb not null check(jsonb_typeof(items)='array' and jsonb_array_length(items)>0),
 created_at timestamptz not null default now(), response text check(response in ('accepted','changes')), response_note text,
 responded_by uuid references public.studio_client_contacts, responded_at timestamptz
);
alter table public.studio_handoffs enable row level security;
create policy read_handoffs on public.studio_handoffs for select to authenticated using(public.studio_os_is_owner() or project_id in(select public.portal_project_ids()));
grant select on public.studio_handoffs to authenticated;
create function public.studio_share_handoff(p_project uuid,p_kind text,p_title text,p_approver uuid,p_items jsonb) returns void language plpgsql security definer set search_path=public as $$
declare item jsonb; file_id uuid; asset_id uuid;
begin
 if not studio_os_is_owner() then raise exception 'Owner required'; end if;
 if p_approver is not null and not exists(select from studio_client_contacts c join studio_projects p on p.client_id=c.client_id where p.id=p_project and c.id=p_approver and c.is_portal_user and c.archived_at is null and c.portal_role in ('admin','approver')) then raise exception 'Choose a project approver'; end if;
 if jsonb_array_length(p_items)>80 or length(p_items::text)>60000 then raise exception 'Pack is too large'; end if;
 for item in select * from jsonb_array_elements(p_items) loop
  file_id:=(item->>'file')::uuid; asset_id:=(item->>'assetVersion')::uuid;
  if file_id is null and asset_id is null then raise exception 'Select a shared version for each item'; end if;
  if file_id is not null and not exists(select from studio_deliverables where id=file_id and project_id=p_project and shared_with_client and archived_at is null and (p_kind<>'delivery' or is_final)) then raise exception 'File is unavailable or not final'; end if;
  if asset_id is not null and not exists(select from studio_asset_versions v join studio_assets a on a.id=v.asset_id where v.id=asset_id and a.project_id=p_project and a.portal_visible and a.status<>'draft' and a.archived_at is null and v.archived_at is null) then raise exception 'Reference is not shared'; end if;
 end loop;
 insert into studio_handoffs(project_id,kind,title,approver,items) values(p_project,p_kind,trim(p_title),p_approver,p_items);
end $$;
create function public.portal_answer_handoff(p_id uuid,p_response text,p_note text) returns void language plpgsql security definer set search_path=public as $$
begin
 perform portal_require_role(array['approver','admin']);
 if p_response not in ('accepted','changes') or (p_response='changes' and length(trim(coalesce(p_note,'')))=0) then raise exception 'Describe the change or missing file'; end if;
 update studio_handoffs set response=p_response,response_note=left(p_note,2500),responded_at=now(),responded_by=portal_contact_id() where id=p_id and project_id in(select portal_project_ids()) and (approver is null or approver=portal_contact_id()) and response is null;
 if not found then raise exception 'Already answered or assigned to another approver'; end if;
end $$;
do $$ declare fn regprocedure;begin foreach fn in array array['public.portal_read_visible_messages(uuid[])'::regprocedure,'public.studio_publish_asset_version(uuid,text,text)'::regprocedure,'public.portal_report_transfer(uuid,numeric,date,text)'::regprocedure,'public.studio_confirm_transfer(uuid)'::regprocedure,'public.studio_share_handoff(uuid,text,text,uuid,jsonb)'::regprocedure,'public.portal_answer_handoff(uuid,text,text)'::regprocedure] loop
 execute format('revoke all on function %s from public,anon',fn);
 execute format('grant execute on function %s to authenticated',fn);
end loop;end $$;

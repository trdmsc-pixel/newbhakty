-- Chat messages still create the same bell notification, but never enter the
-- email queue. Existing proposal, review, version and delivery alerts stay as-is.
create or replace function public.trg_notify_message()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_gate text;
begin
  if new.from_studio then
    select name into v_gate from public.studio_gates where id = new.gate_id;
    insert into public.studio_portal_notifications
      (client_id, project_id, kind, title, body, major, email_status, gate_id, ref_id)
    values (new.client_id, new.project_id, 'message',
            case when v_gate is not null then 'Note from the studio on ' || v_gate else 'New message from the studio' end,
            left(new.body, 400), true, 'none', new.gate_id, new.id);
  end if;
  return new;
end $$;

-- Stop previously queued chat email without changing existing read/bell status.
-- Change proposals have historically used kind 'message' without an object ref.
update public.studio_portal_notifications
   set email_status = 'skipped'
 where kind = 'message' and email_status = 'pending'
   and (ref_id is not null or title not like 'Proposal ready: %');

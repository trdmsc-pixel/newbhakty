-- Project links on correspondence are optional; intact correspondence must not
-- prevent a project delete. Keep unlinking inside the same transaction as delete.
-- No existing rows are changed by this migration.
alter table public.studio_inbox_items
  drop constraint studio_inbox_items_matched_project_id_fkey,
  add constraint studio_inbox_items_matched_project_id_fkey
    foreign key (matched_project_id) references public.studio_projects(id) on delete set null;

alter table public.studio_email_threads
  drop constraint studio_email_threads_project_id_fkey,
  add constraint studio_email_threads_project_id_fkey
    foreign key (project_id) references public.studio_projects(id) on delete set null;

alter table public.studio_portal_messages
  drop constraint studio_portal_messages_project_id_fkey,
  add constraint studio_portal_messages_project_id_fkey
    foreign key (project_id) references public.studio_projects(id) on delete set null;

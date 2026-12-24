-- Tables from the previous website that nothing uses any more. Rows stay; only the server's own key can reach them.
-- To undo for one table: drop policy locked_old_table on public.<table>;
do $$ declare t text; begin
  foreach t in array array['chat_users','chat_sessions','chat_messages','client_users','client_work','client_tasks','client_feedback','site_settings_old'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy locked_old_table on public.%I as restrictive for all to public using (false) with check (false)', t);
  end loop;
end $$;

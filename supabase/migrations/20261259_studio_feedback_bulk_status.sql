-- Change only private inbox workflow state. Never alter receipts, feedback
-- sources, client-visible approvals or tasks.
create or replace function public.studio_feedback_set_statuses(p_feedback_ids text[], p_status text)
returns integer language plpgsql volatile security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  expected integer;
  affected integer;
begin
  if actor is null or not coalesce(public.studio_os_is_owner(),false) then
    raise exception 'Owner sign-in required' using errcode='42501';
  end if;
  if p_status is null or p_status not in ('new','reviewing','in_progress','resolved') then
    raise exception 'Invalid feedback status' using errcode='22023';
  end if;
  if p_feedback_ids is null or cardinality(p_feedback_ids) not between 1 and 250
    or exists(
      select 1 from unnest(p_feedback_ids) as ids(id)
      where ids.id is null or ids.id !~ '^(approval|message|asset_comment|review_comment|change_request|upload):[a-f0-9-]{36}$'
    )
  then raise exception 'Select between 1 and 250 valid feedback items' using errcode='22023';
  end if;

  select count(distinct ids.id)::integer into expected from unnest(p_feedback_ids) as ids(id);
  insert into public.studio_feedback_workflow(feedback_id,state,updated_by)
    select s.feedback_id,p_status,actor
    from public.studio_feedback_source s
    where s.feedback_id=any(p_feedback_ids)
    order by s.feedback_id
  on conflict(feedback_id) do update set state=excluded.state,updated_by=actor,updated_at=now();

  get diagnostics affected = row_count;
  if affected <> expected then
    -- The exception rolls all writes from this statement back; the caller
    -- never sees a partially updated selection.
    raise exception 'One or more selected feedback items are no longer available' using errcode='P0002';
  end if;
  return affected;
end $$;
revoke all on function public.studio_feedback_set_statuses(text[],text) from public,anon,authenticated;
grant execute on function public.studio_feedback_set_statuses(text[],text) to authenticated;

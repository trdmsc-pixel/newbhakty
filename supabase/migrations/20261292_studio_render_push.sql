-- Phone notifications that arrive: every waiting alert is sent, and running renders show as one notification
-- while Studio OS is closed. Only adds things.
alter table public.studio_push_subscriptions add column if not exists render_updates boolean not null default true;
alter table public.studio_push_subscriptions add column if not exists render_muted_at timestamptz;
alter table public.studio_push_subscriptions add column if not exists render_key text;      -- the running notification this device already has
alter table public.studio_push_subscriptions add column if not exists open_at timestamptz;  -- last sign of Studio OS being open there; null once left
alter table public.studio_push_subscriptions add column if not exists used_at timestamptz;

create table if not exists public.studio_render_push (
  id int primary key default 1 check (id = 1),
  state jsonb not null default '{"runs":[],"done":[]}'::jsonb,
  version bigint not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.studio_render_push enable row level security; -- no policies: the server only
revoke all on public.studio_render_push from anon, authenticated;
insert into public.studio_render_push (id) values (1) on conflict (id) do nothing;

create index if not exists studio_notifications_unsent_idx on public.studio_notifications (created_at) where not sent_push;

-- Each minute, but the server is only called when something renders, just ended, or waits to be sent (8 am to 10 pm in India).
select cron.schedule('studio-os-push', '* * * * *', $job$
  select public.studio_os_call_cron('/api/cron/push')
  where exists (select 1 from public.studio_prompts
      where generation->>'status' in ('submitting','queued','processing','finalizing') and archived_at is null
        and jsonb_typeof(generation->'job_ids') = 'array' and jsonb_array_length(generation->'job_ids') > 0
        and updated_at > now() - interval '6 hours')
    or exists (select 1 from public.studio_render_push where jsonb_array_length(state->'runs') > 0)
    or (extract(hour from now() at time zone 'Asia/Kolkata') between 8 and 21
        and exists (select 1 from public.studio_notifications
          where not sent_push and kind <> 'test_push' and read_at is null and created_at > now() - interval '24 hours'));
$job$);

-- Promises due within 3 hours were only looked for once a day; now every 15 minutes.
select cron.schedule('studio-os-promises', '*/15 * * * *', $job$
  insert into public.studio_notifications (member_id, kind, title, body, url)
  select public.studio_owner_member(), 'promise_due_3h', 'Promise due in <= 3h', x.body, '/studio-os?route=today'
  from (select case when coalesce(p.is_confidential, false) or coalesce(c.is_confidential, false) then 'Promise due soon on Confidential project'
                    else t.key || ' (' || coalesce(nullif(t.promised_to_name, ''), 'Client') || '): ' || t.title end as body
        from public.studio_tasks t
        left join public.studio_projects p on p.id = t.project_id
        left join public.studio_clients c on c.id = p.client_id
        where t.type = 'promise' and t.status <> 'done' and t.archived_at is null
          and t.due_date between now() - interval '30 minutes' and now() + interval '3 hours') x
  where not exists (select 1 from public.studio_notifications n
    where n.kind = 'promise_due_3h' and n.body = x.body and n.created_at > now() - interval '18 hours');
$job$);

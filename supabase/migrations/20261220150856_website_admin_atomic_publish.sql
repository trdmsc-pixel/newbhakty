-- Atomic Website Admin publication. A rollback is another compare-and-swap diff.
-- Server performs the exact homepage-field allowlist check before calling this RPC.
begin;

create or replace function public.website_apply_setting_diff(p_changes jsonb)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
set lock_timeout = '3s'
as $function$
declare
  stale jsonb;
begin
  if p_changes is null or jsonb_typeof(p_changes) <> 'array' then
    raise exception 'Invalid website setting diff' using errcode = '22023';
  end if;

  if jsonb_array_length(p_changes) not between 1 and 400
    or octet_length(p_changes::text) > 550000
    or exists (
      select 1 from jsonb_array_elements(p_changes) as e(item)
      where jsonb_typeof(item) <> 'object'
        or not (item ? 'key' and item ? 'before' and item ? 'value')
        or jsonb_typeof(item -> 'key') <> 'string'
        or (item ->> 'key') !~ '^(hp_[a-z0-9_]{1,120}|contact_email|footer_logo_url|navbar_logo_url|whatsapp_number)$'
        or jsonb_typeof(item -> 'before') not in ('string','null')
        or jsonb_typeof(item -> 'value') not in ('string','null')
        or octet_length(item ->> 'before') > 65536
        or octet_length(item ->> 'value') > 65536
        or (item ->> 'before') is not distinct from (item ->> 'value')
    )
    or exists (
      select 1 from jsonb_array_elements(p_changes) as e(item)
      group by item ->> 'key' having count(*) > 1
    )
  then
    raise exception 'Invalid website setting diff' using errcode = '22023';
  end if;

  -- Ordinary readers do not block. Every competing writer, including a legacy editor
  -- and an insert for a previously absent key, is serialized with this read and commit.
  lock table public.site_settings in share row exclusive mode;

  select jsonb_agg(item ->> 'key' order by item ->> 'key') into stale
    from jsonb_array_elements(p_changes) as e(item)
    left join public.site_settings as live on live.key = item ->> 'key'
    where live.value is distinct from (item ->> 'before');

  if stale is not null then
    return jsonb_build_object('status', 'conflict', 'conflicts', stale);
  end if;

  insert into public.site_settings (key, value, updated_at)
    select item ->> 'key', item ->> 'value', now()
    from jsonb_array_elements(p_changes) as e(item)
    where jsonb_typeof(item -> 'value') = 'string'
    on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at;

  -- Null is used to restore an originally absent setting, with the same stale-write guard.
  delete from public.site_settings as live
    using jsonb_array_elements(p_changes) as e(item)
    where live.key = item ->> 'key' and jsonb_typeof(item -> 'value') = 'null';

  return jsonb_build_object('status', 'applied');
end;
$function$;

revoke all on function public.website_apply_setting_diff(jsonb) from public, anon, authenticated;
grant execute on function public.website_apply_setting_diff(jsonb) to service_role;
notify pgrst, 'reload schema';

commit;

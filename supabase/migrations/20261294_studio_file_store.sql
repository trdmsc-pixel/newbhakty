-- Files now live on the studio's own server. These functions only read sizes and lists; server use only.
create or replace function public.studio_os_storage_usage() returns jsonb
language sql stable security definer set search_path to '' as $$
  select jsonb_build_object(
    'db_bytes', pg_catalog.pg_database_size(pg_catalog.current_database()),
    'file_bytes', (select coalesce(sum((o.metadata->>'size')::bigint), 0) from storage.objects o),
    'file_count', (select count(*) from storage.objects),
    'tables', (select jsonb_agg(jsonb_build_object('name', c.relname, 'key', (
        select a.attname from pg_catalog.pg_index i join pg_catalog.pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
        where i.indrelid = c.oid and i.indisprimary)) order by c.relname)
      from pg_catalog.pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relispartition));
$$;
create or replace function public.studio_os_old_files() returns jsonb
language sql stable security definer set search_path to '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('bucket', o.bucket_id, 'path', o.name, 'size', (o.metadata->>'size')::bigint, 'etag', trim(both '"' from coalesce(o.metadata->>'eTag', ''))) order by (o.metadata->>'size')::bigint), '[]'::jsonb)
  from storage.objects o where o.metadata ? 'size';
$$;
revoke all on function public.studio_os_storage_usage(), public.studio_os_old_files() from public, anon, authenticated;
grant execute on function public.studio_os_storage_usage(), public.studio_os_old_files() to service_role;

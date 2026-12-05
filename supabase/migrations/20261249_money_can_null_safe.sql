-- Permission checks must never be NULL: `if not NULL` lets the caller through.
-- studio_os_is_owner() returned NULL for a signed-in user whose token has no email.
create or replace function public.studio_os_is_owner()
returns boolean language sql stable security definer set search_path to 'public' as $function$
  select exists (
    select 1 from public.studio_members
    where user_id = auth.uid()
      and role = 'owner'
      and is_active = true
      and archived_at is null
  )
  or coalesce((auth.jwt() ->> 'email') in (
    'shyam@thechantingstudio.in',
    'studio@thechantingstudio.in',
    'accounts@thechantingstudio.in'
  ), false);
$function$;

create or replace function public.studio_money_can()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.studio_os_is_owner(), false) or coalesce(auth.role(), '') = 'service_role';
$$;

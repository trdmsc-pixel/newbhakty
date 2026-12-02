create table public.website_admin_seo_records (
  id uuid primary key,
  area text not null check (area in ('Keywords','AI Search','Competitors','Backlinks','Performance')),
  subject text not null,
  detail text not null default '',
  created_at timestamptz not null default now()
);
alter table public.website_admin_seo_records enable row level security;
revoke all on public.website_admin_seo_records from public, anon, authenticated;
grant select, insert, delete on public.website_admin_seo_records to service_role;

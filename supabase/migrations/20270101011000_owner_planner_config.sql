-- Configuration for a single private Studio OS owner, stored only in the server database.
-- No real owner UUID or Life Hub project URL belongs in this public source migration.
-- Seed an enabled row only after independent owner and origin verification in both apps.
create table if not exists public.studio_owner_planner_config (
  id boolean primary key default true check (id),
  owner_user_id uuid not null references auth.users(id) on delete restrict,
  life_hub_url text not null check (life_hub_url ~ '^https://[a-z0-9-]+\.supabase\.co/functions/v1/hub/studio-plan$'),
  enabled boolean not null default false
);
alter table public.studio_owner_planner_config enable row level security;
revoke all on public.studio_owner_planner_config from public, anon, authenticated;
grant select, insert, update on public.studio_owner_planner_config to service_role;
-- Deliberately no anon/auth policies. The server must validate the actual user JWT,
-- configured owner subject and active membership before any personal data access.

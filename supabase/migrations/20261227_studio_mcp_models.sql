-- Per-MCP model catalog: which models each Studio (MCP server) offers, their reference limits,
-- durations, resolutions and credit price per second. Seeded for Higgsfield from its MCP
-- (models_explore + estimate_video_cost, Dec 2026); other MCPs are synced by Claude (sync_mcp_models).
create table if not exists public.studio_mcp_models (
  id uuid primary key default gen_random_uuid(),
  server_id uuid not null references public.studio_mcp_servers(id) on delete cascade,
  model_id text not null,
  label text not null,
  kind text not null default 'video' check (kind in ('video', 'image')),
  limits jsonb not null default '{"image":0,"video":0,"audio":0}'::jsonb,
  roles text[] not null default '{}',
  frames boolean not null default false,
  duration_min int,
  duration_max int,
  duration_options int[],
  resolutions text[] not null default '{}',
  aspect_ratios text[] not null default '{}',
  credits_per_second jsonb not null default '{}'::jsonb,
  credit_unit text not null default 'credits',
  notes text,
  enabled boolean not null default true,
  position int not null default 0,
  source text not null default 'seed' check (source in ('seed', 'claude', 'manual')),
  synced_at timestamptz not null default now(),
  unique (server_id, model_id)
);
alter table public.studio_mcp_models enable row level security;
drop policy if exists owner_full_access on public.studio_mcp_models;
create policy owner_full_access on public.studio_mcp_models for all to authenticated
  using (public.studio_os_is_owner()) with check (public.studio_os_is_owner());
drop policy if exists member_read on public.studio_mcp_models;
create policy member_read on public.studio_mcp_models for select to authenticated using (public.studio_os_member_id() is not null);

with hf as (select id from public.studio_mcp_servers where url = 'https://mcp.higgsfield.ai/mcp')
insert into public.studio_mcp_models (server_id, model_id, label, kind, limits, roles, frames, duration_min, duration_max, duration_options, resolutions, aspect_ratios, credits_per_second, notes, position)
select hf.id, m.model_id, m.label, 'video', m.limits::jsonb, m.roles, m.frames, m.dmin, m.dmax, m.dopts, m.res, m.ar, m.cps::jsonb, m.notes, m.pos from hf, (values
  ('seedance_2_5', 'Seedance 2.5', '{"image":30,"video":10,"audio":10}', array['image_references','start_image','end_image','video_references','audio_references'], true, 4, 30, null::int[], array['480p','720p','1080p','4k'], array['auto','21:9','16:9','4:3','1:1','3:4','9:16'], '{"480p":3,"720p":7,"1080p":16,"4k":28}', 'Default. Omni-reference: images, videos and audio; multi-shot continuity.', 1),
  ('seedance_2_5_flash', 'Seedance 2.5 Flash', '{"image":10,"video":5,"audio":5}', array['image_references','start_image','end_image','video_references','audio_references'], true, 4, 30, null, array['480p','720p'], array['auto','21:9','16:9','4:3','1:1','3:4','9:16'], '{"480p":2,"720p":5}', 'Faster, cheaper Seedance 2.5.', 2),
  ('seedance_2_0', 'Seedance 2.0', '{"image":9,"video":3,"audio":3}', array['image_references','start_image','end_image','video_references','audio_references'], true, 4, 15, null, array['480p','720p','1080p','4k'], array['auto','16:9','9:16','4:3','3:4','1:1','21:9'], '{"720p":4.5,"1080p":12}', 'Native 4K. Ref video/audio 2–15 s each.', 3),
  ('seedance_2_0_mini', 'Seedance 2.0 Mini', '{"image":9,"video":3,"audio":3}', array['image_references','start_image','end_image','video_references','audio_references'], true, 4, 15, null, array['480p','720p'], array['auto','16:9','9:16','4:3','3:4','1:1','21:9'], '{"720p":1}', 'Budget Seedance 2.0.', 4),
  ('cinematic_studio_video_4_0', 'Cinema Studio 4.0', '{"image":30,"video":10,"audio":10}', array['image_references','start_image','end_image','video_references','audio_references'], true, 4, 30, null, array['480p','720p','1080p'], array['auto','21:9','16:9','4:3','1:1','3:4','9:16'], '{"720p":7}', null, 5),
  ('kling4_0', 'Kling 4.0', '{"image":10,"video":5,"audio":0}', array['image_references','start_image','end_image','video_references'], true, 3, 30, null, array['720p','1080p','4k'], array['21:9','16:9','9:16','1:1','auto'], '{"720p":2.5,"1080p":3.75}', 'Start/end frames count in the 10-image limit.', 6),
  ('kling_4_0_flash', 'Kling 4.0 Flash', '{"image":10,"video":5,"audio":0}', array['image_references','start_image','video_references'], true, 3, 20, null, array['720p'], array['21:9','16:9','9:16','1:1','auto'], '{"720p":1.5}', null, 7),
  ('kling3_0', 'Kling 3.0', '{"image":0,"video":0,"audio":0}', array['start_image','end_image'], true, 3, 15, null, array[]::text[], array['16:9','9:16','1:1'], '{"default":2}', 'First/last frame only.', 8),
  ('magi_2', 'MAGI-2', '{"image":10,"video":5,"audio":5}', array['image_references','start_image','end_image','video_references','audio_references'], true, 4, 30, null, array['1080p'], array['21:9','16:9','4:3','1:1','3:4','9:16'], '{"1080p":2.5}', 'Lower cost, native audio, slower renders. Start frame cannot combine with references.', 9),
  ('minimax_h3', 'MiniMax H3', '{"image":9,"video":3,"audio":3}', array['image_references','start_image','end_image','video_references','audio_references'], true, 4, 15, null, array['2K'], array['auto','21:9','16:9','4:3','1:1','3:4','9:16'], '{"2K":2}', null, 10),
  ('grok_video_v15', 'Grok Video 1.5', '{"image":7,"video":0,"audio":1}', array['image_references','start_image','audio_references'], true, 2, 15, null, array['480p','720p','1080p'], array[]::text[], '{"720p":4.5}', null, 11),
  ('wan2_6', 'Wan 2.6', '{"image":1,"video":3,"audio":1}', array['image_references','video_references','audio_references'], false, null, null, array[5,10,15], array[]::text[], array['16:9','9:16','1:1'], '{}', null, 12)
) as m(model_id, label, limits, roles, frames, dmin, dmax, dopts, res, ar, cps, notes, pos)
on conflict (server_id, model_id) do nothing;

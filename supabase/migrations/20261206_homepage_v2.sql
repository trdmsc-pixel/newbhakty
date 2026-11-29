-- Homepage v2 — additive columns only (safe for the current live site).
--
-- portfolio_works: the fields the new Selected Work section and the admin's
--   Selected Work tab need. New works default to unpublished; only
--   published = true AND confidential = false ever render on the homepage.
-- testimonials: an approval flag — nothing shows until a real, permission-
--   cleared quote is marked approved.
-- bookings: phone, timeline, how-heard and ad attribution for each lead.

alter table public.portfolio_works
  add column if not exists slug text not null default '',
  add column if not exists client text not null default '',
  add column if not exists year text not null default '',
  add column if not exists work_category text not null default '',
  add column if not exists summary text not null default '',
  add column if not exists role text not null default '',
  add column if not exists preview_url text not null default '',
  add column if not exists published boolean not null default false,
  add column if not exists confidential boolean not null default false,
  add column if not exists featured boolean not null default false,
  add column if not exists aspect text not null default '';

alter table public.testimonials
  add column if not exists approved boolean not null default false;

alter table public.bookings
  add column if not exists phone text,
  add column if not exists timeline text,
  add column if not exists heard_from text,
  add column if not exists reference_url text,
  add column if not exists source text,
  add column if not exists event_id text,
  add column if not exists attribution jsonb;

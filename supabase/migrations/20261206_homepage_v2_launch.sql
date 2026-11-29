-- Homepage v2 — LAUNCH data (applied 2026-11-29 at the production launch).
-- Originally: apply only when homepage-v2 is merged to main
-- (the old homepage shows every portfolio_works row, so seeding earlier would
-- put unfinished entries on the live site).
--
-- 1. Clearer titles for the five published studio-spec / own-label pieces.
-- 2. The real project list, all UNPUBLISHED until Shyam adds poster + video in
--    the admin (Selected Work tab) and switches Published on.
--    Work in progress, on hold or under NDA is marked confidential = true and
--    can never render, even if published by mistake.
-- 3. Header menu → WORK · SERVICES · PROCESS · ABOUT.

begin;

update portfolio_works set title = 'Deep Cherry — Lipstick Film'           where id = 'c3b07d83-4f3f-4a7e-831c-e57ca7543f6d';
update portfolio_works set title = 'bhakty.life — Streetwear Cold Open'    where id = 'f5a3f653-f856-47a9-a7a0-2f2f6a658691';
update portfolio_works set title = 'bhakty.life — Devotion Tee Explainer'  where id = '299380c5-84b6-47e1-ac92-0edd6dd58fed';
update portfolio_works set title = 'Morning Routine — UGC Ad'              where id = '84796743-371f-446e-b9d8-879ad5094ca4';
update portfolio_works set title = 'Chunky Sneaker — UGC Try-On'           where id = 'ce7f07d7-50c5-4be2-8de1-b7838a687147';

insert into portfolio_works
  (title, client, category, work_category, year, summary, published, confidential, featured, page, display_order, video_url, high_res_video_url, image_url, creator, duration, type, aspect, description)
values
  ('Metal Ticketing', 'CompoSecure', 'Brand & Tech', 'brand', '2026',
   'A commemorative metal-ticket film for CompoSecure — product macro, light on brushed metal, built for an international marketing team.',
   false, false, true, 'ai', 101, '', '', '', 'CompoSecure', '', 'video', '16:9', ''),
  ('Tokenized Metal Cards — “Nothing on it. Everything in it.”', 'CompoSecure', 'Brand & Tech', 'brand', '2026',
   'A launch film for tokenized metal cards: a blank, beautiful object that carries everything.',
   false, false, true, 'ai', 102, '', '', '', 'CompoSecure', '', 'video', '16:9', ''),
  ('Checkpoint for Agentic AI (Arculus)', 'CompoSecure', 'Brand & Tech', 'brand', '2026',
   'Hybrid explainer combining real CTO footage with AI-generated worlds.',
   false, true, false, 'ai', 103, '', '', '', 'CompoSecure', '', 'video', '16:9', ''),
  ('Metal Magic — Pitch Film', 'CompoSecure / Toppan', 'Brand & Tech', 'brand', '2026',
   'Pitch film. Confidential: needs clearance and must not show third-party IP.',
   false, true, false, 'ai', 104, '', '', '', 'CompoSecure', '', 'video', '16:9', ''),
  ('The Mystical Journey of Chaitanya — Book Trailer', 'STR Media · New York', 'Trailers', 'trailers', '2026',
   'A cinematic book trailer for author Joshua M. Greene — and the start of a 16-episode series.',
   false, false, true, 'ai', 105, '', '', '', 'STR Media', '', 'video', '2.39:1', ''),
  ('Chaitanya — 16-Episode Series', 'Yogesvara dasa · STR Media', 'Documentary / Series', 'documentary', '2026',
   'In production.', false, true, false, 'ai', 106, '', '', '', 'STR Media', '', 'video', '16:9', ''),
  ('Radha and the Great Rescue — Investor Trailer', 'Uplifting Cinema', 'Trailers', 'trailers', '2026',
   'An investor and donor trailer in natural spoken Hindi, approved scene by scene.',
   false, false, false, 'ai', 107, '', '', '', 'Uplifting Cinema', '', 'video', '2.39:1', ''),
  ('ORIGINS — Śrīla Prabhupāda Documentary', 'ISKCON New York', 'Documentary', 'documentary', '2026',
   'An observational documentary: no score, history told with restraint.',
   false, false, false, 'ai', 108, '', '', '', 'ISKCON New York', '', 'video', '16:9', ''),
  ('Matchless Gifts Gala', 'ISKCON New York', 'Documentary / Event', 'documentary', '2026',
   'Concept films for a New York gala evening.',
   false, false, false, 'ai', 109, '', '', '', 'ISKCON New York', '', 'video', '16:9', ''),
  ('Hanuman Se Ram', 'Ashok Krishna Das', 'Music Videos', 'music', '2026',
   'In production.', false, true, false, 'ai', 110, '', '', '', 'Ashok Krishna Das', '', 'video', '16:9', ''),
  ('Gau Mata Ke Aansoo', 'Ashok Krishna Das', 'Music Videos', 'music', '2026',
   'In production.', false, true, false, 'ai', 111, '', '', '', 'Ashok Krishna Das', '', 'video', '16:9', ''),
  ('DHRUVA — The Eternal Star', 'Studio original', 'Epics', 'epics', '2026',
   'Our own epic feature, made end to end in-house.',
   false, false, true, 'ai', 112, '', '', '', 'Studio original', '', 'video', '2.39:1', ''),
  ('The Divine Canopy — Govardhan Lila', 'Studio original', 'Epics', 'epics', '2026',
   '', false, false, false, 'ai', 113, '', '', '', 'Studio original', '', 'video', '2.39:1', ''),
  ('The Midnight Crossing — Janmāṣṭamī', 'Studio original', 'Epics', 'epics', '2026',
   'A Janmāṣṭamī short: the river, the storm, the midnight crossing.',
   false, false, false, 'ai', 114, '', '', '', 'Studio original', '', 'video', '2.39:1', ''),
  ('Kurukshetra — The Gita', 'Studio original', 'Epics', 'epics', '2026',
   '', false, false, false, 'ai', 115, '', '', '', 'Studio original', '', 'video', '2.39:1', ''),
  ('Gopashtami', 'Studio original', 'Epics', 'epics', '2026',
   '', false, false, false, 'ai', 116, '', '', '', 'Studio original', '', 'video', '9:16', '');

-- Header menu (Navigation tab) for the new homepage.
delete from navigation_menu;
insert into navigation_menu (label, target_url, display_order, is_visible) values
  ('Work', '#work', 1, true),
  ('Services', '#services', 2, true),
  ('Process', '#process', 3, true),
  ('About', '#about', 4, true);

-- Brand logos: hide software vendors (not clients) and correct labels to match the images.
update brand_logos set is_visible = false where name in ('OpenAI', 'NVIDIA', 'Meta', 'Adobe', 'Apple');
update brand_logos set name = 'Kimirica' where url like '%4wbj56eha_images.png';
update brand_logos set name = 'Janasya' where url like '%xbks2x1tp_logo_animation_teal%';
update brand_logos set name = 'Versace' where url like '%09iflqy2j_asset_2versace.png';
update brand_logos set name = 'Casio' where url like '%r718mszp9_casio_logo.svg.jpg';
update brand_logos set name = 'Klio' where url like '%4cxry5bks_asset_2klio.jpg';
update brand_logos set name = 'Uppercase' where url like '%c97txun1n_asset_1uppercase.jpg';
update brand_logos set name = 'mCaffeine' where url like '%in3ilubf9_mcaffeine_logo_1.jpg';
update brand_logos set name = 'Densson' where url like '%8nrcrfj3l_asset_1densson.png';

commit;

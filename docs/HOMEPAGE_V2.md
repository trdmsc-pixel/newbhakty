# Homepage v2 — handover

Branch: `homepage-v2`. Nothing here is on the live site until it is merged to `main`.

## What changed

| Area | Where |
|---|---|
| New homepage, ad landings (`/brand-films`, `/epic-cinema`, `?lane=brand|epic`) and `/thank-you` | `src/home/` |
| Every editable value (key, default, admin field) | `src/home/schema.ts` — the single source of truth |
| Admin → **Homepage** tab (new, generated from the schema) | `src/admin/tabs/HomepageTab.tsx` |
| Admin → **Brand & Contact** (was "Hero & Copy"; now only logos, email, WhatsApp, socials) | `src/admin/tabs/SettingsTab.tsx` |
| Admin → **Selected Work**: Published / Confidential / Featured, client, year, work category, brief, ROLE, hover preview, aspect | `src/admin/tabs/PortfolioTab.tsx` |
| Admin → **Testimonials**: Approved switch, role, video quote (also fixes quotes not saving to the `text` column) | `src/admin/tabs/TestimonialsTab.tsx` |
| Lead route `/api/lead` | `server/website/lead.ts` |
| Ad-landing HTML with their own titles (for link previews) | `vite.config.ts` + `vercel.json` |
| New share image 1200×630 | `public/og.jpg` |
| Removed: old homepage components and `lenis` | `src/components/*` |

Studio OS and the client portal are untouched. The only shared-server change is one
`export` keyword on the existing `handleWebsiteLead` in `server/phase3/routes.ts`
so the new route can reuse it (no behaviour change).

## Admin layout

Everything is in the admin's left sidebar — one item per area, one panel on screen at a time:

| Sidebar | What's inside (sections strip at the top) |
|---|---|
| Design | Sections (order + on/off) · Colours & type · Shape & motion · Background & buttons · Header & logo (incl. uploaded logo files) · Hero · Services ticker · Mobile bar · Full reel |
| Text | Every headline, line and list |
| Videos & images | Hero loops (16:9 and vertical phone), posters, section videos — each with a media-library picker |
| Selected Work | Gallery settings (layout, filters, extra sections) above the project list |
| Brands | Client names, brand loop style, names-or-logos switch, above the logo list |
| Testimonials | Heading above the quotes (only Approved quotes show) |
| Lead form | Fields · Heading & promise · Questions & options · Labels & buttons · After sending · Contact panel · Auto-reply |
| FAQ | Questions and answers |
| Menu & footer | Contact details · Closing & logo · Columns · Legal & copyright, plus the header menu |
| Ads & SEO | Ad landings, page titles, consent and tag IDs |

Fine-tuning lives under **More options** in each panel. The launch checklist is one line at the top; the sidebar shows how many items each area still needs. The old *Brand & Contact* and *Inquiry Form* tabs were merged in and removed.

Fonts: **Google Sans** (SIL Open Font License, self-hosted in `public/fonts` with `OFL.txt`, Latin subset, 65 KB) is the menu, button, small-caps and body font; the headline font is Space Grotesk. Both are changeable in Design → Colours & type. Neue Haas Grotesk Display can still be used via an Adobe Fonts project ID — its desktop licence forbids self-hosting.

## How visibility works (honesty rules, enforced in code)

- **Projects** render only when `published = true` **and** `confidential = false`.
  Confidential always wins. All 16 real projects are seeded unpublished; work in
  progress, on hold or under NDA (Arculus, Metal Magic, Chaitanya series, both
  Ashok Krishna Das videos) is seeded confidential.
- **Testimonials** render only when marked **Approved**. The three existing
  placeholder quotes are unapproved, so they never show.
- **Numbers band** renders only when every value is filled.
- **Client names** are text only. Legacy brands sit behind `SHOW_LEGACY_BRANDS`
  (Homepage → Proof strip). No logos are used until rights are confirmed.
- No reply-time or turnaround promise appears anywhere until you set
  `REPLY_PROMISE` / `TURNAROUND_NOTE` (Homepage → Lead form).

## Lead flow

`/api/lead` → `bookings` (with UTMs, fbclid/gclid, landing page, referrer, first
touch, headline variant, lane) → Studio OS lead + "Reply within 24h" task →
email to you + web push → auto-reply to the lead → Meta Conversions API `Lead`
(same `event_id` as the browser Pixel, so Meta de-duplicates). If the server
route is down, the form falls back to the old direct `bookings` insert so no
lead is lost. Honeypot + per-IP and per-email rate limits.

Browser events: `PageView` (after consent), `ViewContent` (reel play / project
open), `InitiateCheckout` (form step 1 done), `Lead` (submit), `Contact`
(WhatsApp / email clicks). GA4, Google Ads and Clarity load only when their IDs
are set in the admin, and only after consent.

## Vercel environment variables

Already used by the site (check they exist for **Production and Preview**):
`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `INGEST_HMAC_SECRET`,
`RESEND_API_KEY`, `RESEND_FROM`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`,
`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.

New (optional):
- `META_CAPI_TOKEN` — Conversions API token (Events Manager → Settings).
- `META_TEST_EVENT_CODE` — only while testing in Meta Test Events; remove after.
- `STUDIO_BRIEF_TO` — where new-lead emails go (defaults to the contact email).

## Launch checklist

1. Fill the placeholders below (admin → Homepage shows them as a list).
2. Upload media and publish the projects you want (admin → Selected Work).
3. Merge `homepage-v2` → `main`.
4. Apply `supabase/migrations/20261206_homepage_v2_launch.sql` (project titles,
   the 16 real projects — all unpublished — and the WORK / SERVICES / PROCESS /
   ABOUT menu). The column migration `20261206_homepage_v2.sql` is already applied.
5. Send one test lead with `?utm_source=test`, then check: Inquiries tab, Studio
   OS lead, your email, the auto-reply, and Meta Test Events (Pixel + CAPI
   `Lead`, de-duplicated).

## Placeholders (TODO_SHYAM)

| Placeholder | Where in admin | What's needed |
|---|---|---|
| Hero loop MP4 | Homepage → Hero | 12–15 s showreel cut (spec below). WebM stand-in is live meanwhile. |
| Hero poster | Homepage → Videos & images | A frame from the hero loop, 1920×1080. |
| Phone hero loop + poster | Homepage → Videos & images | Vertical 1080×1920 loop (12–15 s, under 4 MB) and a frame from it. Phones show these; other screens show the 16:9 loop. |
| Proof locations | Homepage → Proof strip | Confirm cities (default `NEW YORK · DELHI`; Delaware was not confirmed). |
| Triptych videos | Homepage → Three-panel row | Left: CompoSecure clip. Right: Kurukshetra / Gita clip. Stand-ins live. |
| Brand-lane / Epic-lane videos | Homepage → Two-lane split | Metal-card macro; epic footage. The epic half shows a dark card until set. |
| Stats | Homepage → Numbers band | Four real numbers, or leave the band hidden. |
| Founder photo + bio | Homepage → About | Portrait ≥1200 px tall; 2–3 sentence bio. |
| Founded year | Homepage → About | Defaults to 2025 (from your brief) — confirm. |
| REPLY_PROMISE / TURNAROUND_NOTE | Homepage → Lead form | Your wording, or leave empty. |
| Budget bands | Homepage → Lead form | Confirm the INR/USD bands (copied from Stitch). |
| FAQ answers | Homepage → FAQ | Drafts — review (TODO_SHYAM_REVIEW). |
| About paragraph | Homepage → About | Draft — review. |
| Full reel | Homepage → Full reel | 60–75 s with sound. Until set, the hero loop plays in the lightbox. |
| GA4 / Google Ads / Clarity IDs | Homepage → Tracking | Optional. |
| Meta CAPI token | Vercel env | Optional, recommended for ads. |
| Instagram | Brand & Contact | Live link is `instagram.com/thechantingstudio`; brief mentioned `@notshaam`. |
| Client / brand permissions | — | Confirm names you may show; logos stay off until cleared. |

## Media plan until the showreel exists

All media goes through the admin uploader (GitHub `media` branch). The uploader
takes files up to **50 MB**; GitHub is storage, not a video CDN, so keep files lean.

**Hero loop (stand-in for the reel):** cut 12–15 s of your strongest frames.
Studio originals need no permission — **DHRUVA** and **The Midnight Crossing** —
then, once cleared, 2–3 s of **CompoSecure** metal macro and the **Chaitanya
book trailer**. Hard cuts on the beat, one speed ramp, no text.

**Selected Work, in this order once cleared and uploaded:**
1. Metal Ticketing — CompoSecure (brand lane anchor)
2. Tokenized Metal Cards — CompoSecure
3. The Mystical Journey of Chaitanya — book trailer
4. DHRUVA — The Eternal Star (epic lane anchor; no permission needed)
5. The Midnight Crossing (no permission needed)
6. Radha and the Great Rescue — confirm the investor trailer may be public
7. ORIGINS and Matchless Gifts — ISKCON New York permission

Five studio-spec / own-label pieces (lipstick film, two bhakty.life films, two
UGC ads) are already published so the section isn't empty. BMW and the
Mamaearth-branded fragrance spot stay hidden (they imply client relationships).

**Export settings** (ffmpeg; `-movflags +faststart` lets video start before it fully downloads):

```bash
# Hero loop — MP4, no audio, ~3–4 MB
ffmpeg -i in.mov -t 15 -an -vf "scale=1920:-2,fps=24" -c:v libx264 -profile:v high -crf 27 -preset slow -pix_fmt yuv420p -movflags +faststart hero.mp4
```

```bash
# Hero loop — WebM, no audio, ~2–3 MB
ffmpeg -i in.mov -t 15 -an -vf "scale=1920:-2,fps=24" -c:v libvpx-vp9 -crf 38 -b:v 0 -row-mt 1 hero.webm
```

```bash
# Poster (first frame) — WebP ~150 KB
ffmpeg -i hero.mp4 -frames:v 1 -vf "scale=1920:-2" -q:v 80 hero-poster.webp
```

```bash
# Project hover preview — 6–8 s, 960 px, no audio, ~1 MB
ffmpeg -i film.mov -ss 3 -t 7 -an -vf "scale=960:-2,fps=24" -c:v libx264 -crf 28 -preset slow -pix_fmt yuv420p -movflags +faststart preview.mp4
```

```bash
# Project full film — 1080p with sound, under 50 MB (raise -crf if it's larger)
ffmpeg -i film.mov -vf "scale=1920:-2" -c:v libx264 -crf 23 -preset slow -pix_fmt yuv420p -c:a aac -b:a 128k -movflags +faststart film.mp4
```

Keep the subject in the centre of the hero loop: the frame is 2.2 : 1 on desktop
and 4 : 5 on phones, cropped from the middle.

## Showreel (60–75 s) — structure

The title cards are HTML over the video (Homepage → Full reel → cue list), so the
words can change without re-rendering. Switch "Title cards" to *burned in* if you
put them into the edit instead.

| Time | Picture | Title card |
|---|---|---|
| 0:00–0:06 | Black → the cream dot opens into the arc mark | THE CHANTING STUDIO |
| 0:06–0:22 | Epic cold open: Kurukshetra wide, Dhruva under stars, the Midnight Crossing river | BEFORE THERE WERE CAMERAS — / THERE WERE STORIES. |
| 0:22–0:32 | Fastest cut: one beat per shot across all lanes, speed ramps | WE FILM THE IMPOSSIBLE. |
| 0:32–0:44 | Brand lane: metal-card macro, light on brushed metal, product spots | FOR BRANDS THAT MOVE MARKETS. |
| 0:44–0:58 | Story lane: Chaitanya trailer, Radha, ORIGINS, music-video performance | FOR STORIES THAT MOVE PEOPLE. |
| 0:58–1:04 | Montage of locations and faces | DELHI → NEW YORK → WORLDWIDE |
| 1:04–1:10 | Slow push on one hero frame, then black | FILM-SCALE CRAFT. AI-SPEED DELIVERY. → logo + thechantingstudio.in |

Look: 2.39 : 1, ALEXA-65 / anamorphic feel, Kodak Vision3 colour, oval bokeh,
horizontal flares, restraint, rhythmic cuts with speed ramps. Score: a single
building cue with one hard drop at 0:22.

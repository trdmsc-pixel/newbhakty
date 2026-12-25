/**
 * The public website on a normal Node host: the right hero on the first visit, plain-text pages for AI tools,
 * and a real "not found".
 */
import { ownDatabase } from "../database.js";
import express, { type Express, type Request, type Response } from "express";
import fs from "fs";
import path from "path";
import { getEnv, getSupabaseUrl } from "../studioOsRoutes.js";

/** Pages with their own file: "/brand-films" is brand-films.html, "/" is index.html. */
const PAGES = ["/", "/brand-films", "/ai-commercials", "/product-videos", "/trailers", "/epic-cinema", "/for-agencies", "/about", "/contact", "/thank-you"];
/** Screens drawn by the app itself. */
const APP = /^\/(?:admin|portal|studio-os|i)(?:\/|$)|^\/(?:client|mobile-app|cinematic-websites|terms|privacy|refunds)$/;
const clean = (p: string) => p.replace(/(.)\/+$/, "$1");

/* What the public website shows (anyone can already read it), kept for a minute. */
export interface SiteData { settings: Record<string, string>; [table: string]: any }
let settings: SiteData | null = null;
const LISTS: Record<string, string> = {
  navigation_menu: "is_visible=not.is.false",
  portfolio_works: "published=is.true&confidential=not.is.true",
  portfolio_tabs: "",
  brand_logos: "is_visible=not.is.false",
  testimonials: "approved=is.true",
};
let readAt = 0;
let reading: Promise<void> | null = null;
async function readSettings() {
  const url = getSupabaseUrl(), key = getEnv("VITE_SUPABASE_ANON_KEY") || getEnv("SUPABASE_ANON_KEY");
  if (!url || !key) return;
  const get = async (query: string) => {
    const r = await fetch(`${url}/rest/v1/${query}`, { headers: { apikey: key, Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error(`${query.split("?")[0]} ${r.status}`);
    return (await r.json()) as any[];
  };
  const [rows, ...lists] = await Promise.all([get("site_settings?select=key,value"), ...Object.entries(LISTS).map(([t, only]) => get(`${t}?select=*&order=display_order.asc${only ? `&${only}` : ""}`))]);
  if (!rows.length) return;
  settings = { settings: Object.fromEntries(rows.map((x) => [x.key, x.value as string])), ...Object.fromEntries(Object.keys(LISTS).map((t, i) => [t, lists[i]])) };
}
async function currentSettings() {
  const old = Date.now() - readAt;
  if (old > 20_000 && !reading) {
    reading = readSettings().catch((e) => console.warn(`[site] ${e?.message}`)).finally(() => { readAt = Date.now(); reading = null; });
  }
  // Content older than a minute is worth a short wait; the page also works without it.
  if ((!settings || old > 60_000) && reading) await Promise.race([reading, new Promise((r) => setTimeout(r, 1200))]);
  return settings;
}

const inScript = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028|\u2029/g, " ");

/** Tells the pages when the studio's own database answers instead of Supabase. */
const withDatabase = (html: string) => (ownDatabase() ? html.replace("<head>", "<head><script>window.__studioDb=1</script>") : html);

/** The icon chosen in Admin → Header & logo, or none for the studio's own mark. */
export function chosenIcon(site: SiteData | null): string {
  const u = String(site?.settings?.hp_favicon || "").trim();
  return /^(?:https:\/\/|\/(?!\/))[^\s"'<>\\]+$/.test(u) ? u : "";
}
/** Puts the chosen icon in the page itself, where browsers and Google look for it. */
export function withIcon(html: string, site: SiteData | null): string {
  const icon = chosenIcon(site).replace(/&/g, "&amp;");
  if (!icon) return html;
  return html.replace(/<!-- icons -->[\s\S]*?<!-- \/icons -->/, () => `<link rel="icon" href="${icon}" />\n    <link rel="apple-touch-icon" href="${icon}" />`);
}

export function withSettings(html: string, site: SiteData | null): string {
  if (!site) return html;
  const s = site.settings;
  // The page starts from today's website: nothing old shows first, nothing arrives late.
  const seed = `<script>window.__site=${inScript(site)};try{localStorage.setItem("bhakty_site_settings",JSON.stringify(window.__site.settings))}catch(e){}</script>`;
  let out = withIcon(html, site).replace("<!-- site-settings -->", () => seed);
  const phone = String(s.whatsapp_number || "").replace(/[^\d+]/g, "");
  if (/^\+\d{8,15}$/.test(phone)) out = out.replace(/("@type": "(?:Organization|LocalBusiness)",)/g, (m) => `${m}\n          "telephone": "${phone}",`);
  return out;
}

export function registerPublicPages(app: Express, dist: string) {
  const files = new Map<string, string>();
  const file = (name: string) => {
    if (!files.has(name)) files.set(name, fs.readFileSync(path.join(dist, name), "utf8"));
    return files.get(name)!;
  };
  const name = (p: string) => (p === "/" ? "index" : p.slice(1));
  const fresh = (res: Response) => res.setHeader("Cache-Control", "public, max-age=0, must-revalidate");

  app.get(PAGES, async (req: Request, res: Response) => {
    const page = clean(req.path);
    fresh(res);
    res.setHeader("Vary", "Accept");
    res.setHeader("Link", '</llms.txt>; rel="describedby"; type="text/plain", </sitemap.xml>; rel="sitemap"; type="application/xml"');
    if (page !== "/thank-you" && /text\/markdown/i.test(String(req.headers.accept || ""))) return res.type("text/markdown").send(file(`${name(page)}.md`));
    res.type("html").send(withDatabase(withSettings(file(`${name(page)}.html`), await currentSettings())));
  });

  // Asked for by name, by older browsers and some services.
  app.get("/favicon.ico", async (_req, res, next) => {
    const icon = chosenIcon(await currentSettings());
    if (!icon) return next();
    res.setHeader("Cache-Control", "public, max-age=300");
    res.redirect(302, icon);
  });

  // The built server sits beside the site: never hand it out.
  app.use(["/server.cjs", "/server.cjs.map"], (_req, res) => { res.status(404).end(); });
  app.use(express.static(dist, {
    index: false,
    redirect: false,
    setHeaders: (res, f) => {
      const dir = path.relative(dist, f).split(path.sep)[0];
      // Built files have a new name each time; fonts and hero files change rarely; the rest is checked each time.
      if (dir === "assets") res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      else if (dir === "fonts") res.setHeader("Cache-Control", "public, max-age=2592000");
      else if (dir === "media") res.setHeader("Cache-Control", "public, max-age=86400");
      else fresh(res);
    },
  }));
  app.get("*", (req, res) => {
    fresh(res);
    if (APP.test(clean(req.path))) return res.type("html").send(withDatabase(withIcon(file("index.html"), settings)));
    res.status(404).type("html").send(file("404.html"));
  });
}

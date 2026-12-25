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

/* The website's public settings (anyone can already read them), kept for a minute. */
let settings: Record<string, string> | null = null;
let readAt = 0;
let reading: Promise<void> | null = null;
async function readSettings() {
  const url = getSupabaseUrl(), key = getEnv("VITE_SUPABASE_ANON_KEY") || getEnv("SUPABASE_ANON_KEY");
  if (!url || !key) return;
  const r = await fetch(`${url}/rest/v1/site_settings?select=key,value`, { headers: { apikey: key, Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error(`site settings ${r.status}`);
  const rows = (await r.json()) as { key: string; value: unknown }[];
  if (rows.length) settings = Object.fromEntries(rows.map((x) => [x.key, x.value as string]));
}
async function currentSettings() {
  if (Date.now() - readAt > 60_000 && !reading) {
    reading = readSettings().catch((e) => console.warn(`[site] ${e?.message}`)).finally(() => { readAt = Date.now(); reading = null; });
  }
  // Only the very first visitor after a restart waits, and never long: the page also works without this.
  if (!settings && reading) await Promise.race([reading, new Promise((r) => setTimeout(r, 1200))]);
  return settings;
}

const inScript = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028|\u2029/g, " ");

/** Tells the pages when the studio's own database answers instead of Supabase. */
const withDatabase = (html: string) => (ownDatabase() ? html.replace("<head>", "<head><script>window.__studioDb=1</script>") : html);

export function withSettings(html: string, s: Record<string, string> | null): string {
  if (!s) return html;
  // First visit only: start from the saved website, not the built-in one, so the old hero is never downloaded.
  // Later visits: only the top video or image is brought up to date, as it starts loading before the app does.
  const top = `/^hp_(hero_(media|video|poster)|v_(brand|epic)_(video|poster))/`;
  const seed = `<script>try{(function(k,s){var o=JSON.parse(localStorage.getItem(k)||"null");if(!o)o=s;else for(var i in s)if(${top}.test(i))o[i]=s[i];localStorage.setItem(k,JSON.stringify(o))})("bhakty_site_settings",${inScript(s)})}catch(e){}</script>`;
  let out = html.replace("<!-- site-settings -->", () => seed);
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
    if (APP.test(clean(req.path))) return res.type("html").send(withDatabase(file("index.html")));
    res.status(404).type("html").send(file("404.html"));
  });
}

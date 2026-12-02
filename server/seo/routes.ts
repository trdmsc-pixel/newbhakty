import type { Express, Request, Response } from "express";
import { extractBearerToken, getServiceSupabase, verifyOwnerJwt } from "../studioOsRoutes.js";

const ORIGIN = "https://www.thechantingstudio.in";
const EDITABLE_KEYS = new Set([
  "hp_seo_title", "hp_seo_description",
  "hp_v_brand_title", "hp_v_brand_desc",
  "hp_v_epic_title", "hp_v_epic_desc",
  "seo_primary_home", "seo_primary_brand", "seo_primary_epic",
  "seo_keywords_map", "seo_ai_questions", "seo_search_console_property",
  "seo_bing_property", "seo_notes",
]);
const MAX_LENGTH: Record<string, number> = {
  seo_keywords_map: 12000, seo_ai_questions: 8000, seo_notes: 6000,
};
const DEFAULTS: Record<string, string> = {
  hp_seo_title: "The Chanting Studio — AI-Native Cinematic Studio, Delhi",
  hp_seo_description: "Brand films, AI commercials, trailers, music videos and India's epics — cinema-grade craft at AI speed, from an AI-native film studio in Delhi working worldwide.",
  hp_v_brand_title: "Brand Films & AI Commercials — The Chanting Studio",
  hp_v_brand_desc: "Brand films, AI commercials and product explainers with cinema-grade craft and AI-speed delivery. Delhi → Worldwide.",
  hp_v_epic_title: "Epic & Devotional Cinema — The Chanting Studio",
  hp_v_epic_desc: "Photoreal Indian epics — trailers, series, shorts and music videos — made by an AI-native cinematic studio in Delhi.",
  seo_primary_home: "AI filmmaking studio",
  seo_primary_brand: "AI commercial production",
  seo_primary_epic: "epic and devotional cinema",
  seo_keywords_map: JSON.stringify([
    { keyword: "AI filmmaking studio", page: "/", intent: "commercial", priority: "high" },
    { keyword: "AI commercial production", page: "/brand-films", intent: "commercial", priority: "high" },
    { keyword: "epic and devotional cinema", page: "/epic-cinema", intent: "commercial", priority: "medium" },
  ]),
  seo_ai_questions: "Who makes cinematic AI commercials for brands?\nWhere can I hire an AI filmmaking studio?\nWhich studio makes AI-powered book trailers?",
  seo_search_console_property: "", seo_bing_property: "", seo_notes: "",
};

type Work = {
  title: string; description: string; image_url: string; video_url: string;
  high_res_video_url: string; type: string; published: boolean; confidential: boolean;
};
function publicUrl(url: unknown): string | null {
  if (typeof url !== "string" || !url.trim()) return null;
  try {
    const resolved = new URL(url.trim(), ORIGIN);
    if (resolved.protocol !== "https:" && resolved.protocol !== "http:") return null;
    if (resolved.username || resolved.password) return null;
    return resolved.href;
  } catch { return null; }
}
function quality(settings: Record<string,string>, works: Work[]) {
  const pages = [
    { path: "/", title: settings.hp_seo_title, description: settings.hp_seo_description, keyword: settings.seo_primary_home },
    { path: "/brand-films", title: settings.hp_v_brand_title, description: settings.hp_v_brand_desc, keyword: settings.seo_primary_brand },
    { path: "/epic-cinema", title: settings.hp_v_epic_title, description: settings.hp_v_epic_desc, keyword: settings.seo_primary_epic },
  ].map((page) => {
    const issues: string[] = [];
    if (!page.title?.trim()) issues.push("Missing title");
    else if (page.title.length > 60) issues.push("Title over 60 characters");
    if (!page.description?.trim()) issues.push("Missing meta description");
    else if (page.description.length > 155) issues.push("Description over 155 characters");
    if (!page.keyword?.trim()) issues.push("No target search phrase");
    return { ...page, canonical: ORIGIN + (page.path === "/" ? "/" : page.path), issues };
  });
  const videos = works.filter((w) => w.published && !w.confidential && w.type !== "image").map((w) => {
    const issues: string[] = [];
    if (!w.description?.trim() || w.description.length < 40) issues.push("Add a meaningful 40+ character description");
    if (!publicUrl(w.image_url)) issues.push("Missing public thumbnail");
    if (!publicUrl(w.high_res_video_url || w.video_url)) issues.push("Missing playable video URL");
    return { title: w.title, description: w.description, thumbnail: w.image_url, issues };
  });
  const issues = pages.reduce((sum, p) => sum + p.issues.length, 0) + videos.reduce((sum, v) => sum + v.issues.length, 0);
  return { pages, videos, issues, score: Math.max(0, Math.round(100 - issues * 7)), eligibleVideos: videos.filter((v) => !v.issues.some((i) => i.includes("thumbnail") || i.includes("video URL"))).length };
}
async function owner(req: Request, res: Response): Promise<boolean> {
  const result = await verifyOwnerJwt(extractBearerToken(req));
  if (result.ok) return true;
  res.status(403).json({ error: "Studio owner authentication required" });
  return false;
}

export function registerSeoRoutes(app: Express) {
  app.get("/api/studio-os/seo", async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    if (!(await owner(req, res))) return;
    const sb = getServiceSupabase();
    if (!sb) return res.status(503).json({ error: "SEO data service is not configured" });
    const [settingsResult, worksResult] = await Promise.all([
      sb.from("site_settings").select("key,value").in("key", [...EDITABLE_KEYS]),
      sb.from("portfolio_works").select("title,description,image_url,video_url,high_res_video_url,type,published,confidential").eq("published", true).eq("confidential", false).limit(250),
    ]);
    if (settingsResult.error) return res.status(500).json({ error: "Could not load site settings" });
    if (worksResult.error) return res.status(500).json({ error: "Could not load public portfolio" });
    const settings = { ...DEFAULTS };
    for (const row of settingsResult.data || []) if (EDITABLE_KEYS.has(row.key)) settings[row.key] = String(row.value ?? "");
    const works = (worksResult.data || []) as Work[];
    return res.json({ settings, ...quality(settings, works), note: "Database edits appear on the website when consumed by the frontend. Search-engine HTML metadata is build-time and requires a separately deployed build." });
  });

  app.put("/api/studio-os/seo", async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    if (!(await owner(req, res))) return;
    const sb = getServiceSupabase();
    if (!sb) return res.status(503).json({ error: "SEO data service is not configured" });
    const incoming = req.body?.settings;
    if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) return res.status(400).json({ error: "Expected settings object" });
    const entries = Object.entries(incoming);
    if (!entries.length || entries.length > 20) return res.status(400).json({ error: "Invalid number of settings" });
    for (const [key, value] of entries) {
      if (!EDITABLE_KEYS.has(key) || typeof value !== "string" || value.length > (MAX_LENGTH[key] ?? 500)) {
        return res.status(400).json({ error: "Invalid SEO field: " + key });
      }
    }
    if (typeof incoming.seo_keywords_map === "string") {
      try {
        const map = JSON.parse(incoming.seo_keywords_map);
        if (!Array.isArray(map) || map.length > 100 || map.some((row: any) =>
          typeof row !== "object" || typeof row.keyword !== "string" || row.keyword.length > 120 ||
          typeof row.page !== "string" || !["/", "/brand-films", "/epic-cinema"].includes(row.page) ||
          !["informational", "commercial", "transactional", "local"].includes(row.intent) ||
          !["high", "medium", "low"].includes(row.priority)
        )) throw new Error("Invalid keyword map");
      } catch { return res.status(400).json({ error: "Keyword map is not valid" }); }
    }
    const { error } = await sb.from("site_settings").upsert(entries.map(([key, value]) => ({ key, value })), { onConflict: "key" });
    if (error) return res.status(500).json({ error: "Could not save SEO settings" });
    return res.json({ ok: true, saved: entries.length });
  });

  // Only publicly published and non-confidential films. A video sitemap must
  // never leak client portal URLs, draft work, or protected production assets.
  app.get("/api/video-sitemap", async (_req, res) => {
    res.setHeader("Content-Type", "application/xml; charset=utf-8");
    res.setHeader("Cache-Control", "public, s-maxage=3600, stale-while-revalidate=3600");
    const sb = getServiceSupabase();
    if (!sb) return res.status(503).send("Unavailable");
    const { data, error } = await sb.from("portfolio_works")
      .select("title,description,image_url,video_url,high_res_video_url,type,published,confidential")
      .eq("published", true).eq("confidential", false).limit(250);
    if (error) return res.status(503).send("Unavailable");
    const esc = (value: string) => value.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
    const entries = ((data || []) as Work[]).filter((w) => w.type !== "image").map((w) => {
      const thumb = publicUrl(w.image_url);
      const movie = publicUrl(w.high_res_video_url || w.video_url);
      if (!thumb || !movie || !w.title) return "";
      return [
        "<url><loc>" + ORIGIN + "/</loc><video:video>",
        "<video:thumbnail_loc>" + esc(thumb) + "</video:thumbnail_loc>",
        "<video:title>" + esc(w.title.slice(0,100)) + "</video:title>",
        "<video:description>" + esc((w.description || w.title).slice(0,2048)) + "</video:description>",
        "<video:content_loc>" + esc(movie) + "</video:content_loc>",
        "</video:video></url>",
      ].join("");
    }).filter(Boolean);
    return res.send('<?xml version="1.0" encoding="UTF-8"?>' +
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">' + entries.join("") + "</urlset>");
  });
}

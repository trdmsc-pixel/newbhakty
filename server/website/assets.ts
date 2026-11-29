/**
 * POST /api/media-asset — records an uploaded file in the Media Assets library.
 * The admin's password login has no database session, so the browser cannot
 * insert into media_assets itself; the server does it with the service role.
 * Only files in the site's own storage (/api/media/…) are accepted; duplicates
 * (same URL) are not added twice.
 */
import type { Express, Request, Response } from "express";
import { extractBearerToken, getEnv, getServiceSupabase, verifyOwnerJwt } from "../studioOsRoutes.js";

const GH = "https://api.github.com/repos/trdmsc-pixel/newbhakty";
const BRANCH = "media";

/** Admin check: a Studio OS owner session, or the admin password (header). */
async function isAdmin(req: Request): Promise<boolean> {
  const jwt = extractBearerToken(req);
  if (jwt && (await verifyOwnerJwt(jwt)).ok) return true;
  const key = String(req.headers["x-admin-key"] || "");
  const pass = getEnv("ADMIN_PASSWORD") || getEnv("VITE_ADMIN_PASSWORD") || "admin_bhakty_studio";
  return !!key && key === pass;
}

const gh = (path: string, init: RequestInit = {}) => {
  const token = getEnv("GITHUB_TOKEN") || getEnv("VITE_GITHUB_TOKEN");
  if (!token) throw new Error("GITHUB_TOKEN is not configured.");
  return fetch(`${GH}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "Content-Type": "application/json", "User-Agent": "tcs-site-media", ...(init.headers || {}) },
  });
};

/** Where a media URL is still used on the site. */
async function usageOf(url: string): Promise<string[]> {
  const sb = getServiceSupabase();
  if (!sb) return [];
  const file = url.split("/").pop() || url;
  const like = `%${file}%`;
  const [settings, works, logos, quotes] = await Promise.all([
    sb.from("site_settings").select("key").ilike("value", like),
    sb.from("portfolio_works").select("title").or(`video_url.ilike.${like},high_res_video_url.ilike.${like},image_url.ilike.${like},preview_url.ilike.${like}`),
    sb.from("brand_logos").select("name").ilike("url", like),
    sb.from("testimonials").select("client_name").ilike("video_url", like),
  ]);
  return [
    ...(settings.data || []).map((r: any) => `Setting: ${r.key}`),
    ...(works.data || []).map((r: any) => `Project: ${r.title}`),
    ...(logos.data || []).map((r: any) => `Brand logo: ${r.name}`),
    ...(quotes.data || []).map((r: any) => `Testimonial: ${r.client_name}`),
  ];
}

const OWN = /^\/api\/media\/[A-Za-z0-9][A-Za-z0-9._-]{0,250}$/;

export function registerAssetRoutes(app: Express) {
  // Delete an asset: removes the file from the GitHub media branch and the library row.
  // If the file is still used on the site, answers 409 with where — unless ?force=1.
  app.delete("/api/media-asset/:id", async (req: Request, res: Response) => {
    if (!(await isAdmin(req))) return res.status(401).json({ error: "Admin sign-in required." });
    const sb = getServiceSupabase();
    if (!sb) return res.status(503).json({ error: "Storage not configured." });
    const { data: rows } = await sb.from("media_assets").select("*").eq("id", String(req.params.id)).limit(1);
    const asset = rows?.[0];
    if (!asset) return res.status(404).json({ error: "Asset not found." });
    const url = String(asset.url || "");
    if (req.query.force !== "1") {
      const used = await usageOf(url);
      if (used.length) return res.status(409).json({ error: "This file is still used on the site.", usedIn: used });
    }
    let removedFromStorage = false;
    if (OWN.test(url)) {
      const file = url.replace("/api/media/", "");
      try {
        const meta = await gh(`/contents/${encodeURIComponent(file)}?ref=${BRANCH}`);
        if (meta.ok) {
          const { sha } = await meta.json();
          const del = await gh(`/contents/${encodeURIComponent(file)}`, { method: "DELETE", body: JSON.stringify({ message: `media: delete ${file}`, sha, branch: BRANCH }) });
          if (!del.ok) return res.status(502).json({ error: `GitHub delete failed (${del.status}).` });
          removedFromStorage = true;
        } else if (meta.status !== 404) {
          return res.status(502).json({ error: `GitHub lookup failed (${meta.status}).` });
        }
      } catch (e: any) {
        return res.status(502).json({ error: e?.message || "GitHub delete failed." });
      }
      // Other library rows pointing at the same file go too.
      await sb.from("media_assets").delete().eq("url", url);
    } else {
      await sb.from("media_assets").delete().eq("id", asset.id);
    }
    res.json({ ok: true, removedFromStorage });
  });

  // Free the space of deleted files: rewrite the media branch as one commit holding only the current files.
  app.post("/api/media-storage/compact", async (req: Request, res: Response) => {
    if (!(await isAdmin(req))) return res.status(401).json({ error: "Admin sign-in required." });
    try {
      const ref = await gh(`/git/ref/heads/${BRANCH}`);
      if (!ref.ok) return res.status(502).json({ error: `Could not read the media branch (${ref.status}).` });
      const head = (await ref.json()).object.sha;
      const commit = await (await gh(`/git/commits/${head}`)).json();
      const created = await gh(`/git/commits`, { method: "POST", body: JSON.stringify({ message: "media: compact storage (current files only)", tree: commit.tree.sha, parents: [] }) });
      if (!created.ok) return res.status(502).json({ error: `Could not create the compact commit (${created.status}).` });
      const fresh = (await created.json()).sha;
      const upd = await gh(`/git/refs/heads/${BRANCH}`, { method: "PATCH", body: JSON.stringify({ sha: fresh, force: true }) });
      if (!upd.ok) return res.status(502).json({ error: `Could not update the media branch (${upd.status}).` });
      res.json({ ok: true, commit: fresh });
    } catch (e: any) {
      res.status(502).json({ error: e?.message || "Compact failed." });
    }
  });

  app.post("/api/media-asset", async (req: Request, res: Response) => {
    const name = String(req.body?.name || "").slice(0, 200).trim();
    const url = String(req.body?.url || "").trim();
    const type = req.body?.type === "video" ? "video" : "image";
    if (!OWN.test(url)) return res.status(400).json({ error: "Only site media can be added." });
    const sb = getServiceSupabase();
    if (!sb) return res.status(503).json({ error: "Storage not configured." });
    const { data: existing } = await sb.from("media_assets").select("*").eq("url", url).limit(1);
    if (existing && existing.length) return res.json({ asset: existing[0], duplicate: true });
    const { data, error } = await sb.from("media_assets").insert({ name: name || url.split("/").pop(), url, type }).select().limit(1);
    if (error) return res.status(500).json({ error: error.message });
    res.json({ asset: data?.[0] });
  });
}

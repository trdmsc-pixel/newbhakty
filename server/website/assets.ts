/**
 * POST /api/media-asset — records an uploaded file in the Media Assets library.
 * The admin's password login has no database session, so the browser cannot
 * insert into media_assets itself; the server does it with the service role.
 * Only files in the site's own storage (/api/media/…) are accepted; duplicates
 * (same URL) are not added twice.
 */
import type { Express, Request, Response } from "express";
import { getServiceSupabase } from "../studioOsRoutes.js";

const OWN = /^\/api\/media\/[A-Za-z0-9][A-Za-z0-9._-]{0,250}$/;

export function registerAssetRoutes(app: Express) {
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

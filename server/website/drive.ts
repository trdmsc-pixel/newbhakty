import type { Express, Request, Response } from "express";
import { Readable } from "node:stream";

/**
 * Streams a publicly shared Google Drive video through our own domain.
 * Google marks Drive files "same-site only" (Cross-Origin-Resource-Policy), so a
 * <video> on our site can't load them directly. We pass Range requests through
 * in ≤4 MB pieces (under Vercel's response cap); browsers fetch the rest as they play.
 */
const CHUNK = 4 * 1024 * 1024;

export function registerDriveRoutes(app: Express) {
  app.get("/api/drive/:id", async (req: Request, res: Response) => {
    const id = String(req.params.id || "");
    if (!/^[\w-]{10,120}$/.test(id)) return res.status(400).end();
    const m = /bytes=(\d*)-(\d*)/.exec(String(req.headers.range || ""));
    const start = m && m[1] ? Number(m[1]) : 0;
    const askedEnd = m && m[2] ? Number(m[2]) : Infinity;
    const end = Math.min(askedEnd, start + CHUNK - 1);
    try {
      const up = await fetch(`https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`, {
        headers: { Range: `bytes=${start}-${end}`, "User-Agent": "Mozilla/5.0 (tcs-site)" },
        redirect: "follow",
      });
      const type = up.headers.get("content-type") || "";
      if (!up.ok || /text\/html/i.test(type)) {
        // Not shared publicly, deleted, or Drive's quota page.
        return res.status(up.status === 404 ? 404 : 502).json({ error: "Drive file is not shared as “Anyone with the link”, or is unavailable." });
      }
      res.status(up.status === 206 ? 206 : 200);
      res.setHeader("Content-Type", /video|octet/i.test(type) ? (type.includes("octet") ? "video/mp4" : type) : type);
      res.setHeader("Accept-Ranges", "bytes");
      for (const h of ["content-range", "content-length", "etag", "last-modified"]) {
        const v = up.headers.get(h);
        if (v) res.setHeader(h, v);
      }
      res.setHeader("Cache-Control", "public, max-age=86400, s-maxage=604800");
      if (!up.body) return res.end();
      Readable.fromWeb(up.body as any).on("error", () => res.end()).pipe(res);
    } catch {
      res.status(502).end();
    }
  });
}

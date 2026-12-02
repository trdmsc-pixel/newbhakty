import type { IncomingMessage, ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { getMetadata, pages, type PageId } from "../lib/seo/pages.js";

const keys = [...new Set(Object.values(pages).flatMap(p => [p.title, p.description, p.image]))];
const escapeHtml = (s: string) => s.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export function renderHead(html: string, id: PageId, settings: Record<string, string>) {
  const m = getMetadata(id, key => settings[key]);
  const tags: Record<string, string> = {
    description: m.description, "og:description": m.description, "twitter:description": m.description,
    "og:title": m.title, "twitter:title": m.title, "og:image": m.image, "twitter:image": m.image,
    "og:url": m.url, "twitter:url": m.url,
  };
  return html.replace(/<title>[^<]*<\/title>/, () => '<title>' + escapeHtml(m.title) + '</title>')
    .replace(/(<meta (?:name|property)="([^"]+)" content=")[^"]*(")/g, (tag, start, name, end) =>
      Object.hasOwn(tags, name) ? start + escapeHtml(tags[name]) + end : tag)
    .replace(/(<link rel="canonical" href=")[^"]*(")/, (_, start, end) => start + m.url + end)
    .replace(/<meta property="og:image:(?:width|height)"[^>]*>/g, tag => m.image.endsWith("/og.jpg") ? tag : "")
    .replace("</head>", id === "thanks" ? '<meta name="robots" content="noindex, follow"></head>' : "</head>");
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const query = new URL(req.url || "/", "http://localhost").searchParams;
  const route = query.get("page") || "home";
  if (!Object.hasOwn(pages, route)) { res.writeHead(404).end(); return; }
  const lane = query.get("lane");
  const id = (route === "home" && (lane === "brand" || lane === "epic") ? lane : route) as PageId;
  const html = await readFile(resolve("dist/index.html"), "utf8");
  let settings: Record<string, string> = {};
  let loaded = false;
  const base = process.env.VITE_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (base && key) {
    try {
      const url = new URL("/rest/v1/site_settings", base);
      url.search = new URLSearchParams({ select: "key,value", key: "in.(" + keys.join(",") + ")" }).toString();
      const result = await fetch(url, { headers: { apikey: key, Authorization: "Bearer " + key }, signal: AbortSignal.timeout(1800) });
      if (result.ok) {
        const rows = await result.json();
        settings = Object.fromEntries(rows.filter((r: {value: unknown}) => typeof r.value === "string").map((r: {key: string; value: string}) => [r.key, r.value]));
        loaded = true;
      }
    } catch { /* Keep the built site available during a settings outage. */ }
  }
  res.setHeader("Cache-Control", loaded ? "public, max-age=0, s-maxage=60, stale-while-revalidate=60" : "no-store");
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.end(renderHead(html, id, settings));
}

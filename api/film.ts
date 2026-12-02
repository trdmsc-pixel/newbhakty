import type { IncomingMessage, ServerResponse } from "node:http";
import { origin } from "../lib/seo/pages.js";

const esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
function media(raw: string) {
  if (!raw) return "";
  try {
    const url = new URL(raw, origin);
    if (url.protocol !== "https:" || url.username || url.password) return "";
    const drive = url.hostname === "drive.google.com" && (url.pathname.match(/\/d\/([\w-]+)/)?.[1] || url.searchParams.get("id"));
    return drive && /^[\w-]+$/.test(drive) ? origin + "/api/drive/" + drive : url.href;
  } catch { return ""; }
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const id = new URL(req.url || "/", origin).searchParams.get("id") || "";
  res.setHeader("Cache-Control", "no-store");
  const missing = () => res.writeHead(404, { "X-Robots-Tag": "noindex" }).end("Film unavailable");
  if (!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id)) return missing();
  try {
    const key = process.env.VITE_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!key) throw Error();
    const url = new URL("/rest/v1/portfolio_works", process.env.VITE_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL);
    url.search = new URLSearchParams({ id: "eq." + id, published: "is.true", confidential: "not.is.true", select: "title,summary,description,client,year,role,image_url,video_url,high_res_video_url" }).toString();
    const result = await fetch(url, { headers: { apikey: key, Authorization: "Bearer " + key }, signal: AbortSignal.timeout(4000) });
    if (!result.ok) throw Error();
    const [film] = await result.json();
    if (!film?.title?.trim()) return missing();
    const src = media(film.high_res_video_url || film.video_url);
    if (!src) return missing();
    const poster = media(film.image_url);
    const summary = film.summary || film.description || film.title;
    const title = film.title + " — The Chanting Studio";
    const canonical = origin + "/films/" + id.toLowerCase();
    const yt = src.match(/^https:\/\/(?:www\.)?(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]+)/i);
    const vm = src.match(/^https:\/\/(?:www\.|player\.)?vimeo\.com\/(?:video\/)?(\d+)(?:\/([\w]+))?/i);
    const embed = yt ? "https://www.youtube-nocookie.com/embed/" + yt[1] : vm ? "https://player.vimeo.com/video/" + vm[1] + (vm[2] ? "?h=" + vm[2] : "") : "";
    const schema = { "@context": "https://schema.org", "@type": "VideoObject", name: film.title, description: summary, thumbnailUrl: poster || undefined, ...(embed ? { embedUrl: embed } : { contentUrl: src }) };
    const player = embed ? '<iframe title="' + esc(film.title) + '" src="' + esc(embed) + '" allowfullscreen></iframe>' : '<video controls playsinline preload="metadata" poster="' + esc(poster) + '" src="' + esc(src) + '"></video>';
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<link rel="canonical" href="${canonical}"><meta name="description" content="${esc(summary)}"><meta property="og:type" content="video.other"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(summary)}"><meta property="og:url" content="${canonical}"><meta property="og:image" content="${esc(poster || origin + '/og.jpg')}"><meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">${JSON.stringify(schema).replaceAll("<", "\\u003c")}</script>
<style>*{box-sizing:border-box}body{margin:0;background:#0b0b0d;color:#f5f1e8;font:1rem/1.55 system-ui,sans-serif}main{width:min(94%,70rem);margin:2rem auto 5rem}a{color:inherit}video,iframe{display:block;background:#000;width:100%;aspect-ratio:16/9;max-height:72vh;border:0;margin:1.5rem 0}h1{font-size:clamp(2rem,5vw,4rem);line-height:1.05;margin:.35em 0}p{max-width:65ch}</style></head><body><main><a href="/">The Chanting Studio</a>${player}<h1>${esc(film.title)}</h1><p>${esc([film.client,film.year,film.role].filter(Boolean).join(" · "))}</p><p>${esc(summary)}</p><a href="/#contact">Start a project</a></main></body></html>`);
  } catch { res.writeHead(503, { "Retry-After": "60" }).end("Please try again shortly."); }
}

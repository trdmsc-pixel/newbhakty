/**
 * Fast image previews for private review files (storage://studio-review/…) and the studio's public images.
 * Asks our file store for a small copy; if one can't be made the <img> falls back
 * to the original. Signed URLs are cached for ~50 min so reopening a card or tab is instant.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase as studioClient } from "./supabase";
import { ownFile, publicFileUrl } from "./fileUrls";

type Client = SupabaseClient | null | undefined;

const BUCKET = "studio-review";
const PREFIX = `storage://${BUCKET}/`;
const TTL = 3600;
const cache = new Map<string, { url: string; at: number }>();
const inflight = new Map<string, Promise<string | null>>();

export const isStoragePath = (u?: string | null) => Boolean(u && u.startsWith(PREFIX));
export const isImageUrl = (u?: string | null) => Boolean(u && (isStoragePath(u) || /\.(png|jpe?g|webp|gif|avif)(\?|$)/i.test(u)));

async function sign(path: string, opts?: { width?: number; download?: string | boolean }, client: Client = studioClient): Promise<string | null> {
  if (!client) return null;
  const key = `${path}|${opts?.width || 0}|${opts?.download || ""}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < (TTL - 600) * 1000) return hit.url;
  if (inflight.has(key)) return inflight.get(key)!;
  const p = (async () => {
    const { data } = await client!.storage.from(BUCKET).createSignedUrl(path, TTL, {
      ...(opts?.width ? { transform: { width: opts.width } } : {}),
      ...(opts?.download ? { download: opts.download } : {}),
    });
    const url = data?.signedUrl || null;
    if (url) cache.set(key, { url, at: Date.now() });
    inflight.delete(key);
    return url;
  })();
  inflight.set(key, p);
  return p;
}

/** Original file URL (signed for private files). */
export async function fullUrl(url: string, client?: Client): Promise<string | null> {
  return isStoragePath(url) ? sign(url.slice(PREFIX.length), undefined, client ?? studioClient) : url;
}

/** Resized preview URL, or null if the URL can't be resized (use fullUrl then). */
export async function previewUrl(url: string, width: number, client?: Client): Promise<string | null> {
  if (isStoragePath(url)) return sign(url.slice(PREFIX.length), { width }, client ?? studioClient);
  const own = ownFile(url);
  if (own) return `${publicFileUrl(own.bucket, own.path)}?w=${width}`;
  return null;
}

/** A URL that downloads the file (keeps the name when we can). */
export async function downloadUrl(url: string, name?: string, client?: Client): Promise<string | null> {
  const ext = (url.split("?")[0].match(/\.([a-z0-9]{2,5})$/i)?.[1] || "").toLowerCase();
  const file = name ? `${name.replace(/[^\p{L}\p{N} _.-]+/gu, "").trim().slice(0, 80) || "file"}${ext ? `.${ext}` : ""}` : true;
  if (isStoragePath(url)) return sign(url.slice(PREFIX.length), { download: file }, client ?? studioClient);
  const own = ownFile(url);
  if (own) return `${publicFileUrl(own.bucket, own.path)}?download=${encodeURIComponent(typeof file === "string" ? file : "")}`;
  return url;
}

/** Warm the cache (e.g. on hover) so the viewer opens instantly. */
export function prefetchImage(url: string | null | undefined, width: number, client?: Client) {
  if (!url || !isImageUrl(url)) return;
  previewUrl(url, width, client).then((u) => { if (u) { const i = new Image(); i.src = u; } });
}

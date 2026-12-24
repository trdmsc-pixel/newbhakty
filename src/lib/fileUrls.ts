/**
 * Web addresses of the studio's own files. Files live on the studio's server; older links
 * still point at the first store (Supabase), and both name the same file.
 */
const env = typeof process !== "undefined" && process.env ? process.env.FILES_ORIGIN : "";
export const FILES_ORIGIN = (env || "https://thechantingstudio.in").replace(/\/+$/, "");
const PUBLIC = "/api/files/public/";
const OLD = /^https:\/\/[a-z0-9-]+\.supabase\.co\/storage\/v1\/(?:object|render\/image)\/public\//i;
const OURS = /^https:\/\/(?:www\.)?thechantingstudio\.in\/api\/files\/public\//i;

export const encodePath = (p: string) => p.split("/").map(encodeURIComponent).join("/");
export const publicFileUrl = (bucket: string, path: string) => `${FILES_ORIGIN}${PUBLIC}${bucket}/${encodePath(path)}`;

/** The stored file behind a public link (new or old), or null for anyone else's link. */
export function ownFile(url: string): { bucket: string; path: string } | null {
  const head = url.match(OURS)?.[0] || url.match(OLD)?.[0] || (url.startsWith(FILES_ORIGIN + PUBLIC) ? FILES_ORIGIN + PUBLIC : "");
  if (!head) return null;
  let rest: string;
  try { rest = decodeURIComponent(url.slice(head.length).split(/[?#]/)[0]); } catch { return null; }
  const i = rest.indexOf("/");
  return i > 0 && i < rest.length - 1 ? { bucket: rest.slice(0, i), path: rest.slice(i + 1) } : null;
}

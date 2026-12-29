/**
 * The studio's file store: ordinary files in a private folder of the hosting account,
 * beside the website (a deploy never touches it and no web address reaches it directly).
 *
 * `studio-private/files/<bucket>/<path>`   the files
 * `studio-private/previews/…`              small copies of pictures, made when first asked for, and light copies of videos
 * `studio-private/uploads/…`               uploads still arriving
 * `studio-private/away/<bucket>/<path>.json` the original is kept in Google Drive only; this note says where
 *
 * A file that is still only in the old store (Supabase) is fetched once, on first use, and kept here.
 */
import crypto from "crypto";
import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import { Readable, Transform } from "stream";
import { pipeline } from "stream/promises";
import type { SupabaseClient } from "@supabase/supabase-js";
import { encodePath, FILES_ORIGIN, publicFileUrl } from "../../src/lib/fileUrls.js";
import { privateDir } from "../hostSecrets.js";

const MB = 1024 * 1024;
const IMAGES = /^image\/(jpeg|png|webp|gif|avif)$/;
export const BUCKETS: Record<string, { public?: boolean; max: number; types?: RegExp }> = {
  images: { public: true, max: 200 * MB, types: /^image\// },
  videos: { public: true, max: 2048 * MB, types: /^(video|audio)\// },
  "chat-media": { public: true, max: 0 },
  "client-uploads": { max: 1024 * MB },
  "studio-review": { max: 25 * MB, types: IMAGES },
  "studio-scripts": { max: 100 * MB, types: /^application\/pdf$/ },
  "studio-receipts": { max: 100 * MB },
  "copilot-files": { max: 200 * MB },
  "studio-os-backups": { max: 1024 * MB },
  "site-media": { max: 0 },
};

const MIME: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", avif: "image/avif", heic: "image/heic", svg: "image/svg+xml",
  mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm", mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", aac: "audio/aac", ogg: "audio/ogg",
  pdf: "application/pdf", json: "application/json", gz: "application/gzip", zip: "application/zip", txt: "text/plain; charset=utf-8", csv: "text/csv; charset=utf-8",
};
export const mimeOf = (p: string) => MIME[p.split(".").pop()!.toLowerCase()] || "application/octet-stream";

export const root = (...p: string[]) => path.join(privateDir(), ...p);

/** A bucket and path that are safe to use as a file name, or null. */
export function safe(bucket: unknown, p: unknown): string | null {
  if (typeof bucket !== "string" || !Object.prototype.hasOwnProperty.call(BUCKETS, bucket) || typeof p !== "string" || !p || p.length > 900) return null;
  const parts = p.split("/");
  if (parts.some((s) => !s || s.startsWith(".") || Buffer.byteLength(s) > 250 || /[\\\u0000-\u001f]/.test(s))) return null;
  return root("files", bucket, ...parts);
}
const need = (bucket: string, p: string) => {
  const f = safe(bucket, p);
  if (!f) throw new Error("That file name can't be used.");
  return f;
};
const sizeOf = async (f: string) => { try { const s = await fsp.stat(f); return s.isFile() ? s.size : null; } catch (e: any) { if (e?.code === "ENOENT" || e?.code === "ENOTDIR") return null; throw e; } };
const mkdirFor = (f: string) => fsp.mkdir(path.dirname(f), { recursive: true, mode: 0o700 });
const tmpFile = () => root("uploads", `${crypto.randomUUID()}.tmp`);

/** Puts a finished temporary file in place. Never replaces a file unless asked to. */
async function place(tmp: string, dest: string, replace: boolean) {
  await mkdirFor(dest);
  if (replace) return fsp.rename(tmp, dest);
  try { await fsp.link(tmp, dest); } catch (e: any) {
    if (e?.code === "EEXIST") throw new Error("The resource already exists");
    if (await sizeOf(dest) != null) throw new Error("The resource already exists");
    await fsp.rename(tmp, dest); // a disk without links
    return;
  }
  await fsp.unlink(tmp);
}

export async function save(bucket: string, p: string, body: Buffer, replace = false) {
  const dest = need(bucket, p), tmp = tmpFile();
  await mkdirFor(tmp);
  if (!replace && await away(bucket, p)) throw new Error("The resource already exists");
  try { await fsp.writeFile(tmp, body, { mode: 0o600 }); await place(tmp, dest, replace); await forgetAway(bucket, p); } finally { await fsp.rm(tmp, { force: true }); }
}

// ---- originals that are kept in Google Drive only ----
export type Away = { size: number; md5: string; account: string; file: string; at: string };
const noteOf = (bucket: string, p: string) => { need(bucket, p); return root("away", bucket, ...`${p}.json`.split("/")); };
/** Opens an original in Drive. Set by the part that knows Google, so this file does not have to. */
export const far: { open: null | ((a: Away, range?: string, signal?: AbortSignal) => Promise<globalThis.Response>) } = { open: null };
export async function away(bucket: string, p: string): Promise<Away | null> {
  if (!safe(bucket, p)) return null;
  try { const a = JSON.parse(await fsp.readFile(noteOf(bucket, p), "utf8")); return a?.file && a?.md5 && a.size > 0 ? a : null; } catch (e: any) { if (e?.code === "ENOENT" || e?.code === "ENOTDIR") return null; throw e; }
}
export const isHere = async (bucket: string, p: string) => { const f = safe(bucket, p); return Boolean(f) && await sizeOf(f!) != null; };
/** Writes down where the original is, then removes it from this disk. The small copies stay. */
export async function sendAway(bucket: string, p: string, a: Away) {
  const note = noteOf(bucket, p), tmp = tmpFile();
  await mkdirFor(tmp); await mkdirFor(note);
  const f = await fsp.open(tmp, "w", 0o600);
  try { await f.writeFile(JSON.stringify(a)); await f.sync(); } finally { await f.close(); }
  await fsp.rename(tmp, note);
  if ((await away(bucket, p))?.file !== a.file) throw new Error("The note could not be written, so the original stays.");
  await fsp.rm(need(bucket, p));
}
export const forgetAway = (bucket: string, p: string) => fsp.rm(noteOf(bucket, p), { force: true });
export async function listAway(): Promise<(Away & { bucket: string; path: string })[]> {
  const out: (Away & { bucket: string; path: string })[] = [];
  const walk = async (bucket: string, dir: string, rel: string) => {
    for (const e of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [] as fs.Dirent[])) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(bucket, path.join(dir, e.name), r);
      else if (e.name.endsWith(".json")) { const p = r.slice(0, -5), a = await away(bucket, p).catch(() => null); if (a) out.push({ ...a, bucket, path: p }); }
    }
  };
  for (const b of Object.keys(BUCKETS)) await walk(b, root("away", b), "");
  return out;
}
const fetching = new Map<string, Promise<void>>();
/** Brings an original back from Drive, only when it arrives whole. */
export function bringBack(bucket: string, p: string, a: Away): Promise<void> {
  const id = `${bucket}/${p}`, busy = fetching.get(id); if (busy) return busy;
  const job = (async () => {
    if (!far.open) throw new Error("Google Drive is not ready.");
    const r = await far.open(a, undefined, AbortSignal.timeout(900_000));
    if (!r.ok || !r.body) { void r.body?.cancel(); throw new Error(`Google Drive did not send the original (${r.status}).`); }
    const tmp = tmpFile(), hash = crypto.createHash("md5"); let n = 0;
    await mkdirFor(tmp);
    try {
      await pipeline(Readable.fromWeb(r.body as any), new Transform({ transform(c, _e, done) { n += c.length; hash.update(c); done(null, c); } }), fs.createWriteStream(tmp, { mode: 0o600 }));
      if (n !== a.size || hash.digest("hex") !== a.md5) throw new Error("The original from Google Drive is not the same file.");
      const dest = need(bucket, p); await mkdirFor(dest); await fsp.rename(tmp, dest);
    } finally { await fsp.rm(tmp, { force: true }); }
  })().finally(() => fetching.delete(id));
  fetching.set(id, job); return job;
}

// ---- the old store (read once, delete only when a person deletes the file) ----
const old = () => {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  return url && key ? { base: `${url}/storage/v1/object`, headers: { Authorization: `Bearer ${key}`, apikey: key } } : null;
};
const missing = new Map<string, number>();
const pulling = new Map<string, Promise<{ size: number; md5: string } | null>>();

/** Copies one file from the old store. Null when it isn't there. */
export function pull(bucket: string, p: string): Promise<{ size: number; md5: string } | null> {
  const id = `${bucket}/${p}`;
  const busy = pulling.get(id);
  if (busy) return busy;
  const job = (async () => {
    const o = old();
    if (!o || Date.now() - (missing.get(id) || 0) < 600_000) return null;
    const r = await fetch(`${o.base}/${bucket}/${encodePath(p)}`, { headers: o.headers, signal: AbortSignal.timeout(180_000) });
    if (r.status === 400 || r.status === 404) { await r.body?.cancel(); if (missing.size > 5000) missing.clear(); missing.set(id, Date.now()); return null; }
    if (!r.ok || !r.body) throw new Error(`The old store answered ${r.status}.`);
    const dest = need(bucket, p), tmp = tmpFile(), hash = crypto.createHash("md5");
    let size = 0;
    await mkdirFor(tmp);
    try {
      const count = new Transform({ transform(c, _e, done) { size += c.length; hash.update(c); done(null, c); } });
      await pipeline(Readable.fromWeb(r.body as any), count, fs.createWriteStream(tmp, { mode: 0o600 }));
      const said = Number(r.headers.get("content-length") || 0);
      if (said && !r.headers.get("content-encoding") && said !== size) throw new Error("The copy was cut short.");
      await place(tmp, dest, true);
    } finally { await fsp.rm(tmp, { force: true }); }
    return { size, md5: hash.digest("hex") };
  })().finally(() => pulling.delete(id));
  pulling.set(id, job);
  return job;
}

/** The file on this server's disk, fetched from the old store when needed. Null when it doesn't exist. */
export async function locate(bucket: string, p: string): Promise<string | null> {
  const f = safe(bucket, p);
  if (!f) return null;
  if (await sizeOf(f) != null) return f;
  const a = await away(bucket, p);
  if (a) { await bringBack(bucket, p, a); return f; }
  return await pull(bucket, p) ? f : null;
}
export async function md5(bucket: string, p: string): Promise<{ size: number; md5: string } | null> {
  const f = safe(bucket, p), size = f ? await sizeOf(f) : null;
  if (!f || size == null) return null;
  const h = crypto.createHash("md5");
  await pipeline(fs.createReadStream(f), h);
  return { size, md5: h.digest("hex") };
}

/** Removes only this server's copy. */
export async function dropLocal(bucket: string, p: string) {
  await fsp.rm(need(bucket, p), { force: true });
  await fsp.rm(root("previews", bucket, ...p.split("/")), { recursive: true, force: true });
}

/** Deletes files here and in the old store, so a deleted file can't come back from there. */
export async function remove(bucket: string, paths: string[]): Promise<{ name: string }[]> {
  paths.forEach((p) => need(bucket, p));
  const o = old();
  if (o && paths.length) {
    const r = await fetch(`${o.base}/${bucket}`, { method: "DELETE", headers: { ...o.headers, "Content-Type": "application/json" }, body: JSON.stringify({ prefixes: paths }), signal: AbortSignal.timeout(30_000) });
    if (!r.ok && r.status !== 404) throw new Error("The file could not be deleted everywhere, so nothing was changed. Please try again.");
  }
  const gone: { name: string }[] = [];
  for (const p of paths) { await forgetAway(bucket, p); await dropLocal(bucket, p); gone.push({ name: p }); }
  return gone;
}

/** Deletes files from the old store only; the copies here stay. */
export async function dropOld(bucket: string, paths: string[]) {
  const o = old();
  if (!o) throw new Error("The database key is missing.");
  const r = await fetch(`${o.base}/${bucket}`, { method: "DELETE", headers: { ...o.headers, "Content-Type": "application/json" }, body: JSON.stringify({ prefixes: paths }), signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`The old store refused (${r.status}).`);
}

export type StoredFile = { bucket: string; path: string; size: number; at: string };
export async function listFiles(only?: string): Promise<StoredFile[]> {
  const out: StoredFile[] = [];
  const walk = async (bucket: string, dir: string, rel: string) => {
    let entries: fs.Dirent[];
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch (e: any) { if (e?.code === "ENOENT") return; throw e; }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(bucket, path.join(dir, e.name), r);
      else if (e.isFile()) { const s = await fsp.stat(path.join(dir, e.name)); out.push({ bucket, path: r, size: s.size, at: s.mtime.toISOString() }); }
    }
  };
  for (const b of Object.keys(BUCKETS)) if (!only || only === b) await walk(b, root("files", b), "");
  return out;
}

// ---- small previews ----
const WIDTHS = [160, 320, 480, 640, 960, 1280, 1600, 1920, 2400];
let working = 0;
const queue: (() => void)[] = [];
const turn = async () => { if (working >= 2) await new Promise<void>((r) => queue.push(r)); working++; };
const done = () => { working--; queue.shift()?.(); };
const making = new Map<string, Promise<string>>();

const PICTURE = /\.(jpe?g|png|webp|avif)$/i;
/** Shrinks one picture. The plain way first; then with one thread and the file already in memory, for a server that is short of either. */
async function shrink(src: string, out: string, w: number) {
  const sharp = (await import("sharp")).default, limitInputPixels = 120_000_000;
  const tmp = tmpFile();
  await mkdirFor(tmp); await mkdirFor(out);
  try {
    let why = "";
    for (const gentle of [false, true]) {
      try {
        if (gentle) { sharp.concurrency(1); sharp.cache(false); }
        const small = await sharp(gentle ? await fsp.readFile(src) : src, { limitInputPixels, failOn: gentle ? "none" : "warning", sequentialRead: !gentle })
          .rotate().resize({ width: w, withoutEnlargement: true }).webp({ quality: 76, effort: gentle ? 2 : 4 }).toBuffer();
        await fsp.writeFile(tmp, small, { mode: 0o600 });
        await fsp.rename(tmp, out);
        return;
      } catch (e: any) { why += ` ${String(e?.message || e).slice(0, 160)};`; }
    }
    throw new Error(why.trim());
  } finally { await fsp.rm(tmp, { force: true }); }
}

/** A smaller copy of a picture, or the picture itself when it can't be made. */
export async function preview(bucket: string, p: string, width: number): Promise<string | null> {
  if (!safe(bucket, p)) return null;
  if (!PICTURE.test(p)) return locate(bucket, p);
  const w = WIDTHS.find((x) => x >= width) || 2400;
  const at = (x: number) => root("previews", bucket, ...p.split("/"), `${x}.webp`), out = at(w);
  // The original may be in Drive only: its largest small copy is enough to make any smaller one.
  const gone = !await isHere(bucket, p) && await away(bucket, p), large = at(KEEP[0]);
  const src = gone && await sizeOf(large) != null ? large : await locate(bucket, p);
  if (!src) return null;
  if (await sizeOf(out) != null) return out;
  let job = making.get(out);
  if (!job) {
    job = (async () => {
      await turn();
      try {
        // A copy that is already smaller is much quicker to open than a 20 MB original.
        let from = src;
        for (const x of WIDTHS) if (x >= w * 2 && await sizeOf(at(x)) != null) { from = at(x); break; }
        await shrink(from, out, w);
        return out;
      } catch (e: any) { console.error(`[files] no small copy (${p.split(".").pop()}, ${w}): ${e?.message}`.slice(0, 500)); return src; } finally { done(); }
    })().finally(() => making.delete(out));
    making.set(out, job);
  }
  return job;
}

/** Makes the copies the screens use, so the first person to open a picture doesn't wait. */
const READY = [1280, 480, 160], SHOWN = new Set(["studio-review", "images"]);
export async function prepare(bucket: string, p: string) {
  if (/\.(mp4|m4v|mov|webm)$/i.test(p)) { const { makePoster } = await import("./light.js"); await makePoster(bucket, p); return; }
  if (SHOWN.has(bucket) && PICTURE.test(p)) for (const w of READY) await preview(bucket, p, w).catch(() => null);
}
/** The small copies an original leaves behind. True when all of them are there. */
const KEEP = [2400, 1280, 480, 160];
export async function keepPreviews(bucket: string, p: string): Promise<boolean> {
  for (const w of KEEP) { const f = await preview(bucket, p, w).catch(() => null); if (!f || !f.endsWith(`${w}.webp`) || !f.includes(`${path.sep}previews${path.sep}`)) return false; }
  return true;
}
/** The same for pictures that arrived earlier, for as long as given. */
export async function prepareAll(ms: number) {
  const stop = Date.now() + ms;
  for (const b of SHOWN) for (const f of await listFiles(b)) { if (Date.now() > stop) return; await prepare(b, f.path); }
}

// ---- uploads that arrive in parts ----
export async function receive(who: string, u: { bucket: string; path: string; id: string; offset: number; total: number }, body: Buffer): Promise<{ received: number; done: boolean; mismatch?: boolean }> {
  const dest = need(u.bucket, u.path);
  const part = root("uploads", `${crypto.createHash("sha256").update(`${who}|${u.id}|${u.bucket}/${u.path}|${u.total}`).digest("hex")}.part`);
  await mkdirFor(part);
  const have = await sizeOf(part) ?? 0;
  if (u.offset === 0 && !have && (await sizeOf(dest) != null || await away(u.bucket, u.path))) throw new Error("The resource already exists");
  if (u.offset !== have) {
    // The last part was stored but its answer was lost: the file may already be in place.
    if (!have && u.offset && await sizeOf(dest) === u.total) return { received: u.total, done: true };
    return { received: have, done: false, mismatch: true };
  }
  if (have + body.length > u.total) throw new Error("The upload is larger than it said.");
  await fsp.appendFile(part, body, { mode: 0o600 });
  const received = have + body.length;
  if (received < u.total) return { received, done: false };
  await place(part, dest, false);
  return { received, done: true };
}
export async function clearStaleUploads() {
  const dir = root("uploads");
  for (const n of await fsp.readdir(dir).catch(() => [] as string[])) {
    const f = path.join(dir, n), s = await fsp.stat(f).catch(() => null);
    if (s && Date.now() - s.mtimeMs > 86_400_000) await fsp.rm(f, { force: true });
  }
}

// ---- private links that stop working after a while ----
let spare = "";
const linkKey = () => crypto.createHmac("sha256", process.env.INGEST_HMAC_SECRET || (spare ||= crypto.randomBytes(32).toString("hex"))).update("studio-files").digest();
export type Link = { e: number; w: number; d: string };
const mark = (bucket: string, p: string, l: Link) => crypto.createHmac("sha256", linkKey()).update(JSON.stringify([bucket, p, l.e, l.w, l.d])).digest("base64url");
const STEADY = 6 * 3600;
export function signPath(bucket: string, p: string, seconds: number, o: { width?: number; download?: string | boolean } = {}): string {
  need(bucket, p);
  const w = Math.max(0, Math.min(2400, Math.floor(Number(o.width)) || 0));
  const until = Math.floor(Date.now() / 1000) + Math.max(30, Math.min(7 * 86400, Math.floor(seconds) || 600));
  const l: Link = {
    // A small copy keeps the same link for a few hours, so the browser shows it again without asking for it.
    e: w && !o.download ? Math.ceil(until / STEADY) * STEADY : until,
    w,
    d: o.download === true ? p.split("/").pop()! : typeof o.download === "string" ? o.download.slice(0, 150) : "",
  };
  // Everything stands in the address itself: the delivery network drops what follows a "?" on .jpg and .png links.
  return `/api/files/open/${[l.e, l.w, mark(bucket, p, l), ...(l.d ? [Buffer.from(l.d).toString("base64url")] : [])].join(".")}/${bucket}/${encodePath(p)}/view`;
}
/** The parts of a link's key, in the names `linkOk` reads. */
export const linkParts = (key: string) => { const [e, w, t, d] = key.split("."); return { e, w, t, d: d ? Buffer.from(d, "base64url").toString("utf8") : "" }; };
export function linkOk(bucket: string, p: string, q: Record<string, unknown>): Link | null {
  const l: Link = { e: Number(q.e) || 0, w: Number(q.w) || 0, d: typeof q.d === "string" ? q.d : "" };
  const a = Buffer.from(typeof q.t === "string" ? q.t : ""), b = Buffer.from(mark(bucket, p, l));
  return a.length === b.length && crypto.timingSafeEqual(a, b) && l.e * 1000 > Date.now() ? l : null;
}

// ---- the same calls the server code already makes ----
const wrap = async (run: () => Promise<any>) => { try { return { data: await run(), error: null }; } catch (e: any) { return { data: null, error: { message: e?.message || String(e) } }; } };
const storage = {
  from: (bucket: string) => ({
    upload: (p: string, body: Buffer | Uint8Array, o: { upsert?: boolean; contentType?: string } = {}) => wrap(async () => { await save(bucket, p, Buffer.from(body), Boolean(o.upsert)); return { path: p }; }),
    createSignedUrl: (p: string, seconds: number, o: { download?: string | boolean } = {}) => wrap(async () => ({ signedUrl: FILES_ORIGIN + signPath(bucket, p, seconds, o) })),
    download: (p: string) => wrap(async () => { const f = await locate(bucket, p); if (!f) throw new Error("Object not found"); return new Blob([await fsp.readFile(f)], { type: mimeOf(p) }); }),
    remove: (paths: string[]) => wrap(() => remove(bucket, paths)),
    getPublicUrl: (p: string) => ({ data: { publicUrl: publicFileUrl(bucket, p) } }),
  }),
};
/** Points a server client's `storage` at this store, so no code can put a file in Supabase by habit. */
export function withFileStore(client: SupabaseClient): SupabaseClient {
  Object.defineProperty(client, "storage", { value: storage, configurable: true });
  return client;
}

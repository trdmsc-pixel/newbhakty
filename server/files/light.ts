/**
 * Light copies of videos, so a clip plays at once from this server while its full-size file is kept in Google Drive.
 * MP4, up to 1280 on the long side, with its sound. It lies next to the small copies of pictures: `previews/<bucket>/<path>/light.mp4`.
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readClip } from "./clip.js";
import { root, safe } from "./store.js";

export const VIDEO = /\.(mp4|m4v|mov|webm)$/i;
const at = (bucket: string, p: string, name: string) => root("previews", bucket, ...p.split("/"), name);
const sizeOf = async (f: string) => { const s = await fsp.stat(f).catch(() => null); return s?.isFile() ? s.size : null; };
/** The light copy, when there is one. */
export const lightOf = async (bucket: string, p: string) => { if (!safe(bucket, p) || !VIDEO.test(p)) return null; const f = at(bucket, p, "light.mp4"); return (await sizeOf(f)) ? f : null; };
/** `same`: the file is as light as a copy would be, so it stays as it is. `failed`: no copy could be made last time. */
export async function lightState(bucket: string, p: string): Promise<"ready" | "same" | "failed" | null> {
  if (await lightOf(bucket, p)) return "ready";
  for (const s of ["same", "failed"] as const) if ((await sizeOf(at(bucket, p, `light.${s}`))) != null) return s;
  return null;
}

const run = (tool: string, args: string[], ms: number) => new Promise<void>((ok, no) => {
  const c = spawn(tool, args, { stdio: ["ignore", "ignore", "pipe"] }); let err = "";
  const t = setTimeout(() => c.kill("SIGKILL"), ms);
  try { if (c.pid) os.setPriority(c.pid, 10); } catch { /* it runs at the usual speed then */ }
  c.stderr.on("data", (d) => { if (err.length < 2000) err += d; });
  c.on("error", (e) => { clearTimeout(t); no(e); });
  c.on("close", (code) => { clearTimeout(t); if (code === 0) ok(); else no(new Error(err.trim().split("\n").pop()?.replace(/\/\S+/g, "…").slice(0, 160) || `stopped (${code})`)); });
});
let found: Promise<string | null> | null = null;
/** The converter of this machine, or the one that comes with the app. */
export const converter = () => (found ||= (async () => {
  const own = () => { try { return String(createRequire(path.join(process.cwd(), "package.json"))("@ffmpeg-installer/ffmpeg").path); } catch { return ""; } };
  for (const t of ["ffmpeg", own()]) if (t) {
    if (t !== "ffmpeg") await fsp.chmod(t, 0o755).catch(() => {});
    if (await run(t, ["-v", "error", "-f", "lavfi", "-i", "color=s=16x16:d=0.1", "-c:v", "libx264", "-f", "null", "-"], 15_000).then(() => true, () => false)) { console.log(`[files] light videos: ${t === "ffmpeg" ? "converter of this machine" : "converter of the app"}`); return t; }
  }
  console.error("[files] light videos: no converter works here");
  return null;
})());

/** A bounded server-only poster queue. Never downloads an archived or external original on a thumbnail request. */
const posters = new Map<string, Promise<string | null>>();
const posterFailures = new Map<string, number>();
let afterPoster: Promise<unknown> = Promise.resolve();
export async function posterOf(bucket: string, p: string): Promise<string | null> {
  if (!safe(bucket, p) || !VIDEO.test(p)) return null;
  const f = at(bucket, p, "poster320.webp"), size = await sizeOf(f);
  return size != null && size > 0 && size <= 400_000 ? f : null;
}
export async function makePoster(bucket: string, p: string): Promise<string | null> {
  const src = safe(bucket, p);
  if (!src || !VIDEO.test(p)) return null;
  const ready = await posterOf(bucket, p);
  if (ready) return ready;
  const id = `${bucket}/${p}`, current = posters.get(id);
  if (current) return current;
  if (posters.size >= 16 || Date.now() - (posterFailures.get(id) || 0) < 60_000) return null;
  const job = afterPoster.then(async () => {
    const found = await posterOf(bucket, p);
    if (found) return found;
    const source = (await sizeOf(src)) != null ? src : await lightOf(bucket, p);
    if (!source) return null;
    const out = at(bucket, p, "poster320.webp"), part = at(bucket, p, `poster-${randomUUID()}.webp`), frame = part + ".png";
    try {
      const tool = await converter();
      if (!tool) throw new Error("No local converter");
      await fsp.mkdir(path.dirname(out), { recursive: true });
      const scale = "scale=w='min(320,iw)':h='min(320,ih)':force_original_aspect_ratio=decrease,setsar=1";
      const sample = (filter: string, limit: boolean) => run(tool, ["-nostdin", "-y", "-v", "error", "-threads", "1", ...(limit ? ["-t", "8"] : []), "-i", source, "-map", "0:v:0", "-map_metadata", "-1", "-an", "-sn", "-dn", "-frames:v", "1", "-vf", filter, "-c:v", "png", frame], 20_000);
      // Skip black leader where possible, sampling at 2 fps for at most the first 8 seconds.
      await sample(`fps=2,${scale},signalstats,metadata=select:key=lavfi.signalstats.YAVG:value=20:function=greater`, true).catch(() => {});
      if (!(await sizeOf(frame))) await sample(scale, false); // short or deliberately dark footage still gets an honest frame
      const sharp = (await import("sharp")).default;
      await sharp(frame, { limitInputPixels: 320 * 320 }).webp({ quality: 76, effort: 2 }).toFile(part);
      const n = await sizeOf(part);
      if (!n || n > 400_000) throw new Error("No bounded still");
      const h = await fsp.open(part, "r"); const b = Buffer.alloc(12);
      try { await h.read(b, 0, b.length, 0); } finally { await h.close(); }
      if (b.toString("ascii", 0, 4) !== "RIFF" || b.toString("ascii", 8, 12) !== "WEBP") throw new Error("Invalid still");
      if ((await sizeOf(src)) == null && !await lightOf(bucket, p)) return null;
      await fsp.rename(part, out);
      posterFailures.delete(id);
      return out;
    } catch {
      if (posterFailures.size >= 1000) posterFailures.clear();
      posterFailures.set(id, Date.now());
      return null;
    } finally { await Promise.all([part, frame].map(x => fsp.rm(x, { force: true }).catch(() => {}))); }
  }).finally(() => posters.delete(id));
  posters.set(id, job); afterPoster = job.catch(() => {});
  return job;
}

const clip = async (f: string) => { const h = await fsp.open(f), size = (await h.stat()).size; try { return await readClip(async (from, to) => { const b = Buffer.alloc(to - from + 1); await h.read(b, 0, b.length, from); return b; }, size); } finally { await h.close(); } };
const making = new Map<string, Promise<"ready" | "same" | "failed" | "busy">>();
let last: Promise<unknown> = Promise.resolve();
/** Makes the light copy from the full file. One at a time, and never in place of a copy that is not whole. */
export function makeLight(bucket: string, p: string, src: string): Promise<"ready" | "same" | "failed" | "busy"> {
  const id = `${bucket}/${p}`, now = making.get(id);
  if (now) return now;
  const job = last.then(async () => {
    await makePoster(bucket, p);
    if (await lightOf(bucket, p)) return "ready" as const;
    const tool = await converter(), out = at(bucket, p, "light.mp4"), part = at(bucket, p, "light.part.mp4"), mark = (s: string) => fsp.writeFile(at(bucket, p, `light.${s}`), "");
    if (!tool) return "failed" as const;
    const other = await fsp.stat(part).catch(() => null);
    if (other && Date.now() - other.mtimeMs < 60_000) return "busy" as const; // another process of the server is at it
    await fsp.mkdir(path.dirname(out), { recursive: true });
    try {
      await run(tool, ["-nostdin", "-y", "-v", "error", "-threads", "2", "-i", src, "-map", "0:v:0", "-map", "0:a:0?", "-map_metadata", "-1",
        "-vf", "scale=w='min(1280,iw)':h='min(1280,ih)':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "27", "-maxrate", "3M", "-bufsize", "6M", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "96k", "-ac", "2", "-movflags", "+faststart", part], 600_000);
      const a = await clip(src).catch(() => null), b = await clip(part);
      if (!b || (a && (Math.abs(a.seconds - b.seconds) > Math.max(0.5, a.seconds * 0.03) || (a.sound && !b.sound)))) throw new Error("the copy is not whole");
      await fsp.rm(at(bucket, p, "light.failed"), { force: true });
      if ((await sizeOf(part))! > 0.7 * (await sizeOf(src))!) { await mark("same"); return "same" as const; }
      await fsp.rename(part, out);
      return "ready" as const;
    } catch (e: any) { console.error(`[files] no light video (${p.split(".").pop()}): ${e?.message}`.slice(0, 300)); await mark("failed").catch(() => {}); return "failed" as const; }
    finally { await fsp.rm(part, { force: true }); }
  }).finally(() => making.delete(id));
  making.set(id, job); last = job.catch(() => {});
  return job;
}

/**
 * Direct generation from Studio OS → the prompt's MCP, on the account signed in under MCP Connectors.
 *
 *   POST /api/studio-os/prompts/generate  { prompt_id }  → imports link references into the MCP
 *        (media_import_url), saves their media ids back, submits generate_video / generate_image,
 *        stores job ids in studio_prompts.generation and sets status "generating".
 *   POST /api/studio-os/prompts/poll      { prompt_id, wait? }  → asks the MCP for the jobs' status
 *        (jobs_wait, timeout 0), keeps previews, and on completion appends results + "generated".
 *
 * Responses from MCP tools are parsed defensively (structuredContent first, then JSON in text).
 */
import { isFuser } from "./fuser.js";
import { approvedFuserPlan, fuserRunJob, planFuser, submitFuser } from "./fuserRun.js";
import { isRunway, runwayArgs, clipSeconds, runwayCatalog, runwayModel, runwayRefWarnings, runwayTask, runwayTaskIds, RUNWAY_TOOL } from "./runway.js";
import type { Express, Request, Response } from "express";
import { createHash, randomUUID } from "node:crypto";
import { ownFile } from "../../src/lib/fileUrls.js";
import { getServiceSupabase, verifyCronOrOwnerAuth } from "../studioOsRoutes.js";
import { storageObject } from "../../src/studio-os/prompts/resultBin.js";
import { mcpCall } from "./mcpAuth.js";
import { cancelled, canResume, cutOffError, isLive, sendCutOff, stopAtEngine } from "./genCancel.js";
const engineCall = mcpCall;
import { summarizeJobs } from "./genStatus.js";
import { balanceOf, creditTotal, refWarnings } from "./mcpModels.js";
import { higgsfieldPayload, type PromptRef } from "../../src/studio-os/prompts/models.js";

/**
 * Copy a reference into our own public storage and return that link. Generator CDNs (Higgsfield, PixVerse,
 * Magnific…) often sign or expire their links, or refuse fetches from other services' importers —
 * PixVerse then fails with SOURCE_FETCH_FAILED. A plain Supabase public URL always answers 200.
 */
const isOwnFile = (u: string) => Boolean(ownFile(u));
/** A PixVerse app link (app.pixverse.ai/image/upload/123…, /video/…/123…) already names a PixVerse asset — use it directly. */
export const pixverseAssetFrom = (url?: string | null) => String(url || "").match(/^https?:\/\/(?:app\.)?pixverse\.ai\/(?:[a-z-]+\/)*?(?:image|video|asset|create)\/(?:[a-z-]+\/)?(\d{8,})/i)?.[1] || null;
async function mirrorRef(sb: any, url: string, projectId: string, type: string, depth = 0): Promise<string> {
  if (isOwnFile(url)) return url;
  let r: globalThis.Response;
  try {
    r = await fetch(url, { redirect: "follow", headers: { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36", accept: "image/*,video/*,audio/*;q=0.9,*/*;q=0.5" }, signal: AbortSignal.timeout(30000) });
  } catch (e: any) { throw new Error(`couldn't download it (${e?.name === "TimeoutError" ? "timed out" : e?.message || "network error"})`); }
  if (!r.ok) throw new Error(`its link answered ${r.status} — the link has probably expired; re-add it from Media or upload the file`);
  let ct = (r.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > 95 * 1024 * 1024) throw new Error("it's over 95 MB");
  if (!/^(image|video|audio)\//.test(ct)) {
    // some CDNs send octet-stream: trust the extension / the reference type
    const ext = (new URL(r.url || url).pathname.match(/\.([a-z0-9]{2,5})$/i)?.[1] || "").toLowerCase();
    const byExt: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm", mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4" };
    ct = byExt[ext] || (type === "video" ? "video/mp4" : type === "audio" ? "audio/mpeg" : "image/png");
    if (buf.slice(0, 15).toString("utf8").trimStart().startsWith("<")) {
      // a share page: follow its public preview image/video (og:image / og:video), like Add result does
      const html = buf.toString("utf8").slice(0, 600_000);
      const meta = (prop: string) => html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']+)["']`, "i"))?.[1]
        || html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']${prop}["']`, "i"))?.[1];
      const found = (type === "video" ? meta("og:video:secure_url") || meta("og:video") : null) || meta("og:image:secure_url") || meta("og:image") || meta("twitter:image");
      if (!found || depth > 0) throw new Error("its link opens a web page (it may need a sign-in), not the file — upload the file or pick it from Media");
      return mirrorRef(sb, new URL(found.replace(/&amp;/g, "&"), r.url || url).toString(), projectId, type, depth + 1);
    }
  }
  const kind = ct.split("/")[0];
  const bucket = kind === "image" ? "images" : "videos";
  let body: Buffer = buf;
  // Images: a compressed copy (≤2560 px, high-quality JPEG) is plenty for a reference and ~10× smaller than a 4K PNG.
  if (kind === "image" && !/gif|svg/.test(ct) && buf.length > 1.5 * 1024 * 1024) {
    try {
      const sharp = (await import("sharp")).default;
      const small = await sharp(buf).rotate().resize({ width: 2560, height: 2560, fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).jpeg({ quality: 88, mozjpeg: true }).toBuffer();
      if (small.length < buf.length) { body = small; ct = "image/jpeg"; }
    } catch { /* keep the original */ }
  }
  const ext = (ct.split("/")[1] || "bin").replace("jpeg", "jpg").replace("quicktime", "mov").replace("mpeg", "mp3").replace(/[^a-z0-9]/g, "").slice(0, 5);
  // Content-addressed: the same reference copied again reuses its file instead of adding another.
  const hash = createHash("sha1").update(buf).digest("hex").slice(0, 32);
  const path = `studio-refs/${String(projectId || "misc").replace(/[^\w-]/g, "").slice(0, 40)}/${hash}.${ext}`;
  const { error } = await sb.storage.from(bucket).upload(path, body, { contentType: ct, upsert: false });
  if (error && !/exist|duplicate/i.test(error.message)) throw new Error(`couldn't store a copy (${error.message})`);
  return sb.storage.from(bucket).getPublicUrl(path).data.publicUrl as string;
}

/**
 * PixVerse's URL importer refuses big images (MEDIA_LIMIT_EXCEEDED) — Higgsfield 4K PNGs are 10–30 MB.
 * Its website shrinks files in the browser before upload, which is why the same image works there.
 * Make a ≤2048 px JPEG copy (plenty for a reference) when the image is larger than that.
 */
const IMPORT_MAX_SIDE = 2048;
const IMPORT_MAX_BYTES = 8 * 1024 * 1024;
async function fitForImport(sb: any, url: string, projectId: string): Promise<string> {
  const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`its copy answered ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  let sharp: any;
  try { sharp = (await import("sharp")).default; } catch { return url; }
  const meta = await sharp(buf).metadata();
  const side = Math.max(meta.width || 0, meta.height || 0);
  if (side <= IMPORT_MAX_SIDE && buf.length <= IMPORT_MAX_BYTES) return url;
  let out: Buffer = buf;
  for (const [max, q] of [[IMPORT_MAX_SIDE, 90], [1600, 85], [1280, 80]] as const) {
    out = await sharp(buf).rotate().resize({ width: max, height: max, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" }).jpeg({ quality: q, mozjpeg: true }).toBuffer();
    if (out.length <= IMPORT_MAX_BYTES) break;
  }
  const path = `studio-refs/${String(projectId || "misc").replace(/[^\w-]/g, "").slice(0, 40)}/${createHash("sha1").update(buf).digest("hex").slice(0, 32)}-fit.jpg`;
  const { error } = await sb.storage.from("images").upload(path, out, { contentType: "image/jpeg", upsert: false });
  if (error && !/exist|duplicate/i.test(error.message)) throw new Error(`couldn't store a resized copy (${error.message})`);
  return sb.storage.from("images").getPublicUrl(path).data.publicUrl as string;
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const MEDIA_URL = /https:\/\/[^\s"'<>)]+?\.(?:mp4|mov|webm|m3u8|png|jpe?g|webp|gif)(?:\?[^\s"'<>)]*)?/gi;

/** Every JSON object an MCP tool result carries. */
export function payloads(result: any): any[] {
  const out: any[] = [];
  if (result?.structuredContent) out.push(result.structuredContent);
  for (const c of result?.content || []) {
    if (c?.type !== "text" || typeof c.text !== "string") continue;
    try { out.push(JSON.parse(c.text)); } catch {
      const m = c.text.match(/\{[\s\S]*\}/);
      if (m) try { out.push(JSON.parse(m[0])); } catch { out.push({ _text: c.text }); }
      else out.push({ _text: c.text });
    }
  }
  return out;
}
export function walk(o: any, fn: (k: string, v: any, parent: any) => void, depth = 0) {
  if (!o || typeof o !== "object" || depth > 8) return;
  for (const [k, v] of Object.entries(o)) { fn(k, v, o); walk(v, fn, depth + 1); }
}
export function textOf(result: any) {
  return (result?.content || []).map((c: any) => (typeof c?.text === "string" ? c.text : "")).join("\n");
}
function findMediaId(result: any): string | null {
  let id: string | null = null;
  for (const p of payloads(result)) walk(p, (k, v) => { if (!id && /^(media_id|id)$/.test(k) && typeof v === "string" && UUID.test(v)) id = v; });
  return id || (textOf(result).match(/media_id["':\s]+([0-9a-f-]{36})/i)?.[1] ?? null);
}
const CREATION_ID = /^[A-Za-z0-9_-]{6,40}$/;
/** An opaque job id under an explicit jobId/job_id key: letters, digits and - _ : . (no spaces, no URLs). */
const JOB_ID = /^[A-Za-z0-9][A-Za-z0-9_:.-]{5,127}$/;
/** Ids in prose: a quoted JSON "jobId", or Magnific's "...newly-created identifiers: `w4QdFsx7El`, `abc123XYZ0` ..." */
export function idsFromText(t: string): string[] {
  // A JSON payload quoted in the text: "jobId": "<id>" / "job_id": "<id>".
  const quoted = [...t.matchAll(/"job_?id"\s*:\s*"([^"\s]{6,128})"/gi)].map((m) => m[1]).filter((x) => JOB_ID.test(x));
  if (quoted.length) return [...new Set(quoted)].slice(0, 4);
  // Only the backticked list right after "identifiers:" (not later words like `webUrl`).
  const list = t.match(/identifiers?\s*:\s*((?:`[A-Za-z0-9_-]{6,40}`(?:\s*,\s*(?:and\s+)?|\s+and\s+)?)+)/i)?.[1] || "";
  return [...list.matchAll(/`([A-Za-z0-9_-]{6,40})`/g)].map((m) => m[1]);
}
export function findJobIds(result: any): string[] {
  const ids = new Set<string>();
  for (const p of payloads(result)) walk(p, (k, v) => {
    if (/job_?id$|^id$/i.test(k) && typeof v === "string" && UUID.test(v)) ids.add(v);
    // KreatorFlow: { jobId: "<id>" } — any opaque id under an explicit job-id key
    // (Kling 4.0 jobs come back namespaced, e.g. "kfv:z200a48147468:957949740552571507").
    if (/^job_?id$/i.test(k) && typeof v === "string" && JOB_ID.test(v)) ids.add(v);
    if (/job_?ids$/i.test(k) && Array.isArray(v)) v.forEach((x) => typeof x === "string" && UUID.test(x) && ids.add(x));
    // PixVerse-style: video_ids / image_ids / task_id as exact decimal strings
    if (/^(video|image|task)_?ids?$/i.test(k)) (Array.isArray(v) ? v : [v]).forEach((x) => (typeof x === "string" || typeof x === "number") && /^\d{3,}$/.test(String(x)) && ids.add(String(x)));
    // Magnific: short creation identifiers (e.g. "w4QdFsx7El").
    if (/^(creation_?identifiers?|creation_?ids?|identifiers?)$/i.test(k)) (Array.isArray(v) ? v : [v]).forEach((x) => typeof x === "string" && CREATION_ID.test(x) && ids.add(x));
  });
  if (!ids.size) for (const m of textOf(result).matchAll(/job[_ ]?id["':\s]+([0-9a-f-]{36})/gi)) ids.add(m[1]);
  if (!ids.size) idsFromText(textOf(result)).forEach((x) => ids.add(x));
  return [...ids].slice(0, 4);
}
function findKey(result: any, re: RegExp): string | null {
  let out: string | null = null;
  for (const p of payloads(result)) walk(p, (k, v) => { if (out == null && re.test(k) && (typeof v === "string" || typeof v === "number") && String(v)) out = String(v); });
  return out;
}
function findError(result: any): string | null {
  if (result?.isError) return textOf(result).slice(0, 400) || "The MCP refused the request.";
  for (const p of payloads(result)) if (p?.unlim_choice) return "Higgsfield asks whether to use free unlimited generations — choose in Higgsfield, or generate again.";
  return null;
}
type Job = { job_id: string; status: string; urls: string[]; error?: string; pct?: number };
/** A progress value as an MCP reports it — 0.42, 42, "42%", "42.5" — as 0–100, or undefined. */
function toPct(v: unknown): number | undefined {
  if (v == null || typeof v === "boolean") return undefined;
  const m = typeof v === "number" ? v : Number(String(v).match(/(\d+(?:\.\d+)?)/)?.[1]);
  if (!Number.isFinite(m) || m < 0) return undefined;
  const pct = m <= 1 && !/%/.test(String(v)) && (typeof v !== "number" || !Number.isInteger(v)) ? m * 100 : m;
  return pct > 100 ? undefined : Math.round(pct * 10) / 10;
}
const PCT_KEY = /^(progress|percent|percentage|progress_percent(age)?|progress_rate|completion|completion_rate|pct)$/i;
function pctIn(v: any): number | undefined {
  if (!v || typeof v !== "object") return undefined;
  for (const [k, x] of Object.entries(v)) if (PCT_KEY.test(k)) { const p = toPct(x && typeof x === "object" ? (x as any).percent ?? (x as any).value : x); if (p != null) return p; }
  return undefined;
}
/** "Rendering… 63%" in an MCP's prose. */
const pctInText = (t: string) => { const m = t.match(/(\d{1,3}(?:\.\d+)?)\s?%/); return m ? toPct(m[1]) : undefined; };
export function parseJobs(result: any, ids: string[]): Job[] {
  const jobs = new Map<string, Job>();
  // Visit each payload itself as well as everything inside it: KreatorFlow's get_job puts jobId/status/outputUrl at the top.
  for (const p of payloads(result)) walk({ _: p }, (_k, v) => {
    if (!v || typeof v !== "object" || Array.isArray(v)) return;
    const id = [v.job_id, v.jobId, v.id, v.creationIdentifier, v.identifier].find((x) => typeof x === "string" && ids.includes(x));
    if (!id) return;
    const urls = new Set<string>();
    // KreatorFlow get_job: downloadUrl is the full-size original that works without signing in (resultUrl needs a browser session)
    const dl = [v.downloadUrl, v.outputUrl].find((x) => typeof x === "string" && /^https:/.test(x));
    if (dl) {
      const prev = jobs.get(id);
      jobs.set(id, { job_id: id, status: String(v.status || v.state || prev?.status || "processing").toLowerCase(), urls: [dl], error: v.error ? String(v.error) : prev?.error, pct: pctIn(v) ?? prev?.pct });
      return;
    }
    // Magnific: { results: { url, thumbnailUrl, previewUrl } } — keep the full file only.
    const main = v.results && !Array.isArray(v.results) && typeof v.results.url === "string" ? [v.results.url] : null;
    for (const m of JSON.stringify(main || v).matchAll(MEDIA_URL)) urls.add(m[0]);
    const prev = jobs.get(id);
    jobs.set(id, { job_id: id, status: String(v.status || v.state || prev?.status || "processing").toLowerCase(), urls: [...new Set([...(prev?.urls || []), ...urls])], error: v.error ? String(v.error) : prev?.error, pct: pctIn(v) ?? prev?.pct });
  });
  if (!jobs.size && ids.length === 1) {
    const t = textOf(result);
    const status = /\b(completed|succeeded|done|finished)\b/i.test(t) ? "completed" : /\b(failed|nsfw|ip_detected|error)\b/i.test(t) ? "failed" : /\bqueued|pending\b/i.test(t) ? "queued" : "processing";
    let pct: number | undefined; for (const p of payloads(result)) walk(p, (_k, v) => { if (pct == null) pct = pctIn(v); });
    jobs.set(ids[0], { job_id: ids[0], status, urls: [...new Set([...t.matchAll(MEDIA_URL)].map((m) => m[0]))], pct: pct ?? (status === "processing" ? pctInText(t) : undefined) });
  }
  return [...jobs.values()];
}
/** Map a prompt onto another MCP's tool by the field names its schema uses. */
export function mapArgs(t: any, p: { prompt: string; negative?: string | null; settings?: Record<string, any> }, refs: PromptRef[] = []) {
  const props = t?.inputSchema?.properties || {};
  const s = p.settings || {};
  const args: Record<string, unknown> = {};
  const put = (keys: string[], v: unknown) => { const k = keys.find((x) => x in props); if (k && v != null && v !== "") args[k] = v; };
  put(["prompt", "text", "text_prompt"], p.prompt);
  put(["negative_prompt"], p.negative);
  put(["model", "model_id", "model_version", "model_name", "slug"], s.model === "default" ? undefined : s.model);
  // Magnific's images_generate names the model "mode".
  if (!("model" in args || "slug" in args) && /^images?_generate$/.test(String(t?.name || "")) && "mode" in props) put(["mode"], s.model);
  put(["duration", "duration_seconds", "seconds", "length"], parseInt(String(s.duration || ""), 10) || undefined);
  put(["aspect_ratio", "aspectRatio", "aspect", "ratio"], s.aspect);
  // KreatorFlow: "resolution" takes 1k/2k/4k, "quality" takes low/medium/high (Ideogram) — use the option whose enum fits.
  const fits = ["resolution", "quality"].find((k) => (props[k]?.enum || []).includes(s.resolution));
  put(fits ? [fits] : ["resolution", "quality"], s.resolution);
  // A boolean "audio" switch (KreatorFlow generate_video, PixVerse) — keep sound on unless the prompt turned it off.
  if (props.audio && (props.audio.type === "boolean" || (Array.isArray(props.audio.type) && props.audio.type.includes("boolean")))) args.audio = s.audio === false ? false : true;
  Object.assign(args, refPlan(t, refs).args);
  return args;
}

/**
 * Where each reference goes in a generate tool's schema, and what doesn't fit. Images: an image array if the tool has
 * one, else its single start image (first_frame / image…); clips → reference_videos; voices → audio_references.
 * Nothing is dropped silently: `unsent` counts what has no slot so the caller can refuse the run.
 */
export function refPlan(t: any, refs: PromptRef[] = []) {
  const props = t?.inputSchema?.properties || {};
  const keys = Object.keys(props);
  const isArr = (k: string) => props[k]?.type === "array" || (Array.isArray(props[k]?.type) && props[k].type.includes("array"));
  const val = (r: PromptRef) => r.media_id || r.url;
  const by = (type: string) => refs.filter((r) => r.type === type && val(r)).map(val) as string[];
  const imgArr = keys.find((k) => /^(images|image_references|reference_images|image_urls|image_paths)$/.test(k) && isArr(k)) || keys.find((k) => /^(image|img)/.test(k) && isArr(k));
  const imgOne = keys.find((k) => /^(first_frame|start_image|start_frame|image_url|image|img|image_path)$/.test(k) && !isArr(k)) || keys.find((k) => /^(image|img)/.test(k) && !isArr(k));
  const vidKey = keys.find((k) => /^(reference_videos|video_references|videos)$/.test(k));
  const audKey = keys.find((k) => /^(audio_references|reference_audio|audios)$/.test(k));
  const args: Record<string, unknown> = {};
  const imgs = by("image"), vids = by("video"), auds = by("audio");
  let sentImg = 0;
  if (imgs.length && imgArr) { args[imgArr] = imgs; sentImg = imgs.length; }
  else if (imgs.length && imgOne) { args[imgOne] = imgs[0]; sentImg = 1; }
  if (vids.length && vidKey) args[vidKey] = isArr(vidKey) ? vids : vids[0];
  if (auds.length && audKey) args[audKey] = isArr(audKey) ? auds : auds[0];
  const audMax = Number(/up to\s*(\d+)/i.exec(String(props[audKey || ""]?.description || ""))?.[1]) || Infinity;
  const sentAud = audKey ? Math.min(auds.length, isArr(audKey) ? audMax : 1) : 0;
  if (audKey && Array.isArray(args[audKey]) && sentAud < auds.length) args[audKey] = auds.slice(0, sentAud);
  return {
    args,
    slots: { image: imgArr ? 99 : imgOne ? 1 : 0, video: vidKey ? 99 : 0, audio: audKey ? (Number.isFinite(audMax) ? audMax : 99) : 0 },
    unsent: { image: imgs.length - sentImg, video: vidKey ? 0 : vids.length, audio: auds.length - sentAud },
    // KreatorFlow: "audio_references … Needs first_frame"
    needsFirstFrame: !!(audKey && auds.length && /needs first_frame/i.test(String(props[audKey]?.description || "")) && !(imgOne && imgs.length)),
  };
}


async function findServer(sb: any, p: any) {
  const { data: servers } = await sb.from("studio_mcp_servers").select("id,name,url").eq("enabled", true).eq("purpose", "generate").order("position");
  const list = servers || [];
  return list.find((s: any) => s.id === p.settings?.mcp) || list.find((s: any) => p.tool !== "any" && s.name.toLowerCase().includes(p.tool)) || list[0] || null;
}

let generateImpl: (req: any, res: any) => Promise<any> = async (_req, res) => res.status(503).json({ error: "Generation isn't ready on this server." });
/** Press Generate for a prompt from the server itself (the connector's generate_prompt tool). Same path as the button. */
export async function generatePromptNow(promptId: string): Promise<{ status: number; body: any }> {
  let status = 200; let body: any = null;
  const res = { status(c: number) { status = c; return res; }, json(b: any) { body = b; return res; } };
  await generateImpl({ body: { prompt_id: promptId }, query: {}, headers: {} }, res);
  return { status, body };
}

export function registerPromptGenerateRoutes(app: Express) {
  // Empty the Workspace Bin: forget the binned results for good and delete their files from Studio OS storage
  // when nothing else still uses them (another prompt's result or reference, or a result still in a bin).
  // Files hosted by a provider (Higgsfield, PixVerse…) can't be deleted from here; they just leave Studio OS.
  app.post("/api/studio-os/bin/empty", async (req: Request, res: Response) => {
    if (!(await verifyCronOrOwnerAuth(req))) return res.status(401).json({ error: "Unauthorized." });
    const sb = getServiceSupabase();
    if (!sb) return res.status(503).json({ error: "Not configured." });
    const projectId = String(req.body?.project_id || "");
    if (!projectId) return res.status(400).json({ error: "project_id is required." });
    const only: { prompt_id: string; binned_at: string; url: string }[] | null = Array.isArray(req.body?.items) ? req.body.items : null;
    const readPromptLinks = async () => {
      const rows: any[] = [];
      for (let start = 0; ; start += 500) {
        const { data, error } = await sb.from("studio_prompts").select("id,project_id,updated_at,results,references,results_bin")
          .order("id").range(start, start + 499);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < 500) return rows;
      }
    };
    let all;
    try { all = await readPromptLinks(); }
    catch (error: any) { return res.status(502).json({ error: error.message || "Couldn't check the Bin." }); }
    const pick = (pid: string, b: any) => !only || only.some((x) => x?.prompt_id === pid && x.binned_at === b.binned_at && x.url === b.url);
    const removed: { prompt_id: string; binned_at: string; url: string; hub_asset_id?: string }[] = [];
    let skipped = 0;
    // Remove only exact confirmed entries, and only if the row hasn't changed since the read.
    // Storage cleanup runs after this compare-and-swap so Undo and a purge cannot both win on that row.
    for (const p of all) {
      if (p.project_id !== projectId || !(p.results_bin || []).length) continue;
      const gone = p.results_bin.filter((b: any) => pick(p.id, b));
      if (!gone.length) continue;
      const keep = p.results_bin.filter((b: any) => !pick(p.id, b));
      const { data, error } = await sb.from("studio_prompts").update({ results_bin: keep }).eq("id", p.id)
        .eq("updated_at", p.updated_at).select("id").maybeSingle();
      if (error || !data) { skipped += gone.length; continue; }
      removed.push(...gone.map((b: any) => ({ prompt_id: p.id, binned_at: b.binned_at, url: b.url, hub_asset_id: b.hub_asset_id })));
    }
    const objectFor = (url: string) => { return storageObject(url); };
    const objectKey = (url: string) => { const o = objectFor(url); return o ? `${o.bucket}/${o.path}` : null; };
    const owned = new Set(removed.filter((r) => objectFor(r.url)).map((r) => r.url));
    let deleted = 0, kept = 0, cleanup_failed = false;
    if (owned.size) {
      try {
        const used = new Set<string>();
        const mark = (url: string) => { const key = objectKey(url); if (key) used.add(key); };
        for (const p of await readPromptLinks()) for (const a of [...(p.results || []), ...(p.references || []), ...(p.results_bin || [])]) if (a.url) mark(a.url);
        for (const b of removed) if (b.hub_asset_id) mark(b.url);
        const values = [...owned];
        for (let start = 0; start < values.length; start += 20) {
          const urls = values.slice(start, start + 20);
          const probes = await Promise.all([
            sb.from("studio_asset_versions").select("url").in("url", urls),
            sb.from("studio_deliverables").select("url").in("url", urls),
            sb.from("studio_deliverables").select("download_url").in("download_url", urls),
            sb.from("studio_shots").select("preview_url").in("preview_url", urls),
          ]);
          if (probes.some((r) => r.error)) throw new Error("Couldn't verify that the storage files are no longer in use.");
          for (const probe of probes) for (const link of (probe.data || []) as Record<string, string>[]) for (const url of Object.values(link)) if (url) mark(url);
        }
        const byBucket = new Map<string, Set<string>>();
        for (const url of owned) {
          const o = objectFor(url)!;
          if (used.has(`${o.bucket}/${o.path}`)) { kept++; continue; }
          const paths = byBucket.get(o.bucket) || new Set<string>();
          paths.add(o.path);
          byBucket.set(o.bucket, paths);
        }
        for (const [bucket, paths] of byBucket) {
          const { data, error } = await sb.storage.from(bucket).remove([...paths]);
          if (error) { cleanup_failed = true; continue; }
          deleted += data?.length || 0;
        }
      } catch {
        cleanup_failed = true; // Fail closed; never delete when reference checks did not finish.
      }
    }
    res.json({ removed: removed.length, removed_items: removed, files_deleted: deleted, kept_in_use: kept, skipped_changed: skipped, cleanup_failed });
  });
  app.post("/api/studio-os/prompts/fuser-plan", async (req: Request, res: Response) => {
    if (!(await verifyCronOrOwnerAuth(req))) return res.status(401).json({ error: "Unauthorized." });
    const sb = getServiceSupabase();
    if (!sb) return res.status(503).json({ error: "Not configured." });
    const { data: p } = await sb.from("studio_prompts").select("*").eq("id", String(req.body?.prompt_id || "")).maybeSingle();
    if (!p) return res.status(404).json({ error: "Prompt not found." });
    if (p.generation && /^(queued|processing|submitting|finalizing)$/.test(p.generation.status)) return res.status(409).json({ error: "Already generating." });
    const srv = await findServer(sb,p);
    if (!srv || !isFuser(srv)) return res.status(400).json({error:"Select Fuser first."});
    try {
      const plan = await planFuser((tool,args)=>mcpCall(srv.id,tool,args),srv.id,p, async r => {
        const url = r.mirror_url || r.url!;
        return isOwnFile(url) ? url : mirrorRef(sb,url,p.project_id,r.type).catch(()=>url);
      });
      return res.json({ plan_token:plan.token, credits:plan.credits, canvas_url:plan.url, warnings:plan.warnings, mapping:plan.mapping });
    } catch(e:any) { return res.status(400).json({error:e.message || "Fuser could not prepare this run."}); }
  });
  app.post("/api/studio-os/prompts/generate", async (req: Request, res: Response) => {
    if (!(await verifyCronOrOwnerAuth(req))) return res.status(401).json({ error: "Unauthorized." });
    return generateImpl(req, res);
  });
  generateImpl = async (req: any, res: any) => {
    const sb = getServiceSupabase();
    if (!sb) return res.status(503).json({ error: "Not configured." });
    const { data: p } = await sb.from("studio_prompts").select("*").eq("id", String(req.body?.prompt_id || "")).maybeSingle();
    if (!p) return res.status(404).json({ error: "Prompt not found." });
    if (p.generation && /^(queued|processing|submitting|finalizing)$/.test(p.generation.status) && Date.now() - new Date(p.generation.updated_at).getTime() < 20 * 60_000)
      return res.status(409).json({ error: "Already generating." });
    const server = await findServer(sb, p);
    if (!server) return res.status(400).json({ error: "Pick an MCP for this prompt first." });
    const stamp = () => new Date().toISOString();
    // This run's start, kept on every write of it. (Reading it from the row fetched before the run began
    // dropped it: every later write put back the previous run's value — usually none — so the preview had
    // no start time, counted 0 s elapsed and sat at its first estimate, 3%, until completion.)
    let runStart: string | undefined;
    const write = (g: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
      sb.from("studio_prompts").update({ generation: { server_id: server.id, server: server.name, model_id: p.settings?.model || null, quality: p.settings?.resolution || null, free: !!p.settings?.free, started_at: runStart || p.generation?.started_at, ...g, updated_at: stamp() }, ...extra }).eq("id", p.id);
    // The owner can cancel while a run is still being sent. Then nothing more is sent, and a job that got through is let go of.
    const calledOff = async () => {
      if (!runStart) return null;
      const { data } = await sb.from("studio_prompts").select("generation").eq("id", p.id).maybeSingle();
      return data?.generation?.status === "cancelled" && data.generation.started_at === runStart ? data.generation : null;
    };
    const mcpCall: typeof engineCall = async (...a) => { if (await calledOff()) throw Object.assign(new Error("Cancelled before it was sent."), { status: 409 }); return engineCall(...a); };
    const setGen = async (g: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
      const off = await calledOff();
      if (!off) return write(g, extra);
      const ids = (g.job_ids as string[]) || [];
      if (!ids.length) return;
      const run = { ...off, ...g, status: "queued" };
      const how = await stopAtEngine(run, (tool, args) => engineCall(server.id, tool, args));
      await sb.from("studio_prompts").update({ generation: { ...cancelled(run, how), started_at: runStart } }).eq("id", p.id);
    };
    const fail = async (msg: string, status = 502) => { await setGen({ status: "failed", error: msg }); return res.status(status).json({ error: msg }); };

    try {
      const isHf = /higgsfield/i.test(server.name + server.url);
      let refs: PromptRef[] = Array.isArray(p.references) ? p.references : [];
      runStart = stamp();
      await setGen({ status: "submitting", started_at: runStart, job_ids: [], previews: [], percent: null, percent_live: false, finalizing_since: null });
      // Balance before submitting — the difference after completion is the real cost, learned per model for estimates.
      const { balance: balance_before, tool: balance_tool } = await balanceOf(server.id).catch(() => ({ balance: null, tool: null }));

      if (isHf) {
        // 1) Push link references into Higgsfield storage; keep the media ids so they're reused next time.
        const missing = refs.filter((r) => !r.media_id && r.url);
        if (missing.length) {
          const imported = await Promise.all(missing.map(async (r) => {
            let src = r.url!;
            try { src = await mirrorRef(sb, src, p.project_id, r.type); } catch { /* Higgsfield can often read its own links */ }
            const out = await mcpCall(server.id, "media_import_url", { url: src, type: r.type });
            const id = findMediaId(out);
            if (!id) throw new Error(`Couldn't import @${r.key} into Higgsfield${out?.isError ? ` — ${textOf(out).slice(0, 200)}` : ""}`);
            return [r.key, id] as const;
          }));
          const map = new Map(imported);
          refs = refs.map((r) => (map.has(r.key) ? { ...r, media_id: map.get(r.key), source: "higgsfield" } : r));
          await sb.from("studio_prompts").update({ references: refs }).eq("id", p.id);
        }
        // 2) Submit exactly the payload the composer shows (medias ordered @image1, @image2, …).
        const { params } = higgsfieldPayload({ prompt: p.prompt, kind: p.kind, settings: p.settings, references: refs });
        if (p.negative) params.negative_prompt = p.negative;
        const tool = p.kind === "image" ? "generate_image" : "generate_video";
        const out = await mcpCall(server.id, tool, { params: { ...params, use_unlim: !!p.settings?.free }, context: "Studio OS prompt generation" });
        const err = findError(out);
        if (err) return fail(err);
        const job_ids = findJobIds(out);
        if (!job_ids.length) return fail(`Submitted, but no job id came back: ${textOf(out).slice(0, 240)}`);
        await setGen({ status: "queued", tool, job_ids, previews: [], params, balance_before, balance_tool }, { status: "generating" });
        return res.json({ ok: true, job_ids });
      }

      // PixVerse: import link references (import_url → import_status), then create_video / create_image.
      if (/pixverse/i.test(server.name + server.url)) {
        for (const r of refs) {
          const own = !r.mcp_ids?.[server.id] && pixverseAssetFrom(r.url);
          if (own) r.mcp_ids = { ...(r.mcp_ids || {}), [server.id]: own };
        }
        const pending = refs.filter((r) => !r.mcp_ids?.[server.id] && r.url);
        for (const r of pending) {
          let src: string;
          try {
            src = r.mirror_url && isOwnFile(r.mirror_url) ? r.mirror_url : await mirrorRef(sb, r.url!, p.project_id, r.type);
            if (r.type === "image" && !/-fit\.jpg$/.test(src)) src = await fitForImport(sb, src, p.project_id);
          }
          catch (e: any) { throw new Error(`@${r.key} couldn't be prepared for PixVerse: ${e.message}.`); }
          if (src !== r.url) { r.mirror_url = src; }
          const op = await mcpCall(server.id, "import_url", { url: src, media_type: r.type, client_request_id: `${p.code}-${r.key}-${Date.now()}` });
          const opId = findKey(op, /^operation_id$/);
          if (!opId) throw new Error(`PixVerse couldn't import @${r.key}: ${textOf(op).slice(0, 200)}`);
          let asset: string | null = null;
          for (let i = 0; i < 20 && !asset; i++) {
            const st = await mcpCall(server.id, "import_status", { operation_id: opId });
            asset = findKey(st, /^asset_id$/);
            if (!asset && /fail|error|reject/i.test(String(findKey(st, /^status$/) || ""))) throw new Error(`PixVerse rejected @${r.key}: ${textOf(st).slice(0, 200)}`);
            if (!asset) await new Promise((ok) => setTimeout(ok, 2000));
          }
          if (!asset) throw new Error(`PixVerse is still importing @${r.key} — try Generate again in a minute.`);
          r.mcp_ids = { ...(r.mcp_ids || {}), [server.id]: asset };
          await sb.from("studio_prompts").update({ references: refs }).eq("id", p.id); // keep progress if a later ref fails
        }
        await sb.from("studio_prompts").update({ references: refs }).eq("id", p.id);
        const ref = (r: PromptRef) => ({ type: "upload", id: r.mcp_ids![server.id] });
        const usable = refs.filter((r) => r.mcp_ids?.[server.id]).sort((a, b) => (Number(a.key.replace(/\D/g, "")) || 0) - (Number(b.key.replace(/\D/g, "")) || 0));
        const s = p.settings || {};
        const args: Record<string, unknown> = { prompt: p.negative ? `${p.prompt}\n\nAvoid: ${p.negative}` : p.prompt, client_request_id: `${p.code}-${Date.now()}` };
        if (s.model) args.model = s.model;
        if (s.aspect) args.aspect_ratio = s.aspect;
        if (s.resolution) args.quality = s.resolution;
        if (s.free && p.kind === "video") args.off_peak = true; // PixVerse Relax mode
        let tool = "create_image";
        if (p.kind === "video") {
          tool = "create_video";
          const d = parseInt(String(s.duration || ""), 10);
          if (d) args.duration = d;
          const imgs = usable.filter((r) => r.type === "image"), vids = usable.filter((r) => r.type === "video"), auds = usable.filter((r) => r.type === "audio");
          const onlyFirstFrame = imgs.length === 1 && !vids.length && !auds.length && imgs[0].role === "start_image";
          if (usable.length) {
            args.mode = onlyFirstFrame ? "video" : "reference";
            if (imgs.length) args.images = imgs.map(ref);
            if (vids.length) args.videos = vids.map(ref);
            if (auds.length) args.audios = auds.map(ref);
          }
        } else if (usable.length) args.images = usable.filter((r) => r.type === "image").map(ref);
        // PixVerse's capabilities list each option on its own, but some combinations (e.g. a very wide aspect at the
        // top quality) are refused with 400017 "invalid param". A refused request isn't charged, so step back once to the
        // model's default quality, then its default aspect, and say what changed.
        let out = await mcpCall(server.id, tool, args);
        let err = findError(out);
        let adjusted: string | null = null;
        const invalid = (e: string | null) => !!e && /400017|invalid param/i.test(e);
        if (invalid(err) && args.quality) {
          const q = args.quality; delete args.quality;
          args.client_request_id = `${p.code}-${Date.now()}-q`;
          out = await mcpCall(server.id, tool, args); err = findError(out);
          adjusted = `PixVerse refused ${q}${args.aspect_ratio ? ` at ${args.aspect_ratio}` : ""} — used the model's default quality`;
        }
        if (invalid(err) && args.aspect_ratio) {
          const ar = args.aspect_ratio; delete args.aspect_ratio;
          args.client_request_id = `${p.code}-${Date.now()}-a`;
          out = await mcpCall(server.id, tool, args); err = findError(out);
          adjusted = `PixVerse refused aspect ${ar}${adjusted ? " and the chosen quality" : ""} — used the model's defaults`;
        }
        if (err) return fail(invalid(err) ? `${err}\nPixVerse refused these settings (model ${args.model || "default"}). Try another quality or aspect for this model.` : err);
        const job_ids = findJobIds(out);
        if (!job_ids.length) return fail(`Submitted to PixVerse, but no task id came back: ${textOf(out).slice(0, 240)}`);
        await setGen({ status: "queued", tool, job_ids, previews: [], params: { ...args, client_request_id: undefined }, adjusted, quality: (args.quality as string) || (adjusted ? "default" : p.settings?.resolution || null), balance_before, balance_tool }, { status: "generating" });
        return res.json({ ok: true, job_ids });
      }

      // Descript: Agent Underlord makes the image/video inside a Descript project (model = the Underlord model picked).
      // Videos are then published so the file comes back here; images stay in the Descript project (link kept).
      if (/descript/i.test(server.name + server.url)) {
        const s = p.settings || {};
        const refLines = refs.filter((r) => r.url).map((r) => `@${r.key} (${r.type}): ${r.url}`);
        const instruction = [
          `Generate one new AI ${p.kind === "image" ? "image" : "video clip"} from the prompt below and place it on the main composition's timeline as the only clip.`,
          s.aspect ? `Aspect ratio: ${s.aspect}.` : "",
          p.kind === "video" && s.duration ? `Duration: ${parseInt(String(s.duration), 10) || s.duration} seconds.` : "",
          "Do not add captions, music, voice-over, titles or any text overlays.",
          refLines.length ? `Use these references (import them first):\n${refLines.join("\n")}` : "",
          p.negative ? `Avoid: ${p.negative}` : "",
          `PROMPT:\n${p.prompt}`,
        ].filter(Boolean).join("\n\n");
        const args: Record<string, unknown> = { project_name: `Studio OS · ${p.code || "prompt"} · ${String(p.title || "").slice(0, 60)}`.trim(), prompt: instruction };
        if (s.model && s.model !== "auto" && s.model !== "any") args.model = s.model;
        const out = await mcpCall(server.id, "prompt_project_agent", args);
        const err = findError(out);
        if (err) return fail(err);
        const jobId = findKey(out, /^job_id$/) || findJobIds(out)[0];
        if (!jobId) return fail(`Submitted to Descript, but no job id came back: ${textOf(out).slice(0, 240)}`);
        await setGen({ status: "queued", tool: "prompt_project_agent", phase: "agent", job_ids: [jobId], previews: [], params: { model: s.model || "auto" }, project_id: findKey(out, /^project_id$/), project_url: findKey(out, /^project_url$/), balance_before: null, balance_tool: null }, { status: "generating" });
        return res.json({ ok: true, job_ids: [jobId] });
      }

      if (isFuser(server)) {
        const plan = approvedFuserPlan(p,server.id,String(req.body?.fuser_plan || ""),Number(req.body?.max_credits));
        // Preserve canvas context if submission's response is lost; never blindly start another run.
        let jobId: string;
        try { jobId = await submitFuser((tool,args)=>mcpCall(server.id,tool,args),plan); }
        catch (e:any) {
          const error = "Fuser submission could not be confirmed. Check its prepared canvas before trying again. " + (e.message || "");
          await setGen({status:"failed",error,tool:"run_start",canvas_id:plan.canvasId,node_id:plan.nodeId,project_url:plan.url,quoted_credits:plan.credits});
          return res.status(502).json({error});
        }
        await setGen({status:"queued",tool:"run_start",job_ids:[jobId],previews:[],params:{model:p.settings.model,duration:p.settings.duration},canvas_id:plan.canvasId,node_id:plan.nodeId,project_url:plan.url,quoted_credits:plan.credits,balance_before:null,balance_tool:null},{status:"generating"});
        return res.json({ok:true,job_ids:[jobId]});
      }

      // Runway: generate_video / generate_image only, Runway-shaped inputs, references refused rather than dropped.
      if (isRunway(server)) {
        const kind = p.kind === "image" ? "image" : "video";
        const wanted = String(p.settings?.model || "");
        const cat = await runwayModel((name, a) => mcpCall(server.id, name, a), server.id, wanted).catch(() => null)
          || runwayCatalog(((await mcpCall(server.id, "tools/list", {})) as any)?.tools || []).find((m) => m.model_id === wanted) || null;
        const problems = runwayRefWarnings(cat, refs, kind);
        if (problems.length) return fail(`${problems.join(" ")} Nothing was sent or charged.`, 400);
        for (const r of refs) {
          if (!r.url || (r.mirror_url && isOwnFile(r.mirror_url))) continue;
          try { r.mirror_url = await mirrorRef(sb, r.url, p.project_id, r.type); }
          catch (e: any) { return fail(`Couldn't prepare @${r.key} for Runway: ${e.message}. Nothing was sent or charged.`, 400); }
        }
        await sb.from("studio_prompts").update({ references: refs }).eq("id", p.id);
        // Some models want each reference clip's length; it is read from the clip itself.
        const seconds: Record<string, number> = {};
        for (const r of kind === "video" && cat?.clip_seconds ? refs.filter((x: PromptRef) => x.type === "video") : []) {
          const n = await fetch(r.mirror_url || r.url!, { signal: AbortSignal.timeout(30000) }).then(async (x) => (x.ok ? clipSeconds(Buffer.from(await x.arrayBuffer())) : null)).catch(() => null);
          if (n) seconds[r.key] = n;
          else return fail(`Runway needs the length of @${r.key} and it couldn't be read. Use an MP4 or MOV. Nothing was sent or charged.`, 400);
        }
        const args = runwayArgs(kind, { code: p.code, prompt: p.prompt, negative: p.negative, settings: p.settings, regenerate: !!(p.generation?.job_ids?.length || (p.results || []).length) }, refs, cat, seconds);
        const tool = RUNWAY_TOOL[kind];
        const out = await mcpCall(server.id, tool, args);
        const err = findError(out);
        if (err) return fail(err);
        const job_ids = runwayTaskIds(out, payloads, textOf);
        if (!job_ids.length) return fail(`Submitted to Runway, but no task id came back: ${textOf(out).slice(0, 240)}`);
        await setGen({ status: "queued", tool, job_ids, previews: [], params: args, balance_before, balance_tool }, { status: "generating" });
        return res.json({ ok: true, job_ids });
      }

      // Other MCPs: find their generate tool and pass the common fields.
      const list: any = await mcpCall(server.id, "tools/list", {});
      const want = p.kind === "image" ? /image/ : /video/;
      // Prefer the plain generator (video_generate / images_generate / create_video) over side tools like video_move_create.
      const plain = p.kind === "image" ? /^(images?_generate|generate_images?|create_images?|text_to_image)$/ : /^(videos?_generate|generate_videos?|create_videos?|text_to_video)$/;
      const t = (list?.tools || []).find((x: any) => plain.test(x.name)) || (list?.tools || []).find((x: any) => want.test(x.name) && /generat|create|text_to/.test(x.name));
      if (!t) return fail(`${server.name} has no ${p.kind} generation tool Studio OS recognises.`, 400);
      const args = mapArgs(t, p, refs);
      if (/kreatorflow\.ai/i.test(server.url)) {
        // Never drop references or audio silently, never change the ratio: refuse before anything is spent.
        const problems = refWarnings(t, refs, server.name);
        if (problems.length) return fail(`${problems.join(" ")} Nothing was sent or charged.`, 400);
      }
      const out = await mcpCall(server.id, t.name, args);
      const err = findError(out);
      if (err) return fail(err);
      const job_ids = findJobIds(out);
      if (!job_ids.length) return fail(`Submitted to ${server.name}, but no job id came back: ${textOf(out).slice(0, 240)}`);
      await setGen({ status: "queued", tool: t.name, job_ids, previews: [], params: args, balance_before, balance_tool }, { status: "generating" });
      return res.json({ ok: true, job_ids });
    } catch (e: any) {
      return fail(e.message || "Generation failed.", e.status || 502);
    }
  };

  /*
   * KreatorFlow through Kiryu, its own AI director (ask_kiryu): takes up to 6 images/clips as attachments, so a prompt with
   * more references than generate_video's single first_frame can still use all of them.
   *   action "plan": max_credits 0 → Kiryu plans the card(s) and prices them; nothing runs, no credits.
   *   action "run":  run_pending on that chat with max_credits = the price the user confirmed; nothing runs past it.
   * Attachments are public links KreatorFlow copies into the account — only sent once the user asks for a plan.
   */
  app.post("/api/studio-os/prompts/kiryu", async (req: Request, res: Response) => {
    if (!(await verifyCronOrOwnerAuth(req))) return res.status(401).json({ error: "Unauthorized." });
    const sb = getServiceSupabase();
    if (!sb) return res.status(503).json({ error: "Not configured." });
    const { data: p } = await sb.from("studio_prompts").select("*").eq("id", String(req.body?.prompt_id || "")).maybeSingle();
    if (!p) return res.status(404).json({ error: "Prompt not found." });
    const server = await findServer(sb, p);
    if (!server || !/kreatorflow\.ai/i.test(server.url)) return res.status(400).json({ error: "Kiryu is KreatorFlow's — pick KreatorFlow for this prompt." });
    const s = p.settings || {};
    const refs: PromptRef[] = Array.isArray(p.references) ? p.references : [];
    const media = refs.filter((r) => (r.type === "image" || r.type === "video") && (r.mirror_url || r.url));
    const audio = refs.filter((r) => r.type === "audio");
    if (media.length > 12) return res.status(400).json({ error: `Kiryu takes up to 12 images or clips here (4 per message) — this prompt has ${media.length}. Nothing was sent.` });
    if (audio.length) return res.status(400).json({ error: "Kiryu's attachments are images and clips only — remove the audio references or use the direct route. Nothing was sent." });
    try {
      if (req.body?.action === "run") {
        const conversationId = String(req.body?.conversation_id || "");
        const cap = Math.max(0, Math.floor(Number(req.body?.max_credits) || 0));
        if (!conversationId || !cap) return res.status(400).json({ error: "Confirm Kiryu's plan and its price first." });
        if (p.generation && /^(queued|processing|submitting|finalizing)$/.test(p.generation.status) && Date.now() - new Date(p.generation.updated_at).getTime() < 20 * 60_000) return res.status(409).json({ error: "Already generating." });
        const stamp = () => new Date().toISOString();
        const { balance: balance_before, tool: balance_tool } = await balanceOf(server.id).catch(() => ({ balance: null, tool: null }));
        const runStart = stamp();
        await sb.from("studio_prompts").update({ generation: { server_id: server.id, server: server.name, model_id: s.model || null, quality: s.resolution || null, status: "submitting", started_at: runStart, updated_at: runStart, job_ids: [], previews: [], phase: "kiryu", conversation_id: conversationId } }).eq("id", p.id);
        const out = await mcpCall(server.id, "ask_kiryu", { conversationId, run_pending: true, max_credits: cap });
        const err = findError(out);
        // only explicit jobId/job_id values — card and message ids are UUIDs too and get_job would not know them
        const jobIdsIn = (o: any) => { const ids = new Set<string>(); for (const pl of payloads(o)) walk(pl, (k, v) => { if (/^job_?id$/i.test(k) && typeof v === "string" && v) ids.add(v); }); return [...ids]; };
        let job_ids = err ? [] : jobIdsIn(out);
        // cards can start a moment after the reply — read the chat once for their job ids
        if (!err && !job_ids.length) job_ids = jobIdsIn(await mcpCall(server.id, "get_kiryu_chat", { conversationId, limit: 3 }).catch(() => null));
        const reply = textOf(out).slice(0, 1500);
        // Cancelled while it was being sent: it stays cancelled, and the job numbers are kept so it can be brought back.
        const { data: nowRow } = await sb.from("studio_prompts").select("generation").eq("id", p.id).maybeSingle();
        if (nowRow?.generation?.status === "cancelled" && nowRow.generation.started_at === runStart) {
          if (job_ids.length) { const run = { ...nowRow.generation, tool: "ask_kiryu", job_ids }; await sb.from("studio_prompts").update({ generation: { ...cancelled(run, await stopAtEngine(run, (t, a) => mcpCall(server.id, t, a))) } }).eq("id", p.id); }
          return res.status(409).json({ error: "This run was cancelled.", cancelled: true });
        }
        if (err || !job_ids.length) {
          const msg = err || `Kiryu didn't start a job: ${reply.slice(0, 300) || "no reply"}`;
          await sb.from("studio_prompts").update({ generation: { server_id: server.id, server: server.name, status: "failed", error: msg, phase: "kiryu", conversation_id: conversationId, started_at: stamp(), updated_at: stamp() } }).eq("id", p.id);
          return res.status(502).json({ error: msg, reply });
        }
        await sb.from("studio_prompts").update({ status: "generating", generation: { server_id: server.id, server: server.name, model_id: s.model || null, quality: s.resolution || null, status: "queued", tool: "ask_kiryu", phase: "kiryu", conversation_id: conversationId, job_ids, previews: [], params: { model: s.model || null, duration: s.duration, resolution: s.resolution, aspect: s.aspect, attachments: media.length, max_credits: cap }, balance_before, balance_tool, started_at: stamp(), updated_at: stamp() } }).eq("id", p.id);
        return res.json({ ok: true, job_ids, reply });
      }

      // plan
      const { data: row } = await sb.from("studio_mcp_models").select("label").eq("server_id", server.id).eq("model_id", String(s.model || "")).maybeSingle();
      const model = String(row?.label || s.model || "Seedance 2.5").replace(/\s*\(default\)/i, "");
      const secs = parseInt(String(s.duration || ""), 10) || 5;
      let n = 0;
      const named = new Map(media.map((r) => [r.key, `${r.type === "video" ? "Clip" : "Image"} ${++n}`]));
      const text = String(p.prompt || "").replace(/@([a-z]+\d+)/gi, (m0, k) => named.get(k) || m0);
      const lines = [
        `Make exactly one ${p.kind === "image" ? "image" : "video"} with these settings — do not change any of them; if one isn't possible, tell me instead of changing it:`,
        `- Model: ${model}${s.model && s.model !== "default" ? ` (model key "${s.model}")` : ""}`,
        ...(p.kind === "image" ? [] : [`- Length: ${secs} seconds`, `- Sound: ${s.audio === false ? "off" : "on"}`]),
        ...(s.resolution ? [`- Resolution: ${s.resolution}`] : []),
        ...(s.aspect ? [`- Aspect ratio: ${s.aspect}`] : []),
        ...(media.length ? [`- Use all ${media.length} attached ${media.length > 1 ? "files" : "file"} as references, in this order: ${media.map((r) => `${named.get(r.key)}${r.label ? ` (${r.label})` : ""}`).join(", ")}.`] : []),
        "", "Prompt:", text,
        ...(p.negative ? ["", `Avoid: ${p.negative}`] : []),
      ];
      // Kiryu takes at most 4 attachments per message (the schema says 6; the live server refuses a 5th). More references go in
      // earlier messages of the same chat, each told to wait; the last message carries the brief. max_credits 0 throughout.
      const PER = 4;
      const urls = media.map((r) => r.mirror_url || r.url);
      const chunks: string[][] = [];
      for (let i = 0; i < urls.length; i += PER) chunks.push(urls.slice(i, i + PER));
      if (!chunks.length) chunks.push([]);
      let conversationId: string | null = null;
      let out: any = null;
      for (let c = 0; c < chunks.length; c++) {
        const last = c === chunks.length - 1;
        const from = c * PER;
        const names = media.slice(from, from + chunks[c].length).map((r) => named.get(r.key)).join(", ");
        const message = last
          ? (chunks.length > 1 ? `Here are the last references (${names}). You now have all ${media.length}.\n\n` : "") + lines.join("\n")
          : `References part ${c + 1} of ${chunks.length}: ${names}. More references and the brief follow in my next message — don't make anything yet, just keep these.`;
        out = await mcpCall(server.id, "ask_kiryu", { message, attachments: chunks[c], max_credits: 0, ...(conversationId ? { conversationId } : {}) });
        const err = findError(out);
        if (err) return res.status(502).json({ error: chunks.length > 1 ? `Kiryu refused message ${c + 1} of ${chunks.length}: ${err}` : err });
        conversationId = conversationId || findKey(out, /^conversation_?id$/i);
        if (!conversationId && !last) return res.status(502).json({ error: "Kiryu didn't return a chat id, so the remaining references couldn't follow. Nothing was run." });
      }
      // the plan's price: card-level credits / price / cost fields, summed
      let credits = 0, priced = 0;
      for (const pl of payloads(out)) walk(pl, (k, v) => { if (/^(credits|price|cost|estimated_?credits|credits_?cost|price_?credits|creditCost|creditsCost|estimatedCredits)$/i.test(k) && typeof v === "number" && v > 0 && v < 100000) { credits += v; priced++; } });
      res.json({ conversation_id: conversationId, credits: priced ? credits : null, reply: textOf(out).slice(0, 2500), attachments: media.length, message: lines.join("\n") });
    } catch (e: any) {
      if (req.body?.action === "run") {
        const conversationId = String(req.body?.conversation_id || "");
        const ids: string[] = [];
        const chat = conversationId ? await mcpCall(server.id, "get_kiryu_chat", { conversationId, limit: 3 }).catch(() => null) : null;
        if (chat) for (const pl of payloads(chat)) walk(pl, (k, v) => { if (/^job_?id$/i.test(k) && typeof v === "string" && v) ids.push(v); });
        const stamp = new Date().toISOString();
        await sb.from("studio_prompts").update(ids.length
          ? { status: "generating", generation: { server_id: server.id, server: server.name, model_id: s.model || null, quality: s.resolution || null, status: "queued", tool: "ask_kiryu", phase: "kiryu", conversation_id: conversationId, job_ids: [...new Set(ids)], previews: [], started_at: stamp, updated_at: stamp } }
          : { generation: { server_id: server.id, server: server.name, status: "failed", error: e.message || "Kiryu failed.", phase: "kiryu", conversation_id: conversationId, started_at: stamp, updated_at: stamp } }).eq("id", p.id);
        if (ids.length) return res.json({ ok: true, job_ids: ids, recovered: true });
      }
      res.status(e.status || 502).json({ error: e.message || "Kiryu failed." });
    }
  });

  // Turn any result link into a lasting image/video file in Studio OS storage. Direct media links are copied;
  // share pages (Google Flow "shared/image/…", Drive-style viewers, etc.) are opened and their preview media
  // (og:image / og:video / twitter:image) is copied instead.
  app.post("/api/studio-os/media/resolve", async (req: Request, res: Response) => {
    if (!(await verifyCronOrOwnerAuth(req))) return res.status(401).json({ error: "Unauthorized." });
    const sb = getServiceSupabase();
    if (!sb) return res.status(503).json({ error: "Not configured." });
    const publicHttps = (raw: string): URL | null => {
      try {
        const u = new URL(raw);
        const host = u.hostname.toLowerCase();
        if (u.protocol !== "https:" || /^(localhost|.*\.local|.*\.internal)$/.test(host) || /^[\d.]+$/.test(host) || host.includes(":")) return null;
        return u;
      } catch { return null; }
    };
    const start = publicHttps(String(req.body?.url || "").trim());
    if (!start) return res.status(400).json({ error: "Paste a public https link." });
    // A link from a generator you're signed in to (e.g. kreatorflow.ai/api/kreator/media/generation/<id>) usually needs that
    // sign-in. Ask the same MCP for the file instead: its job/generation lookup returns a direct, signed download link.
    let viaMcp: string | null = null;
    {
      const base = (h: string) => h.toLowerCase().split(".").slice(-2).join(".");
      const { data: all } = await sb.from("studio_mcp_servers").select("id,name,url").eq("enabled", true).eq("purpose", "generate");
      const srv = (all || []).find((x: any) => { try { return base(new URL(x.url).hostname) === base(start.hostname); } catch { return false; } });
      const id = start.pathname.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[0]
        || start.pathname.split("/").filter(Boolean).pop() || "";
      if (srv && id && !/\.(png|jpe?g|webp|gif|avif|mp4|mov|webm)$/i.test(start.pathname)) {
        try {
          const names: string[] = ((await mcpCall(srv.id, "tools/list", {}))?.tools || []).map((t: any) => t.name);
          const tool = names.find((n) => /^(get_?job|get_?generation|generation_status|task_status|get_?task|creation_status)$/.test(n));
          if (tool) {
            const out = await mcpCall(srv.id, tool, { job_id: id, id, task_id: id });
            const keyed = [findKey(out, /^(downloadUrl|download_url|outputUrl|output_url)$/)].filter((u) => typeof u === "string" && /^https:/.test(u));
            const scanned = [...JSON.stringify(payloads(out)).matchAll(MEDIA_URL)].map((m) => m[0]);
            const found = [...keyed, ...scanned].find((u) => publicHttps(String(u).replace(/\\u0026/g, "&")));
            if (found) viaMcp = String(found).replace(/\\u0026/g, "&");
          }
        } catch { /* fall back to opening the link as it is */ }
      }
    }
    if (viaMcp) {
      try {
        const kept = await mirrorRef(sb, viaMcp, String(req.body?.project_id || ""), /\.(mp4|mov|webm)(\?|$)/i.test(viaMcp) ? "video" : "image");
        return res.json({ url: kept, kind: /\.(mp4|mov|webm)(\?|$)/i.test(kept) ? "video" : "image", from_page: false, via_mcp: true });
      } catch (e: any) {
        return res.status(422).json({ error: `Got the file from your signed-in connector, but couldn't save it: ${e.message}` });
      }
    }
    const UA = { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36", accept: "text/html,image/*,video/*;q=0.9,*/*;q=0.8" };
    const MAX = 48 * 1024 * 1024;
    const isMedia = (t: string) => /^(image|video)\//i.test(t);
    try {
      let mediaUrl: URL = start;
      let r = await fetch(start, { redirect: "follow", headers: UA, signal: AbortSignal.timeout(20000) });
      if (!r.ok) return res.status(422).json({ error: `That link answered ${r.status}. If it needs a sign-in, download the file and use Upload instead.` });
      let type = (r.headers.get("content-type") || "").split(";")[0].trim();
      if (!isMedia(type)) {
        const html = (await r.text()).slice(0, 600_000);
        const meta = (prop: string) =>
          html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']+)["']`, "i"))?.[1] ||
          html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']${prop}["']`, "i"))?.[1];
        const found = meta("og:video:secure_url") || meta("og:video:url") || meta("og:video") || meta("og:image:secure_url") || meta("og:image") || meta("twitter:image") || meta("twitter:image:src")
          || html.match(/<link[^>]+rel=["']image_src["'][^>]*href=["']([^"']+)["']/i)?.[1];
        const next = found ? publicHttps(new URL(found.replace(/&amp;/g, "&"), r.url || start).toString()) : null;
        if (!next) return res.status(422).json({ error: "That page doesn't share its image publicly (it may need a sign-in). Download the file from it and use Upload instead." });
        mediaUrl = next;
        r = await fetch(next, { redirect: "follow", headers: UA, signal: AbortSignal.timeout(30000) });
        type = (r.headers.get("content-type") || "").split(";")[0].trim();
        if (!r.ok || !isMedia(type)) return res.status(422).json({ error: "Found the page, but its image couldn't be read. Download it and use Upload instead." });
      }
      const len = Number(r.headers.get("content-length") || 0);
      if (len > MAX) return res.status(413).json({ error: "That file is over 48 MB — upload a smaller copy." });
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > MAX) return res.status(413).json({ error: "That file is over 48 MB — upload a smaller copy." });
      const video = /^video\//i.test(type);
      const ext = (type.split("/")[1] || (video ? "mp4" : "png")).replace("jpeg", "jpg").replace("quicktime", "mov").replace(/[^a-z0-9]/gi, "").slice(0, 5) || "bin";
      const pid = String(req.body?.project_id || "misc").replace(/[^\w-]/g, "").slice(0, 40) || "misc";
      // target "review": the private client-review bucket (Creative Hub / portal), images only.
      const review = req.body?.target === "review" && !video && /^image\/(jpeg|png|webp|gif|avif)$/i.test(type) && buf.length <= 25 * 1024 * 1024;
      const bucket = review ? "studio-review" : video ? "videos" : "images";
      const path = review ? `${pid}/${randomUUID()}.${ext}` : `studio-results/${pid}/${randomUUID()}.${ext}`;
      const { error } = await sb.storage.from(bucket).upload(path, buf, { contentType: type, upsert: false });
      if (error) return res.status(502).json({ error: `Couldn't store it: ${error.message}` });
      const url = review ? `storage://studio-review/${path}` : sb.storage.from(bucket).getPublicUrl(path).data.publicUrl;
      res.json({ url, kind: video ? "video" : "image", source: mediaUrl.toString(), from_page: mediaUrl.toString() !== start.toString() });
    } catch (e: any) {
      res.status(502).json({ error: e?.name === "TimeoutError" ? "That link took too long to answer." : e.message || "Couldn't read that link." });
    }
  });

  // Download a generated file through the server when the CDN blocks cross-origin reads. Streams the body.
  app.post("/api/studio-os/media/download", async (req: Request, res: Response) => {
    if (!(await verifyCronOrOwnerAuth(req))) return res.status(401).json({ error: "Unauthorized." });
    let u: URL;
    try { u = new URL(String(req.body?.url || "")); } catch { return res.status(400).json({ error: "Bad url." }); }
    const host = u.hostname.toLowerCase();
    if (u.protocol !== "https:" || /^(localhost|.*\.local|.*\.internal)$/.test(host) || /^[\d.]+$/.test(host) || host.includes(":")) return res.status(400).json({ error: "Only public https media links." });
    try {
      const up = await fetch(u, { redirect: "follow" });
      const type = up.headers.get("content-type") || "";
      if (!up.ok || !up.body) return res.status(502).json({ error: `Upstream ${up.status}` });
      if (!/^(image|video)\//i.test(type) && !/octet-stream/i.test(type)) return res.status(415).json({ error: "Not an image or video." });
      const name = (u.pathname.split("/").pop() || "studio-media").replace(/[^\w.\-]+/g, "_").slice(0, 100);
      res.setHeader("Content-Type", type || "application/octet-stream");
      res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
      const len = up.headers.get("content-length"); if (len) res.setHeader("Content-Length", len);
      const { Readable } = await import("node:stream");
      Readable.fromWeb(up.body as any).pipe(res);
    } catch (e: any) {
      if (!res.headersSent) res.status(502).json({ error: e.message || "Download failed." });
    }
  });

  // Let go of a run, and stop it at the engine where the engine allows that. "resume" looks again for a run that was let go of.
  app.post("/api/studio-os/prompts/cancel", async (req: Request, res: Response) => {
    if (!(await verifyCronOrOwnerAuth(req))) return res.status(401).json({ error: "Unauthorized." });
    const sb = getServiceSupabase();
    if (!sb) return res.status(503).json({ error: "Not configured." });
    try { res.json(await cancelPrompt(sb, String(req.body?.prompt_id || ""), req.body?.resume === true)); }
    catch (e: any) { res.status(e.status || 502).json({ error: e.message || "Couldn't cancel this run." }); }
  });

  app.post("/api/studio-os/prompts/poll", async (req: Request, res: Response) => {
    if (!(await verifyCronOrOwnerAuth(req))) return res.status(401).json({ error: "Unauthorized." });
    const sb = getServiceSupabase();
    if (!sb) return res.status(503).json({ error: "Not configured." });
    try { res.json(await pollPrompt(sb, String(req.body?.prompt_id || ""), req.body?.wait === true)); }
    catch (e: any) { res.status(e.status || 502).json({ error: e.message, generation: e.generation || null }); }
  });
}

export async function cancelPrompt(sb: any, promptId: string, resume = false, call = engineCall): Promise<{ generation: any; results?: any[] }> {
  const read = async () => (await sb.from("studio_prompts").select("id,status,results,generation").eq("id", promptId).maybeSingle()).data;
  let p = await read();
  if (!p) throw Object.assign(new Error("Prompt not found."), { status: 404 });
  if (resume) {
    if (!canResume(p.generation)) throw Object.assign(new Error("There is nothing to bring back for this run."), { status: 409 });
    const { cancel: _gone, ...g } = p.generation;
    const generation = { ...g, status: "queued", finalizing_since: null, updated_at: new Date().toISOString() };
    await sb.from("studio_prompts").update({ generation, status: "generating" }).eq("id", p.id).eq("generation->>updated_at", p.generation.updated_at);
    return pollPrompt(sb, p.id, false).catch(() => ({ generation }));
  }
  // It may have finished a moment ago: then the file is kept and nothing is cancelled.
  if (isLive(p.generation) && p.generation.job_ids?.length) { await pollPrompt(sb, p.id, false).catch(() => null); p = await read(); }
  let how: { stopped: boolean; note: string } | null = null;
  for (let turn = 0; turn < 4; turn++) {
    const g = p.generation;
    if (!isLive(g)) return { generation: g || null, results: g?.status === "completed" ? p.results || [] : undefined };
    how = how?.stopped ? how : await stopAtEngine(g, (tool, args) => call(g.server_id, tool, args));
    const generation = cancelled(g, how);
    let q = sb.from("studio_prompts").update({ generation, ...(p.status === "generating" ? { status: p.results?.length ? "generated" : "ready" } : {}) }).eq("id", p.id);
    if (g.updated_at) q = q.eq("generation->>updated_at", g.updated_at);
    const { data: wrote } = await q.select("id");
    if (wrote?.length) return { generation };
    p = await read(); // a status check wrote in between
  }
  throw Object.assign(new Error("This run is changing right now. Try again."), { status: 409 });
}

/** Ask the engine how a prompt's run is going and save the answer. Free: checking never starts or charges anything. */
export async function pollPrompt(sb: any, promptId: string, wait: boolean): Promise<{ generation: any; results?: any[]; waited?: boolean; superseded?: boolean }> {
    const { data: p } = await sb.from("studio_prompts").select("id,kind,status,results,generation,project_id").eq("id", promptId).maybeSingle();
    let g = p?.generation;
    // Recover a submit that was marked failed only because the job id came back in prose (Magnific):
    // the ids are in the error text, so pick them up and track the real job — no new generation, no credits.
    if (p && g?.status === "failed" && !g.job_ids?.length && /no job id came back/i.test(g.error || "")) {
      const ids = idsFromText(String(g.error));
      if (ids.length) {
        g = { ...g, status: "queued", job_ids: ids, error: null, recovered: true, updated_at: new Date().toISOString() };
        await sb.from("studio_prompts").update({ generation: g, status: "generating" }).eq("id", p.id);
      }
    }
    // Cut off while sending (a server restart): nobody will ever answer this one, so say so instead of waiting for ever.
    if (p && sendCutOff(g)) {
      const next = { ...g, status: "failed", percent: null, error: cutOffError(g.server), updated_at: new Date().toISOString() };
      let q = sb.from("studio_prompts").update({ generation: next, ...(p.status === "generating" ? { status: "ready" } : {}) }).eq("id", p.id);
      if (g.updated_at) q = q.eq("generation->>updated_at", g.updated_at);
      const { data: wrote } = await q.select("id");
      if (wrote?.length) return { generation: next };
      return { generation: (await sb.from("studio_prompts").select("generation").eq("id", p.id).maybeSingle()).data?.generation || null };
    }
    if (!p || !g?.job_ids?.length) return { generation: g || null };
    if (!/^(queued|processing|submitting|finalizing)$/.test(g.status)) return { generation: g, results: g.status === "completed" ? p.results || [] : undefined };
    // With wait, providers that can hold the line answer the moment the job ends instead of on our next look.
    const hold = wait ? 8 : 0;
    let waited = false;
    try {
      if (/descript/i.test(g.server || "")) {
        const out = await mcpCall(g.server_id, "wait_for_job", { job_id: g.job_ids[0], wait_seconds: 0 });
        const state = String(findKey(out, /^job_state$/) || "").toLowerCase();
        const rstatus = String(findKey(out, /^status$/) || "").toLowerCase();
        const label = findKey(out, /^label$/);
        const projectUrl = findKey(out, /^project_url$/) || g.project_url || null;
        const stamp = new Date().toISOString();
        const dpct = toPct(findKey(out, PCT_KEY)) ?? (label ? pctInText(String(label)) : undefined);
        // Two phases (edit, then export): map each onto half the bar so it never runs backwards.
        const span = g.phase === "publish" ? [50, 100] : p.kind === "video" ? [0, 50] : [0, 100];
        const percent = dpct != null ? Math.max(g.percent || 0, Math.round(span[0] + (dpct / 100) * (span[1] - span[0]))) : g.percent ?? null;
        let next: any = { ...g, project_url: projectUrl, progress: label || g.progress || null, percent, percent_live: dpct != null || !!g.percent_live, updated_at: stamp };
        const update: Record<string, unknown> = {};
        if (state === "cancelled" || (state === "stopped" && /error|fail/.test(rstatus))) {
          next = { ...next, status: "failed", error: findKey(out, /^(error|message|reason)$/) || (state === "cancelled" ? "The Descript job was cancelled." : "Agent Underlord couldn't finish this.") };
          update.status = "ready";
        } else if (state === "stopped") {
          if (g.phase === "publish") {
            const url = findKey(out, /^download_url$/);
            const share = findKey(out, /^share_url$/);
            next = { ...next, status: "completed", share_url: share };
            if (url) {
              update.results = [...(p.results || []), { url, kind: "video", note: `Descript · ${g.params?.model || "auto"}`, at: stamp }].slice(-24);
              next.previews = [url];
            }
            update.status = "generated";
          } else if (p.kind === "video" && g.project_id) {
            // Underlord finished — publish so the video file comes back to Studio OS.
            const pub = await mcpCall(g.server_id, "publish_project", { project_id: g.project_id, media_type: "Video", access_level: "unlisted" });
            const pubJob = findKey(pub, /^job_id$/) || findJobIds(pub)[0];
            next = pubJob ? { ...next, status: "processing", phase: "publish", job_ids: [pubJob], progress: "Exporting the video" } : { ...next, status: "completed" };
            if (!pubJob) update.status = "generated";
          } else {
            next = { ...next, status: "completed" };
            update.status = "generated";
          }
        } else next = { ...next, status: state === "running" ? "processing" : "queued" };
        update.generation = next;
        const { data: wrote } = await sb.from("studio_prompts").update(update).eq("id", p.id).eq("generation->>updated_at", g.updated_at).select("id");
        if (!wrote?.length) return { generation: (await sb.from("studio_prompts").select("generation").eq("id", p.id).maybeSingle()).data?.generation || null, superseded: true };
        return { generation: next, results: (update.results as any) || undefined };
      }
      const isHf = /higgsfield/i.test(g.server || "");
      const isPv = /pixverse/i.test(g.server || "");
      let jobs: Job[];
      let fuserCharge: number | undefined;
      if (g.tool === "run_start" && g.canvas_id && g.node_id) {
        waited = hold > 0;
        const job = fuserRunJob(await mcpCall(g.server_id,"run_get",{canvasId:g.canvas_id,runId:g.job_ids[0],waitSeconds:Math.min(10,hold)}),g.job_ids[0],g.node_id);
        fuserCharge = job.credits;
        jobs = [job];
      } else if (isRunway({ name: g.server })) {
        // get_task takes only { id } (additionalProperties: false)
        jobs = await Promise.all(g.job_ids.map(async (id: string) => runwayTask(await mcpCall(g.server_id, "get_task", { id }), id, payloads, textOf, MEDIA_URL) as Job));
      } else if (isPv) {
        const type = g.tool === "create_image" ? "image" : "video";
        waited = hold > 0;
        jobs = await Promise.all(g.job_ids.map(async (id: string) => {
          const out = await mcpCall(g.server_id, "generation_status", { type, id, wait_seconds: hold });
          const raw = String(findKey(out, /^(status|state|task_status)$/) || "").toLowerCase();
          const status = /complet|success|succeed|done|finish/.test(raw) ? "completed" : /fail|error|reject|moderat|nsfw|cancel/.test(raw) ? "failed" : /queue|pending|wait/.test(raw) ? "queued" : "processing";
          return { job_id: id, status, urls: [...new Set([...JSON.stringify(payloads(out)).matchAll(MEDIA_URL)].map((m) => m[0]))], error: status === "failed" ? (findKey(out, /^(error|message|reason|fail_reason)$/) || raw) : undefined, pct: toPct(findKey(out, PCT_KEY)) ?? (status === "processing" ? pctInText(textOf(out)) : undefined) };
        }));
      } else {
        let out: any;
        if (isHf) { waited = hold > 0; out = await mcpCall(g.server_id, "jobs_wait", { jobs: g.job_ids.map((job_id: string, index: number) => ({ index, job_id })), timeout_seconds: hold }); }
        else {
          const names: string[] = ((await mcpCall(g.server_id, "tools/list", {}))?.tools || []).map((t: any) => t.name);
          waited = hold > 0 && names.includes("creations_wait");
          out = names.includes("creations_wait") // Magnific
            ? await mcpCall(g.server_id, "creations_wait", { creationIdentifiers: g.job_ids.slice(0, 8), timeoutSeconds: hold })
            : await mcpCall(g.server_id, names.find((n) => /^(task_status|generation_status|get_?task|get_?job|get_?generation)/.test(n)) || "get_status", { job_id: g.job_ids[0], task_id: g.job_ids[0], id: g.job_ids[0] });
        }
        jobs = parseJobs(out, g.job_ids);
      }
      const previews = [...new Set([...(g.previews || []), ...jobs.flatMap((j) => j.urls)])].slice(0, 12);
      const sum = summarizeJobs(g, jobs, previews.length);
      const status = sum.status;
      const next = { ...g, status, previews, jobs, percent: sum.percent, percent_live: sum.percent_live, error: sum.error, finalizing_since: sum.finalizing_since ?? null, updated_at: new Date().toISOString() };
      const update: Record<string, unknown> = { generation: next };
      if (status === "completed" && (/kreator|runway/i.test(g.server || "") || g.tool === "run_start")) {
        const kept = await Promise.all(previews.map((u) => mirrorRef(sb, u, p.project_id, p.kind === "image" ? "image" : "video").catch(() => u)));
        previews.splice(0, previews.length, ...kept);
        next.previews = previews;
      }
      if (status === "completed") {
        update.status = "generated";
        // Each result carries what made it: engine and model now, the measured credits a moment later.
        const have = new Set((p.results || []).map((r: any) => r.url));
        const add = previews.filter((u) => !have.has(u)).map((url) => ({ url, kind: g.tool === "run_start" ? p.kind : /\.(mp4|mov|webm|m3u8)/i.test(url) ? "video" : "image", note: `${g.server} · ${g.params?.model || ""}`.trim(), at: new Date().toISOString() }));
        if (fuserCharge != null) (next as any).credits_used = fuserCharge;
        const meta = { tool: g.server || undefined, model: g.model_id || g.params?.model || undefined, ...(fuserCharge != null ? { credits:fuserCharge } : {}) };
        update.results = [...(p.results || []), ...add.map((r: any) => ({ ...r, ...meta }))].slice(-24);
      } else if (status === "failed") update.status = "ready";
      // Save the finished file first: every open screen gets it at once, and the credit check can't hold it back.
      let q = sb.from("studio_prompts").update(update).eq("id", p.id);
      if (g.updated_at) q = q.eq("generation->>updated_at", g.updated_at);
      const { data: wrote } = await q.select("id");
      if (g.updated_at && !wrote?.length) {
        const { data: cur } = await sb.from("studio_prompts").select("generation,results").eq("id", p.id).maybeSingle();
        return { generation: cur?.generation || null, results: cur?.generation?.status === "completed" ? cur?.results : undefined, superseded: true, waited };
      }
      if (status === "completed") {
        try {
          // Measure what it actually cost (balance before − after) and remember the per-second rate for estimates.
          if (g.balance_before != null) {
            const after = creditTotal(await mcpCall(g.server_id, g.balance_tool || "account", {}).catch(() => null));
            const used = after != null ? Math.round((g.balance_before - after) * 100) / 100 : null;
            if (used != null && used > 0) {
              (next as any).credits_used = used;
              const prm = g.params?.params || g.params || {};
              const secs = parseInt(String(prm.duration ?? ""), 10) || 0;
              const model = g.model_id || prm.model;
              if (model && !g.free) { // Unlimited/Relax runs don't teach the credit rate
                const { data: row } = await sb.from("studio_mcp_models").select("credits_per_second,notes").eq("server_id", g.server_id).eq("model_id", model).maybeSingle();
                if (row) {
                  const image = p.kind === "image";
                  const key = String(g.quality || prm.quality || prm.resolution || "default");
                  const n = Math.max(1, Number(prm.count || prm.batch_size || prm.num_images) || 1);
                  const rate = image ? Math.round((used / n) * 100) / 100 : secs ? Math.round((used / secs) * 100) / 100 : null;
                  if (rate) await sb.from("studio_mcp_models").update({ credits_per_second: { ...(row.credits_per_second || {}), [key]: rate }, notes: `${image ? "Credits per image" : "Credits/s"} measured from a real generation.` }).eq("server_id", g.server_id).eq("model_id", model);
                }
              }
            }
          }
          if ((next as any).credits_used != null) {
            const { data: cur } = await sb.from("studio_prompts").select("updated_at,generation,results").eq("id", p.id).maybeSingle();
            // Only if nothing else touched the prompt in between.
            if (cur?.generation?.updated_at === next.updated_at) {
              const mine = new Set(previews);
              const withCredits = (cur.results || []).map((r: any) => (mine.has(r.url) ? { ...r, credits: (next as any).credits_used } : r));
              const { data: done } = await sb.from("studio_prompts").update({ generation: next, results: withCredits }).eq("id", p.id).eq("updated_at", cur.updated_at).select("id");
              if (done?.length) update.results = withCredits;
            }
          }
        } catch { /* the file is saved; the credit figure is extra */ }
      }
      return { generation: next, results: (update.results as any) || undefined, waited };
    } catch (e: any) {
      throw Object.assign(new Error(e.message || "Couldn't read status."), { status: e.status || 502, generation: g });
    }
}

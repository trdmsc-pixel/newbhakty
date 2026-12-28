/**
 * Edit Suite.
 *
 * For the owner, signed in:
 *   GET  /api/studio-os/edit-suite?project=&episode=     Macs, folders, edits, versions and notes of one episode
 *   GET  /api/studio-os/edit-suite/files?project=&episode=  what is in the Drive folders now
 *   GET  /api/studio-os/edit-suite/library?project=      everything made in Workspace for a project, with its group
 *   GET  /api/studio-os/edit-suite/saves?project=        which of it is in Drive, on its way, or failed
 *   GET  /api/studio-os/edit-suite/auto                   is auto save on, and does it need a Google account
 *   GET  /api/studio-os/edit-suite/words?version=        the captions of one version
 *   POST /api/studio-os/edit-suite/:what                 { … }  folders, add, file-delete, shot, save, start, answer, stop, again, tell, next, note, note-change, pair, unpair
 *   POST …/nova-call, …/move                              call Nova again, or give a waiting edit to another editor or place
 *   GET  /api/studio-os/edit-suite/media/:key            the small preview, for the player. The key names one version and ends by itself.
 *
 * For the helper on the Mac, with its own key: POST /api/edit-helper/…  (see `helper` below).
 * The helper gets one job, its files and an address for each result. It never gets a key to Drive.
 */
import type { Express, Request, Response } from "express";
import crypto from "node:crypto";
import fs from "node:fs";
import { extractBearerToken, verifyOwnerJwt } from "../studioOsRoutes.js";
import { signState, verifyState } from "../phase3/gmail.js";
import { accessToken } from "../phase9/drive.js";
import { locate, mimeOf } from "../files/store.js";
import * as room from "./space.js";
import * as nova from "./nova.js";
import { arrived, uploadLink } from "./deliver.js";
import { ownFile } from "../../src/lib/fileUrls.js";
import type { Tx } from "../mysql/store.js";
import * as jobs from "./jobs.js";
import { CAPTIONS, EDITORS, F, hash, hindrance, J, M, N, newCode, No, order, SHAPES, slugOf, U, V, work, type Job, type Kind, type Mac, type Options, type Sent, type SourceFile } from "./jobs.js";
import * as shelf from "./media.js";
import { verifyCronOrOwnerAuth } from "../studioOsRoutes.js";
import { bring, details, find, ID, list, make, pass, plain, PARTS, point, remove, stillOpen, uploadAddress, type Folder, type Part } from "./folders.js";

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const uuid = (v: unknown): string => { if (typeof v !== "string" || !UUID.test(v)) throw new No(400, "Something is missing in this request."); return v; };
const episodeOf = (v: unknown) => { const n = Number(v || 0); if (!Number.isInteger(n) || n < 0 || n > 999) throw new No(400, "Unknown episode."); return n; };
const words = (v: unknown, max: number) => String(v ?? "").replace(/\u0000/g, "").trim().slice(0, max);
const some = (v: unknown, from: string[]) => [...new Set(Array.isArray(v) ? v : [])].filter((x) => from.includes(x));
const editorOf = (v: unknown) => { if (!EDITORS.includes(v as string)) throw new No(400, "This editor is not here yet."); return v as string; };
const PIECE = 4 * 1024 * 1024, HELPER_PIECE = 32 * 1024 * 1024;

const answer = (res: Response, e: any, helper = false) => {
  if (res.headersSent) return void res.destroy();
  if (e instanceof No) return void res.status(e.status).json({ error: e.message });
  console.error("Edit Suite:", String(e?.message || e).slice(0, 300));
  // The helper reads 409 as "another run has this job", so trouble with Google must reach it as "try again".
  if (helper) return void res.status(503).json({ error: "Studio OS is busy. Try again." });
  res.status(e?.status >= 400 && e.status < 500 ? e.status : 500).json({ error: e?.status ? String(e.message).slice(0, 300) : "This did not work. Please try again." });
};

/* ---------- the owner ---------- */
async function place(tx: Tx, project: string, episode: number) {
  const p = await tx.one("SELECT p.id, p.code, p.title, c.name client FROM studio_projects p LEFT JOIN studio_clients c ON c.id=p.client_id WHERE p.id=?", project);
  if (!p) throw new No(404, "This project is not here any more.");
  const code = String(p.code || p.title), n = String(episode).padStart(2, "0");
  return { title: episode ? `${p.title}, Episode ${n}` : String(p.title), slug: slugOf(episode ? `${code} E${n}` : code), names: [String(p.client || "Studio"), String(p.title), episode ? `Episode ${n}` : "Whole project"] };
}
const media = (id: string) => `/api/studio-os/edit-suite/media/${signState({ v: id }, 12 * 60)}`;
const links = new Map<string, { at: number; url: string }>();
/** The same address for an hour, so the player does not start again at every look. */
const mediaLink = (id: string) => { const old = links.get(id); if (old && Date.now() - old.at < 36e5) return old.url; if (links.size > 500) links.clear(); const url = media(id); links.set(id, { at: Date.now(), url }); return url; };

const macSeen = (m: Mac) => ({ id: m.id, name: m.name || "Mac", online: Date.now() - Date.parse(m.last_seen || "") < jobs.ONLINE_MS, last_seen: m.last_seen, free_bytes: m.free_bytes, power: m.power, ais: m.ais || {}, helper_version: m.helper_version });
/** Seconds each step usually takes, per editor: the middle of its last finished edits. */
async function usualOf(tx: Tx) {
  const past = (await tx.rows(J, "WHERE t.status='ready' ORDER BY t.finished_at DESC LIMIT 30")) as Job[], out: Record<string, Record<string, number>> = {};
  for (const e of new Set(past.map((j) => j.editor))) for (const k of Object.keys(jobs.STAGES)) {
    const s = past.filter((j) => j.editor === e).slice(0, 9).map((j) => j.steps?.[k]).filter((x) => x?.from && x.to).map((x) => (Date.parse(x!.to!) - Date.parse(x!.from)) / 1000).filter((n) => n >= 0).sort((a, b) => a - b);
    if (s.length) (out[e] ||= {})[k] = Math.max(1, Math.round(s[Math.floor(s.length / 2)]));
  }
  return out;
}
/** Every edit under way, in any project, and those that ended within the last hour. */
const current = () => work(async (tx) => {
  const list = (await tx.rows(J, "WHERE t.status NOT IN ('ready','failed','cancelled') OR (t.status IN ('ready','failed') AND t.finished_at > UTC_TIMESTAMP(6) - INTERVAL 1 HOUR) ORDER BY t.created_at LIMIT 12")) as Job[];
  if (!list.length) return { now: new Date().toISOString(), jobs: [], usual: {} };
  const macs = (await tx.rows(M, "WHERE t.revoked_at IS NULL LIMIT 20")) as Mac[], sides = await nova.sides(tx, list.filter((j) => jobs.isCalled(j.editor)).map((j) => j.id));
  return { now: new Date().toISOString(), usual: await usualOf(tx), jobs: list.map((j) => {
    const m = macs.find((x) => x.id === j.mac_id), mac = m && macSeen(m);
    return { id: j.id, project_id: j.project_id, episode: j.episode, number: j.number, editor: j.editor, status: j.status, stage: j.stage, done: j.done, total: j.total, steps: j.steps, plan_answer: j.plan_answer, error: j.error, finished_at: j.finished_at,
      place: nova.shown(j, sides.find((n) => n.id === j.id))?.place || null, mac: mac?.name || null, away: Boolean(mac && !mac.online) };
  }) };
});
async function overview(project: string, episode: number) {
  const [link, gem, seen] = await Promise.all([nova.connected(), nova.gemini(), work(async (tx) => {
    const macs = (await tx.rows(M, "WHERE t.revoked_at IS NULL AND t.token_hash IS NOT NULL ORDER BY t.last_seen DESC LIMIT 10")) as Mac[];
    const folder = (await tx.row(F, "WHERE t.project_id=? AND t.episode=?", project, episode)) as Folder | null;
    const list = (await tx.rows(J, "WHERE t.project_id=? AND t.episode=? ORDER BY t.created_at DESC LIMIT 40", project, episode)) as Job[];
    const versions = await tx.rows(V, "WHERE t.project_id=? AND t.episode=? ORDER BY t.number DESC, t.created_at LIMIT 200", project, episode);
    const notes = list.length ? await tx.rows(N, `WHERE t.job_id IN (${list.map(() => "?").join(",")}) ORDER BY t.at_seconds, t.created_at`, ...list.map((j) => j.id)) : [];
    const elsewhere = Number(await tx.num("SELECT COUNT(*) FROM studio_edit_jobs WHERE status NOT IN ('ready','failed','cancelled') AND editor NOT IN ('nova','gemini') AND NOT (project_id=? AND episode=?)", project, episode));
    const usage = macs.length ? await tx.rows(U, `WHERE t.id IN (${macs.map(() => "?").join(",")})`, ...macs.map((m) => m.id)) : [];
    const sides = await nova.sides(tx, list.filter((j) => jobs.isCalled(j.editor)).map((j) => j.id));
    return { usual: list.some((j) => !["ready", "failed", "cancelled"].includes(j.status)) ? await usualOf(tx) : {}, macs, folder, list, versions, notes, elsewhere, usage, sides };
  })]);
  const best = seen.macs.map((m) => ({ ...macSeen(m), usage: { claude: seen.usage.find((u) => u.id === m.id)?.claude || null } }));
  return {
    now: new Date().toISOString(), usual: seen.usual, macs: best, nova: link, gemini: gem, queue_elsewhere: seen.elsewhere,
    folder: seen.folder && { account_id: seen.folder.account_id, folder_id: seen.folder.folder_id, parts: seen.folder.parts },
    jobs: seen.list.map((j) => ({ id: j.id, number: j.number, base_id: j.base_id, title: j.title, brief: j.brief, options: j.options, files: j.files.map((f) => f.id), source_bytes: j.source_bytes, editor: j.editor, status: j.status, stage: j.stage, done: j.done, total: j.total, message: j.message, steps: j.steps,
      plan: j.plan, plan_answer: j.plan_answer, plan_round: j.plan_round, mac_id: j.mac_id, waits_for: j.waits_for, error: j.error, tell_start: j.tell_start, started_at: j.started_at, finished_at: j.finished_at, created_at: j.created_at, nova: nova.shown(j, seen.sides.find((n) => n.id === j.id)) })),
    versions: seen.versions.map((v) => ({ id: v.id, job_id: v.job_id, number: v.number, kind: v.kind, name: v.name, language: v.language, shape: v.shape, drive_file_id: v.drive_file_id, size: v.size, seconds: v.seconds, checks: v.checks, preview: v.preview_file_id ? mediaLink(v.id) : null })),
    notes: seen.notes.map((n) => ({ id: n.id, job_id: n.job_id, at: Number(n.at_seconds), text: n.text, done: Boolean(n.done) })),
  };
}
const folderOf = async (project: string, episode: number) => { const f = await find(project, episode); if (!f) throw new No(409, "Make the folders in Drive first."); return f; };
/** A file that already has a place in this list, with the size and sum Google has now. */
const source = (f: SourceFile): SourceFile => ({ id: f.id, name: f.name, folder: f.folder, size: f.size, md5: f.md5, mime: f.mime, seconds: f.seconds ?? null, width: f.width ?? null, height: f.height ?? null });
async function chosen(folder: Folder, ids: unknown) {
  const now = await list(folder);
  if (!now) throw new No(404, "The folders of this episode are no longer in Drive. Make them again.");
  const files = (Array.isArray(ids) ? now.filter((f) => ids.includes(f.id)) : now).map(source);
  if (!files.some((f) => f.folder === "raw")) throw new No(400, "Put at least one clip in Raw footage first.");
  if (files.length > 300) throw new No(400, "One edit can take 300 files at most.");
  return files;
}
function options(o: any): Options {
  const captions = some(o?.captions, CAPTIONS), shapes = some(o?.shapes, SHAPES), style = words(o?.style, 200);
  if (!shapes.length) throw new No(400, "Choose at least one shape.");
  return { captions, shapes, ...(style ? { style } : {}), ...(o?.speech === "hi" || o?.speech === "en" ? { speech: o.speech } : {}), ...(o?.premiere === true ? { premiere: true } : {}) };
}
/** Says at once when no Mac can take the job as things are. It stays in the queue all the same. */
const fits = async (j: Job) => {
  if (jobs.isCalled(j.editor)) { nova.send(j.id); return { job_id: j.id, waits_for: null }; }
  const macs = (await work((tx) => tx.rows(M, "WHERE t.revoked_at IS NULL AND t.token_hash IS NOT NULL"))) as Mac[];
  const why = macs.map((m) => hindrance(j, m));
  return { job_id: j.id, waits_for: macs.length && why.every(Boolean) ? why[0] : null };
};

const PLAYS = /^(video|audio|image)\/(?!svg)[\w.+-]+$/;
const OWNER: Record<string, (b: any) => Promise<unknown>> = {
  /** An address that shows one picture, clip or sound from Drive to this owner. It names that one file and ends by itself. */
  async play(b) {
    const account = uuid(b.account_id), file = String(b.file_id || "");
    if (!/^[\w-]{5,200}$/.test(file)) throw new No(400, "This is not a Drive file.");
    const d: any = await details(account, file), mime = String(d?.mimeType || "");
    if (!PLAYS.test(mime)) throw new No(400, "This type of file has no preview here.");
    if (!Number(d.size)) throw new No(404, "This file is empty.");
    // Browsers judge a camera file by its name first; the pictures inside are usually the same as in an MP4.
    return { url: `/api/studio-os/edit-suite/media/${signState({ d: file, a: account, m: mime === "video/quicktime" ? "video/mp4" : mime, z: Number(d.size) }, 12 * 60)}` };
  },
  async folders(b) {
    const project = uuid(b.project_id), episode = episodeOf(b.episode), p = await work((tx) => place(tx, project, episode));
    const account = uuid(b.account_id), f = await make({ account, project, episode, names: p.names.slice(2), under: await shelf.projectFolder(account, project) });
    return { folder_id: f.folder_id };
  },
  /** Workspace media to Drive: chosen files or the whole project, to its media folders or into an episode's editing folders. */
  save: (b) => {
    const part = (b.part || "media") as shelf.Place, urls = b.urls === undefined ? undefined : (Array.isArray(b.urls) ? b.urls : []).map(String).slice(0, 500);
    if (!["media", "raw", "assets", "references"].includes(part) || (urls && !urls.length) || (!urls && part !== "media")) throw new No(400, "Choose a file first.");
    return shelf.save({ project: uuid(b.project_id), urls, part, episode: episodeOf(b.episode), account: b.account_id ? uuid(b.account_id) : undefined });
  },
  /** Compares Workspace originals with their Drive copies. Removes nothing. */
  "space-check": (b) => room.check(b.fresh === true),
  /** Removes originals from Hostinger that were just checked. */
  "space-free": (b) => { const k = (["pictures", "videos"] as const).filter((x) => b.kinds?.includes?.(x)); if (!k.length || b.sure !== true) throw new No(400, "Choose what to remove."); return room.free(k); },
  /** Switches auto save on or off for every project, and says which Google account new projects use. */
  auto: (b) => { if (typeof b.on !== "boolean") throw new No(400, "Say on or off."); return shelf.setAuto({ on: b.on, account: b.account_id ? uuid(b.account_id) : undefined }); },
  /** A file that is already in Drive: a shortcut to it, so nothing is copied. */
  async add(b) {
    const f = await folderOf(uuid(b.project_id), episodeOf(b.episode)), part = b.part as Part;
    if (!["raw", "assets", "references"].includes(part) || !ID.test(String(b.file_id))) throw new No(400, "Choose a file first.");
    const d = await details(f.account_id, String(b.file_id)).catch((e) => { if (e.status === 404) throw new No(404, "The Google account of these folders cannot open that file. Choose it from the same account."); throw e; });
    if (!Number(d?.size)) throw new No(400, "This is not a file that can be used in an edit.");
    await point(f, part, d.id, d.name);
    return {};
  },
  /** Deletes a file that lies in one of the three editing folders. It stays in Drive's bin for 30 days. */
  async "file-delete"(b) {
    const f = await folderOf(uuid(b.project_id), episodeOf(b.episode)), part = b.part, id = String(b.file_id);
    if (!["raw", "assets", "references"].includes(part) || !ID.test(id)) throw new No(400, "Choose a file first.");
    const now = await list(f), linked = now?.find((x) => x.id === id && x.folder === part)?.linked;
    const busy = !linked && (await work((tx) => tx.rows(J, "WHERE t.account_id=? AND t.status NOT IN ('ready','failed','cancelled')", f.account_id)) as unknown as Job[]).find((j) => j.files.some((x) => x.id === id));
    if (busy) throw new No(409, `The edit under way needs this file (version ${busy.number}). Stop the edit first, or wait until it is ready.`);
    return remove(f, part, id);
  },
  async shot(b) {
    const project = uuid(b.project_id), f = await folderOf(project, episodeOf(b.episode));
    const a = await work((tx) => tx.one("SELECT a.name, v.url FROM studio_assets a JOIN studio_asset_versions v ON v.id=a.approved_version_id WHERE a.id=? AND a.project_id=? AND a.archived_at IS NULL", uuid(b.asset_id), project));
    if (!a?.url) throw new No(404, "This shot is not approved any more.");
    const kept = /^storage:\/\/([^/]+)\/(.+)$/.exec(String(a.url)), own = kept ? { bucket: kept[1], path: kept[2] } : ownFile(String(a.url)), here = own && (await locate(own.bucket, own.path)), end = (/\.(\w{2,5})$/.exec(String(a.url).split(/[?#]/)[0]) || [])[1];
    if (here && own) {
      const size = fs.statSync(here).size, mime = mimeOf(own.path);
      const to = await uploadAddress(f.account_id, f.parts.assets, { name: `${plain(String(a.name))}${end ? `.${end}` : ""}`, mime, size });
      const r = await fetch(to, { method: "PUT", headers: { "Content-Length": String(size), "Content-Type": mime }, body: fs.createReadStream(here) as any, duplex: "half", signal: AbortSignal.timeout(600_000) } as any);
      if (!r.ok) throw new No(502, "Google Drive did not take the shot.");
    } else {
      if (!/^https:\/\//.test(String(a.url))) throw new No(400, "This shot has no file that can be copied.");
      await bring(f, "assets", String(a.url), `${plain(String(a.name))}${end ? `.${end}` : ""}`);
    }
    return {};
  },
  async start(b) {
    const project_id = uuid(b.project_id), episode = episodeOf(b.episode), f = await folderOf(project_id, episode), brief = words(b.brief, 20000);
    if (!brief) throw new No(400, "Write what this edit should do.");
    const editor = editorOf(b.editor);
    if (jobs.isCalled(editor)) await nova.ready(editor);
    const files = await chosen(f, b.files), o = options(b.options), at = jobs.isCalled(editor) ? nova.placeFor(editor, b.place, files.reduce((n, x) => n + x.size, 0)) : null;
    const j = await work(async (tx) => { const p = await place(tx, project_id, episode), made = await order(tx, { project_id, episode, title: p.title, slug: p.slug, brief, options: o, files, account_id: f.account_id, folder_row: f.id, editor }); if (at) await nova.begin(tx, made.id, at); return made; });
    return fits(j);
  },
  async next(b) {
    if (jobs.isCalled(b.editor)) await nova.ready(String(b.editor));
    const j = await work(async (tx) => {
      const old = (await tx.get(J, uuid(b.job_id))) as Job | null;
      if (!old || old.status !== "ready") throw new No(409, "This version is not ready.");
      const notes = (await tx.rows(N, "WHERE t.job_id=? AND t.done=0 ORDER BY t.at_seconds", old.id)).map((n) => ({ at: Number(n.at_seconds), text: String(n.text) }));
      if (!notes.length) throw new No(400, "Write at least one note first.");
      const { project_id, episode, title, slug, brief, options, files, account_id, folder_row } = old, editor = b.editor === undefined ? old.editor : editorOf(b.editor);
      if (jobs.isCalled(editor) && b.editor === undefined) await nova.ready(editor);
      const at = jobs.isCalled(editor) ? nova.placeFor(editor, b.place, old.source_bytes) : null, made = await order(tx, { project_id, episode, title, slug, brief, options, files, account_id, folder_row, editor, notes, base_id: old.id });
      if (at) await nova.begin(tx, made.id, at);
      return made;
    });
    return fits(j);
  },
  async answer(b) {
    const text = words(b.note, 5000), id = uuid(b.job_id);
    if (b.decision !== "approve" && !text) throw new No(400, "Write what should change.");
    if (await work(async (tx) => { await jobs.answer(tx, id, Number(b.round), b.decision === "approve" ? "approve" : "changes", text); return nova.decided(tx, id); })) nova.send(id);
  },
  async stop(b) {
    const id = uuid(b.job_id);
    if (await work(async (tx) => { const j = await tx.row(J, "WHERE t.id=? FOR UPDATE", id); if (!j || jobs.OVER.includes(j.status)) return false; await jobs.stop(tx, id); return nova.decided(tx, id); })) nova.send(id);
  },
  async again(b) {
    const id = uuid(b.job_id), old = (await work((tx) => tx.get(J, id))) as Job | null;
    if (jobs.isCalled(old?.editor)) await nova.ready(String(old?.editor));
    return fits(await work(async (tx) => {
      const [was] = await nova.sides(tx, [id]), j = await jobs.again(tx, id);
      if (jobs.isCalled(j.editor)) await nova.begin(tx, j.id, nova.placeFor(j.editor, was?.place, j.source_bytes));
      return j;
    }));
  },
  /** Calls Nova once more for the same order. */
  "nova-call": async (b) => { const id = uuid(b.job_id), j = await work((tx) => tx.get(J, id)); await nova.ready(String(j?.editor)); await nova.callAgain(id); nova.send(id); },
  /** Another editor or another place for an edit nobody has started. */
  async move(b) { const editor = editorOf(b.editor); if (jobs.isCalled(editor)) await nova.ready(editor); return fits(await nova.move(uuid(b.job_id), editor, b.place)); },
  tell: (b) => work(async (tx) => { const j = await tx.row(J, "WHERE t.id=? FOR UPDATE", uuid(b.job_id)); if (j) await tx.change(J, j, { tell_start: b.on === true }); }),
  note: (b) => work(async (tx) => {
    const j = await tx.get(J, uuid(b.job_id)), text = words(b.text, 1000), at = Number(b.at);
    if (!j || !text || !(at >= 0 && at < 21600)) throw new No(400, "Write the note first.");
    return { id: (await tx.insert(N, { id: crypto.randomUUID(), job_id: j.id, at_seconds: Math.round(at * 10) / 10, text })).id };
  }),
  "note-change": (b) => work(async (tx) => {
    const n = await tx.row(N, "WHERE t.id=? FOR UPDATE", uuid(b.id)), text = words(b.text, 1000);
    if (!n) throw new No(404, "This note is not here any more.");
    await tx.change(N, n, { ...(typeof b.done === "boolean" ? { done: b.done } : {}), ...(text ? { text } : {}), updated_at: tx.now });
  }),
  /** One code at a time, good for 15 minutes and one Mac. Only its hash is kept. */
  pair: () => work(async (tx) => {
    const code = newCode(), pair_until = new Date(Date.now() + 15 * 60e3).toISOString();
    const open = await tx.row(M, "WHERE t.token_hash IS NULL AND t.revoked_at IS NULL FOR UPDATE");
    if (open) await tx.change(M, open, { pair_hash: hash(code), pair_until, updated_at: tx.now });
    else await tx.insert(M, { id: crypto.randomUUID(), pair_hash: hash(code), pair_until });
    return { code: `${code.slice(0, 5)}-${code.slice(5)}`, until: pair_until };
  }),
  unpair: (b) => work(async (tx) => { const m = await tx.row(M, "WHERE t.id=? FOR UPDATE", uuid(b.id)); if (m) await tx.change(M, m, { token_hash: null, revoked_at: tx.now, updated_at: tx.now }); }),
};

/** Times and words of an .srt file. */
export function readSrt(text: string) {
  const at = (s: string) => { const m = /(\d+):(\d+):(\d+)[,.](\d+)/.exec(s); return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] + +`0.${m[4]}` : NaN; };
  return text.replace(/^\uFEFF/, "").split(/\r?\n\s*\r?\n/).slice(0, 5000).flatMap((b) => {
    const l = b.trim().split(/\r?\n/), i = l.findIndex((x) => x.includes("-->"));
    if (i < 0) return [];
    const [from, to] = l[i].split("-->").map(at), words = l.slice(i + 1).join(" ").replace(/<[^>]*>/g, "").trim();
    return to > from && words ? [{ from, to, words }] : [];
  });
}

/* ---------- the helper ---------- */
async function helper(req: Request, p: string[], b: any, mac: Mac): Promise<unknown> {
  if (p[0] === "heartbeat") return work(async (tx) => jobs.heartbeat(tx, (await tx.row(M, "WHERE t.id=? FOR UPDATE", mac.id)) as Mac, b));
  if (p[0] === "claim") { const j = await work((tx) => jobs.claim(tx, mac, b)); return { job: j && jobs.forHelper(j) }; }
  if (p[0] !== "jobs" || !UUID.test(p[1] || "")) throw new No(404, "Not found.");
  const id = p[1], mine = (over: jobs.Status[] = []) => work((tx) => jobs.held(tx, mac, id, b.lease, over));
  switch (p[2]) {
    case "event": return work((tx) => jobs.event(tx, mac, id, b));
    case "plan": await work((tx) => jobs.plan(tx, mac, id, b)); return {};
    case "decision": return work((tx) => jobs.decision(tx, mac, id, b));
    case "fail": await work((tx) => jobs.fail(tx, mac, id, b)); return {};
    case "stopped": await work((tx) => jobs.stopped(tx, mac, id, b)); return {};
    /** One file of this job, through Studio OS and in pieces: a key from Google would open the whole Drive. */
    case "file": {
      const j = await mine(), f = j.files.find((x) => x.id === b.fileId);
      if (!f) throw new No(403, "This file is not part of the job.");
      await accessToken(j.account_id); // say now that Drive is signed out, not in the middle of a file
      const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim(), local = /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host);
      return { url: `${local ? "http" : "https"}://${host}/api/edit-helper/source`, headers: { "x-edit-file": signState({ j: j.id, f: f.id, l: j.lease }, 60) } };
    }
    case "upload": return uploadLink(mac, await mine(), b);
    case "complete": {
      const j = await mine(["ready"]);
      if (j.status === "ready") return {};
      const files = await arrived(j, b.files);
      await work((tx) => jobs.finish(tx, mac, id, b, files));
      return {};
    }
  }
  throw new No(404, "Not found.");
}

export function registerEditSuiteRoutes(app: Express) {
  const base = "/api/studio-os/edit-suite";
  const owner = (work: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
    try {
      if (!(await verifyOwnerJwt(extractBearerToken(req))).ok) return void res.status(401).json({ error: "Unauthorized." });
      res.setHeader("Cache-Control", "no-store");
      const out = await work(req, res);
      if (!res.headersSent) res.json(out ?? {});
    } catch (e) { answer(res, e); }
  };
  app.get(`${base}/media/:key`, async (req, res) => {
    try {
      const s = verifyState(String(req.params.key));
      if (s?.d && s.a && PLAYS.test(String(s.m))) return await pass(req, res, String(s.a), String(s.d), Number(s.z), String(s.m), PIECE);
      if (!s?.v) throw new No(403, "This link has ended. Open Edit Suite again.");
      const at = await work(async (tx) => { const v = await tx.get(V, uuid(s.v)), j = v && ((await tx.get(J, v.job_id)) as Job | null); return v?.preview_file_id && j ? { file: v.preview_file_id as string, account: j.account_id } : null; });
      if (!at) throw new No(404, "There is no preview.");
      const size = await sizeOf(at.account, at.file);
      await pass(req, res, at.account, at.file, size, "video/mp4", PIECE);
    } catch (e) { answer(res, e); }
  });
  app.get(base, owner((req) => overview(uuid(req.query.project), episodeOf(req.query.episode))));
  app.get(`${base}/now`, owner(() => current()));
  app.get(`${base}/files`, owner(async (req) => {
    const project = uuid(req.query.project), f = await find(project, episodeOf(req.query.episode));
    return { files: f ? await list(f) : null, gone: false, made: Boolean(f) };
  }));
  app.get(`${base}/library`, owner((req) => work((tx) => shelf.library(tx, uuid(req.query.project)))));
  app.get(`${base}/saves`, owner(async (req) => { const project = uuid(req.query.project); return { saves: await shelf.saves(project), folder: (await shelf.rootOf(project)) || null }; }));
  app.get(`${base}/auto`, owner(() => shelf.auto()));
  app.all("/api/cron/drive-auto", async (req, res) => { if (!(await verifyCronOrOwnerAuth(req))) return void res.status(401).json({ error: "Unauthorized" }); try { res.json({ ok: true, files: await shelf.autoSave() }); } catch (e: any) { console.error("Auto save:", String(e?.message || e).slice(0, 200)); res.status(500).json({ error: "Auto save did not run." }); } });
  app.get(`${base}/space`, owner(() => room.space()));
  app.all("/api/cron/drive-originals", async (req, res) => { if (!(await verifyCronOrOwnerAuth(req))) return void res.status(401).json({ error: "Unauthorized" }); try { res.json({ ok: true, ...(await room.watch()) }); } catch (e: any) { console.error("Drive originals:", String(e?.message || e).slice(0, 200)); res.status(500).json({ error: "The Drive originals were not looked at." }); } });
  app.all("/api/cron/nova-events", async (req, res) => { if (!(await verifyCronOrOwnerAuth(req))) return void res.status(401).json({ error: "Unauthorized" }); try { res.json({ ok: true, sent: await nova.tick() }); } catch (e: any) { console.error("Nova events:", String(e?.message || e).slice(0, 200)); res.status(500).json({ error: "Nova was not called." }); } });
  app.all("/api/cron/light-videos", async (req, res) => { if (!(await verifyCronOrOwnerAuth(req))) return void res.status(401).json({ error: "Unauthorized" }); try { res.json({ ok: true, ...(await room.lighten()) }); } catch (e: any) { console.error("Light videos:", String(e?.message || e).slice(0, 200)); res.status(500).json({ error: "The light copies were not made." }); } });
  app.all("/api/cron/drive-saves", async (req, res) => { if (!(await verifyCronOrOwnerAuth(req))) return void res.status(401).json({ error: "Unauthorized" }); void shelf.carryOn(); res.json({ ok: true }); });
  app.get(`${base}/words`, owner(async (req) => {
    const v = await work(async (tx) => { const x = await tx.get(V, uuid(req.query.version)), j = x && ((await tx.get(J, x.job_id)) as Job | null); return x?.kind === "subtitles" && j ? { file: x.drive_file_id as string, account: j.account_id, size: Number(x.size) } : null; });
    if (!v || v.size > 2e6) return { words: [] };
    const r = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(v.file)}?alt=media&supportsAllDrives=true`, { headers: { Authorization: `Bearer ${await accessToken(v.account)}` }, signal: AbortSignal.timeout(15_000) });
    if (!r.ok) throw new No(502, "The captions could not be read from Drive.");
    return { words: readSrt(await r.text()) };
  }));
  app.post(`${base}/:what`, owner((req) => { const what = String(req.params.what); if (!Object.hasOwn(OWNER, what)) throw new No(404, "Not found."); return OWNER[what](req.body || {}); }));

  app.get("/api/edit-order/file/:key", async (req, res) => { try { await nova.file(req, res); } catch (e) { answer(res, e); } });
  app.get("/api/edit-helper/source", async (req, res) => {
    try {
      const s = verifyState(String(req.headers["x-edit-file"] || ""));
      const token = extractBearerToken(req);
      if (!s?.j || token) throw new No(403, "This link has ended.");
      const j = (await work((tx) => tx.get(J, uuid(s.j)))) as Job | null, f = j?.files.find((x) => x.id === s.f);
      if (!j || !f || j.lease !== s.l || !jobs.live(j)) throw new No(403, "This link has ended.");
      await pass(req, res, j.account_id, f.id, f.size, "application/octet-stream", HELPER_PIECE);
    } catch (e) { answer(res, e, true); }
  });
  app.post(/^\/api\/edit-helper\/(.+)$/, async (req, res) => {
    try {
      const p = String((req.params as any)[0]).split("/"), b = req.body && typeof req.body === "object" ? req.body : {};
      res.setHeader("Cache-Control", "no-store");
      if (p[0] === "pair") return void res.json(await work((tx) => jobs.pair(tx, words(b.code, 60), words(b.name, 80), words(b.version, 20))));
      const mac = await work((tx) => jobs.macOf(tx, extractBearerToken(req)));
      if (!mac) return void res.status(401).json({ error: "This Mac is not connected to Studio OS." });
      res.json((await helper(req, p, b, mac)) ?? {});
    } catch (e) { answer(res, e, true); }
  });
}
const sizes = new Map<string, number>();
async function sizeOf(account: string, file: string) {
  const known = sizes.get(file); if (known) return known;
  const size = Number((await details(account, file))?.size || 0);
  if (!size) throw new No(404, "The preview is no longer in Drive.");
  if (sizes.size > 500) sizes.clear();
  sizes.set(file, size); return size;
}
export { PARTS };

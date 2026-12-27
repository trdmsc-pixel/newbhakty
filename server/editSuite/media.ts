/**
 * Workspace media in Google Drive.
 *
 * What was made in Workspace is copied to Client / Project / Episode, into Images (by group) and Videos.
 * Each copy is a row in studio_edit_saves, so it carries on after a restart, is made once, and a failed one says why.
 * The files in Studio OS are never changed or removed.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import { lookup } from "node:dns/promises";
import { locate, mimeOf } from "../files/store.js";
import { ownFile } from "../../src/lib/fileUrls.js";
import { groupOf, isVideo, pathOf, type Group } from "../../src/studio-os/editSuite/groups.js";
import { callbackUrl, privateIp } from "../phase9/aiFix/wakeEvents.js";
import { drive, qEsc } from "../phase9/drive.js";
import { ownerMember } from "../mysql/hooks.js";
import type { Tx } from "../mysql/store.js";
import { No, work } from "./jobs.js";
import { anywhere, details, existing, find, inside, key, make, plain, through, uploadAddress, type Folder } from "./folders.js";

export const S = "studio_edit_saves";
export type Place = "media" | "raw" | "assets" | "references";
interface Save { id: string; project_id: string; episode: number; part: Place | "folder" | "project"; source: string; account_id: string; url: string | null; name: string | null; group_name: Group | null; state: "waiting" | "looking" | "saving" | "saved" | "failed"; drive_file_id: string | null; error: string | null; tries: number; claimed_at: string | null; updated_at: string }
export interface Item { url: string; thumb: string | null; name: string; code: string; video: boolean; episode: number; group: Group; approved: boolean; at: string | null }

const mark = (s: string) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 40);
const json = (v: any) => (typeof v === "string" ? JSON.parse(v || "null") : v);

/** Everything made in Workspace for this project. One file is listed once, under its first prompt. */
export async function library(tx: Tx, project: string) {
  const p = await tx.one("SELECT p.title, p.episode_count, c.name client FROM studio_projects p LEFT JOIN studio_clients c ON c.id=p.client_id WHERE p.id=?", project);
  if (!p) throw new No(404, "This project is not here any more.");
  const prompts = await tx.rows("studio_prompts", "WHERE t.project_id=? AND t.archived_at IS NULL ORDER BY t.episode, t.position, t.created_at", project);
  const assets = await tx.ask("SELECT a.name, a.kind, a.episodes, a.status, a.source_prompt_id, v.url, v.created_at FROM studio_assets a JOIN studio_asset_versions v ON v.id=IFNULL(a.approved_version_id, a.current_version_id) WHERE a.project_id=? AND a.archived_at IS NULL AND v.archived_at IS NULL", project);
  const items = itemsOf(prompts, assets);
  const episodes = Math.max(Number(p.episode_count || 0), ...items.map((i) => i.episode), 0), series = episodes > 1;
  return { title: String(p.title), client: String(p.client || "Studio"), episodes: series ? episodes : 0, items: series ? items : items.map((i) => ({ ...i, episode: 0 })) };
}
export function itemsOf(prompts: any[], assets: any[] = []): Item[] {
  const out: Item[] = [], seen = new Set<string>(), names = new Map<string, number>();
  const add = (i: Item) => {
    if (!i.url || seen.has(i.url) || !(/^(https:|storage:)\/\//.test(i.url) || ownFile(i.url))) return;
    seen.add(i.url);
    const k = `${i.episode}/${i.group}/${i.name.toLowerCase()}`, n = (names.get(k) || 0) + 1; names.set(k, n);
    out.push(n > 1 ? { ...i, name: `${i.name} (${n})` } : i);
  };
  for (const p of prompts) {
    const results = (json(p.results) || []) as any[], tags = (json(p.tags) || []) as string[];
    results.forEach((r, i) => {
      const url = String(r?.url || ""), video = isVideo(url, r?.kind || (/\.(png|jpe?g|webp|gif|avif)(\?|$)/i.test(url) ? "image" : p.kind)), label = String(r?.label || "").trim();
      // "Take 2" says nothing alone, so the prompt's title goes before it.
      const said = label && !/^https?:|\.\w{3,4}$/i.test(label) ? label.replace(/^@/, "") : "", number = !said ? (results.length > 1 ? `take ${i + 1}` : "") : /^(take|result|version|v)?[\s_-]*\d+$/i.test(said) ? said : null;
      add({ url, thumb: r?.thumb && r.thumb !== url ? String(r.thumb) : null, name: plain(`${p.code} ${number === null ? said : `${p.title} ${number}`}`.trim()), code: String(p.code), video, episode: Number(p.episode || 0), group: groupOf({ title: String(p.title), tags, label }, video), approved: p.status === "approved" || Boolean(r?.hub_asset_id), at: r?.at || null });
    });
  }
  // Files that came to the Hub by themselves. One made from a prompt is already in the list.
  for (const a of assets) if (!a.source_prompt_id) {
    const url = String(a.url || ""), video = isVideo(url, a.kind), eps = (json(a.episodes) || []) as number[];
    add({ url, thumb: null, name: plain(String(a.name)), code: "Hub", video, episode: eps.length === 1 ? Number(eps[0]) : 0, group: groupOf({ title: String(a.name), tags: [a.kind === "environment" ? "location" : String(a.kind)] }, video), approved: a.status === "approved", at: a.created_at ? new Date(a.created_at).toISOString() : null });
  }
  return out;
}

/** The Google account this project already uses, or the only one there is. */
async function accountOf(tx: Tx, project: string, asked?: string): Promise<string> {
  const used = (await tx.one("SELECT account_id FROM studio_edit_saves WHERE project_id=? AND part='project' LIMIT 1", project)) || (await tx.one("SELECT account_id FROM studio_edit_folders WHERE project_id=? ORDER BY updated_at DESC LIMIT 1", project));
  const all = (await tx.ask("SELECT id FROM studio_drive_accounts")).map((r) => String(r.id));
  if (used && all.includes(String(used.account_id))) return String(used.account_id);
  if (asked && all.includes(asked)) return asked;
  const usual = (await tx.one("SELECT account_id FROM studio_edit_auto LIMIT 1"))?.account_id;
  if (usual && all.includes(String(usual))) return String(usual);
  if (!all.length) throw new No(409, "Connect Google Drive first.");
  if (all.length > 1) throw new No(409, "Choose a Google account first.");
  return all[0];
}

/** Puts files, or the whole project, in line for Drive. What is there already is only looked at again. */
export async function save(o: { project: string; urls?: string[]; part: Place; episode: number; account?: string }) {
  const n = await work(async (tx) => {
    await tx.ask("SELECT id FROM studio_projects WHERE id=? FOR UPDATE", o.project);
    const lib = await library(tx, o.project), account_id = await accountOf(tx, o.project, o.account);
    const items = o.urls ? lib.items.filter((i) => o.urls!.includes(i.url)) : lib.items;
    if (o.urls && !items.length) throw new No(404, "This file is not in the project any more.");
    const old = new Map(((await tx.rows(S, "WHERE t.project_id=?", o.project)) as Save[]).map((r) => [`${r.part}:${r.episode}:${r.source}`, r]));
    const put = async (row: Pick<Save, "part" | "episode" | "source"> & Partial<Save>) => {
      const was = old.get(`${row.part}:${row.episode}:${row.source}`);
      if (!was) await tx.insert(S, { id: crypto.randomUUID(), project_id: o.project, account_id, state: "waiting", tries: 0, ...row });
      else if (was.state === "failed" || was.state === "saved") await tx.change(S, was, { state: was.drive_file_id ? "looking" : "waiting", tries: 0, error: null, account_id, updated_at: tx.now });
    };
    if (!o.urls) for (let e = lib.episodes ? 1 : 0; e <= lib.episodes; e++) if (e) await put({ part: "folder", episode: e, source: "folder", name: `Episode ${String(e).padStart(2, "0")}` });
    for (const i of items) await put({ part: o.part, episode: o.part === "media" ? i.episode : o.episode, source: mark(i.url), url: i.url, name: i.name, group_name: i.group });
    if (!o.urls && !items.length && !lib.episodes) await put({ part: "folder", episode: 0, source: "folder", name: lib.title });
    return items.length;
  });
  void carryOn();
  return { files: n };
}
export const saves = (project: string) => work(async (tx) => ((await tx.rows(S, "WHERE t.project_id=? AND t.part<>'project' ORDER BY t.created_at", project)) as Save[])
  .map((r) => ({ url: r.url, name: r.name, episode: r.episode, part: r.part, state: r.state === "saved" ? "saved" : r.state === "failed" ? "failed" : "saving", error: r.error, file: r.drive_file_id })));
export const rootOf = (project: string) => work(async (tx) => (await tx.one("SELECT drive_file_id f FROM studio_edit_saves WHERE project_id=? AND part='project'", project))?.f as string | undefined);

/* ---------- auto save ---------- */
const A = "studio_edit_auto", ONE = "a0705a7e-0000-4000-8000-000000000001";
interface Auto { id: string; active: boolean; account_id: string | null; since: string; seen: string; told: string | null }
/** On from the start. It saves what is made from then on, never what was there before. */
const setting = async (tx: Tx): Promise<Auto> => ((await tx.row(A, "WHERE t.id=? FOR UPDATE", ONE)) || (await tx.insert(A, { id: ONE }), await tx.get(A, ONE))) as Auto;
const waitingRow = (project: string, account_id: string, i: Item) => ({ id: crypto.randomUUID(), project_id: project, account_id, state: "waiting", tries: 0, part: "media", episode: i.episode, source: mark(i.url), url: i.url, name: i.name, group_name: i.group });
/** Which files are new since auto save was switched on and in no folder of the project yet. */
export const freshOf = (items: Item[], since: number, had: Set<string>) => items.filter((i) => i.at && Date.parse(i.at) >= since && !had.has(mark(i.url)));
export const auto = () => work(async (tx) => {
  const a = await setting(tx), all = (await tx.ask("SELECT id FROM studio_drive_accounts")).map((r) => String(r.id));
  const out = await tx.has("SELECT 1 FROM studio_edit_saves WHERE state='failed' AND error LIKE 'Google signed%' AND updated_at > UTC_TIMESTAMP(6) - INTERVAL 1 DAY");
  return { on: a.active, account_id: a.account_id, since: a.since, needs: !a.active ? null : !all.length ? "connect" : all.length > 1 && !(a.account_id && all.includes(a.account_id)) ? "choose" : out ? "reconnect" : null };
});
export async function setAuto(o: { on: boolean; account?: string }) {
  await work(async (tx) => {
    const a = await setting(tx);
    if (o.account && !(await tx.has("SELECT 1 FROM studio_drive_accounts WHERE id=?", o.account))) throw new No(404, "This Google account is not connected any more.");
    // Files made while it was off stay as they are. "Save project to Drive" takes them along.
    await tx.change(A, a, { active: o.on, ...(o.account ? { account_id: o.account } : {}), ...(o.on && !a.active ? { since: tx.now, seen: tx.now } : {}), updated_at: tx.now });
  });
  return auto();
}
/** Looks at the projects that changed and puts their new files in line. A project without a Google account waits, and is looked at again. */
export async function autoSave(): Promise<number> {
  const start = await work(async (tx) => {
    const a = await setting(tx); if (!a.active) return null;
    await tx.ask("UPDATE studio_edit_saves SET state=IF(drive_file_id IS NULL,'waiting','looking'), tries=0, error=NULL, updated_at=UTC_TIMESTAMP(6) WHERE state='failed' AND error LIKE 'Google%' AND updated_at < UTC_TIMESTAMP(6) - INTERVAL 1 HOUR AND created_at > UTC_TIMESTAMP(6) - INTERVAL 7 DAY");
    const ids = await tx.ask(`SELECT DISTINCT x.id FROM (SELECT p.project_id id FROM studio_prompts p, studio_edit_auto a WHERE p.updated_at > a.seen - INTERVAL 1 MINUTE
      UNION SELECT s.project_id FROM studio_asset_versions v JOIN studio_assets s ON s.id=v.asset_id, studio_edit_auto a WHERE v.created_at > a.seen - INTERVAL 1 MINUTE) x JOIN studio_projects j ON j.id=x.id WHERE j.archived_at IS NULL`);
    return { since: Date.parse(a.since), now: tx.now, ids: ids.map((r) => String(r.id)) };
  });
  if (!start) return 0;
  let n = 0, held = false;
  for (const project of start.ids) await work(async (tx) => {
    await tx.ask("SELECT id FROM studio_projects WHERE id=? FOR UPDATE", project);
    const items = (await library(tx, project)).items;
    const fresh = freshOf(items, start.since, new Set((await tx.ask("SELECT source FROM studio_edit_saves WHERE project_id=? AND part='media'", project)).map((r) => String(r.source))));
    if (!fresh.length) return;
    const account = await accountOf(tx, project).catch((e) => { if (e instanceof No) return null; throw e; });
    if (!account) { held = true; return; }
    for (const i of fresh) await tx.insert(S, waitingRow(project, account, i));
    n += fresh.length;
  }).catch((e) => { held = true; console.error("Auto save:", String(e?.message || e).slice(0, 200)); });
  await work(async (tx) => {
    const a = await setting(tx); if (!held) await tx.change(A, a, { seen: start.now, updated_at: tx.now });
    const bad = await tx.one("SELECT COUNT(*) n, MAX(s.error) e FROM studio_edit_saves s, studio_edit_auto a WHERE s.state='failed' AND s.updated_at > IFNULL(a.told, a.since) AND (a.told IS NULL OR a.told < UTC_TIMESTAMP(6) - INTERVAL 1 DAY)"), member_id = Number(bad?.n) ? await ownerMember(tx) : null;
    if (member_id) { await tx.insert("studio_notifications", { member_id, kind: "drive_save", title: `${bad!.n} ${Number(bad!.n) === 1 ? "file" : "files"} could not be saved to Google Drive`, body: String(bad!.e || "").slice(0, 200), url: "/studio-os/workspace" }); await tx.change(A, a, { told: tx.now }); }
  });
  void carryOn();
  return n;
}

/* ---------- the copying ---------- */
type Run = Map<string, Promise<any>>; // one look per folder and run, so two files never make the same folder twice
const once = <T,>(run: Run, key: string, f: () => Promise<T>): Promise<T> => { let p = run.get(key); if (!p) { p = f(); p.catch(() => run.delete(key)); run.set(key, p); } return p as Promise<T>; };
const there = (account: string, id: string) => details(account, id).then((d) => (d && !d.trashed ? d : null), (e) => { if (e.status === 404) return null; throw e; });

/** Where a project lives in Drive: in its client's folder, else a folder of its name anywhere in the Drive, else a new one. Never a folder of another project or in another client's. */
async function homeOf(account: string, project: string, p: { title: string; code: string; client: string; client_id: string | null }, run: Run): Promise<string> {
  const { taken, titles, clients } = await work(async (tx) => ({
    taken: new Set([...(await tx.ask("SELECT drive_file_id f FROM studio_edit_saves WHERE part='project' AND project_id<>? AND drive_file_id IS NOT NULL", project)), ...(await tx.ask("SELECT folder_id f FROM studio_edit_folders WHERE project_id<>?", project))].map((r) => String(r.f))),
    titles: (await tx.ask("SELECT title FROM studio_projects WHERE id<>?", project)).map((r) => String(r.title)),
    clients: new Set((await tx.ask("SELECT name FROM studio_clients WHERE NOT (id <=> ?)", p.client_id)).map((r) => key(String(r.name))).filter((k) => k && k !== key(p.client))),
  }));
  const main = (t: string) => t.split(/\s*[,:|·(–—]\s*|\s+-\s+/)[0], single = (k: string, of: (t: string) => string) => !titles.some((t) => key(of(t)) === k);
  const names = [p.title, `${p.code} ${p.title}`, `${p.title} ${p.code}`, `${p.client} ${p.title}`, `${p.title} ${p.client}`], short = [...names.slice(1), ...(p.code.length > 2 ? [p.code] : []), ...(single(key(main(p.title)), main) ? [main(p.title)] : [])];
  const look = await once(run, `client ${account} ${p.client}`, async () => {
    const top = (await existing(account, "root", p.client)).dir; if (top) return top.id;
    const all = await anywhere(account, [p.client]); return all.length === 1 ? all[0].id : null;
  });
  if (look) { const d = (await existing(account, look, p.title, short)).dir; if (d && !taken.has(d.id)) return d.id; }
  if (single(key(p.title), (t) => t)) {
    const all = (await anywhere(account, names)).filter((d) => !taken.has(d.id) && d.id !== look);
    if (all.length === 1) {
      const up = all[0].parents?.[0], above = up ? await details(account, up).catch(() => null) : null;
      if (!above || !clients.has(key(String(above.name)))) return all[0].id;
    }
  }
  const client = look || (await once(run, `new client ${account} ${p.client}`, () => inside(account, "root", p.client))), d = (await existing(account, client, p.title)).dir;
  // Another project of the same name has the folder already: this one gets its code in the name.
  return inside(account, client, d && taken.has(d.id) ? plain(`${p.title} ${p.code}`) : p.title);
}
/** The project's own folder. Found by its number, so it may be renamed or moved in Drive. */
export async function projectFolder(account: string, project: string, run: Run = new Map()): Promise<string> {
  return once(run, `project ${account} ${project}`, async () => {
    const known = await rootOf(project);
    if (known && (await there(account, known))) return known;
    const p = await work((tx) => tx.one("SELECT p.title, p.code, p.client_id, c.name client FROM studio_projects p LEFT JOIN studio_clients c ON c.id=p.client_id WHERE p.id=?", project));
    if (!p) throw new No(404, "This project is not here any more.");
    const id = await homeOf(account, project, { title: plain(String(p.title)), code: String(p.code || ""), client: plain(String(p.client || "Studio")), client_id: p.client_id || null }, run);
    await work(async (tx) => {
      const old = await tx.row(S, "WHERE t.project_id=? AND t.part='project' FOR UPDATE", project);
      if (old) await tx.change(S, old, { drive_file_id: id, account_id: account, updated_at: tx.now });
      else await tx.insert(S, { id: crypto.randomUUID(), project_id: project, episode: 0, part: "project", source: "project", account_id: account, state: "saved", drive_file_id: id, tries: 0 });
    });
    return id;
  });
}
/** The episode's folder with its five editing folders, as Edit Suite makes it. */
const episodeFolder = (account: string, project: string, episode: number, run: Run): Promise<Folder> => once(run, `episode ${account} ${project} ${episode}`, async () => {
  const known = await find(project, episode);
  if (known && known.account_id === account && (await there(account, known.folder_id))) return known;
  return make({ account, project, episode, names: [episode ? `Episode ${String(episode).padStart(2, "0")}` : "Whole project"], under: await projectFolder(account, project, run) });
});

export type Opened = { size: number; mime: string; body: any; shut: () => void };
/** Opens a file of the studio's own store, or one at a public https address. */
export async function open(url: string): Promise<Opened> {
  const kept = /^storage:\/\/([^/]+)\/(.+)$/.exec(url), own = kept ? { bucket: kept[1], path: kept[2] } : ownFile(url), at = own && (await locate(own.bucket, own.path));
  if (own && at) { const s = fs.createReadStream(at); return { size: fs.statSync(at).size, mime: mimeOf(own.path), body: s, shut: () => s.destroy() }; }
  if (kept) throw new No(404, "The file is no longer in Studio OS.");
  for (let to = url, i = 0; i < 4; i++) {
    const ok = callbackUrl(to); if (!ok) throw new No(400, "This file has no address that can be copied.");
    const ips = await lookup(new URL(ok).hostname, { all: true }).catch(() => []);
    if (!ips.length || ips.some((x) => privateIp(x.address))) throw new No(502, "The file's address did not answer.");
    const r = await fetch(ok, { redirect: "manual", signal: AbortSignal.timeout(900_000) }), next = r.status >= 300 && r.status < 400 && r.headers.get("location");
    if (next) { void r.body?.cancel(); to = new URL(next, ok).href; continue; }
    const size = Number(r.headers.get("content-length") || 0), mime = (r.headers.get("content-type") || "").split(";")[0].toLowerCase(), shut = () => { void r.body?.cancel().catch(() => {}); };
    if (!r.ok || !r.body) { shut(); throw new No([403, 404, 410].includes(r.status) ? 404 : 502, [403, 404, 410].includes(r.status) ? "The original file is no longer online." : "The file could not be opened."); }
    const type = /^(image|video|audio)\//.test(mime) ? mime : mimeOf(new URL(ok).pathname);
    if (!/^(image|video|audio)\//.test(type)) { shut(); throw new No(400, "This is not a picture, video or sound."); }
    if (!size) { shut(); throw new No(400, "The file's size is not known, so it cannot be copied."); }
    return { size, mime: type, body: r.body, shut };
  }
  throw new No(502, "The file's address did not answer.");
}
const END: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif", "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm", "audio/mpeg": "mp3", "audio/wav": "wav" };
const fileName = (name: string, mime: string, url: string) => `${name}.${END[mime] || /\.(\w{2,4})(?:[?#]|$)/.exec(url)?.[1]?.toLowerCase() || "bin"}`;

async function copy(r: Save, run: Run): Promise<string> {
  const { account_id: account, project_id: project, episode } = r;
  if (r.state === "looking" && r.drive_file_id && (await there(account, r.drive_file_id))) return r.drive_file_id;
  if (r.part === "folder") return episode ? (await episodeFolder(account, project, episode, run)).folder_id : projectFolder(account, project, run);
  let parent: string;
  if (r.part === "media") {
    parent = episode ? (await episodeFolder(account, project, episode, run)).folder_id : await projectFolder(account, project, run);
    if (!episode && (await once(run, `series ${project}`, () => work((tx) => library(tx, project)).then((l) => l.episodes)))) { const top = parent; parent = await once(run, `whole ${top}`, () => inside(account, top, "Whole series")); }
    const top = parent, path = pathOf(r.group_name || "Misc");
    // One after the other in each folder, so two files never make "Images" twice.
    parent = await once(run, `in ${top} ${path.join("/")}`, () => { const mine = (run.get(`turn ${top}`) || Promise.resolve()).catch(() => {}).then(() => through(account, top, path)); run.set(`turn ${top}`, mine); return mine; });
  } else {
    parent = (await episodeFolder(account, project, episode, run)).parts[r.part as "raw"];
    // Already in the project's media folders: a shortcut, so it takes no space twice.
    const twin = await work((tx) => tx.one("SELECT drive_file_id f FROM studio_edit_saves WHERE project_id=? AND source=? AND part='media' AND state='saved' AND account_id=? AND drive_file_id IS NOT NULL LIMIT 1", project, r.source, account));
    const d = twin && (await there(account, String(twin.f)));
    if (d) return (await drive(account, "/files", { method: "POST", query: { fields: "id", supportsAllDrives: "true" }, body: JSON.stringify({ name: d.name, mimeType: "application/vnd.google-apps.shortcut", parents: [parent], shortcutDetails: { targetId: d.id } }) })).id;
  }
  // A copy that arrived just before a restart is found by its mark.
  if (r.tries > 1) {
    const f = (await drive(account, "/files", { query: { q: `'${qEsc(parent)}' in parents and appProperties has { key='studio' and value='${r.source}' } and trashed = false`, pageSize: "1", fields: "files(id)", supportsAllDrives: "true", includeItemsFromAllDrives: "true" } }))?.files?.[0];
    if (f?.id) return f.id;
  }
  const o = await open(r.url!);
  try {
    const to = await uploadAddress(account, parent, { name: fileName(plain(r.name || "File"), o.mime, r.url!), mime: o.mime, size: o.size, mark: r.source });
    const put = await fetch(to, { method: "PUT", headers: { "Content-Length": String(o.size), "Content-Type": o.mime }, body: o.body, duplex: "half", signal: AbortSignal.timeout(900_000) } as any);
    const j: any = await put.json().catch(() => ({}));
    if (!put.ok || !j.id) throw Object.assign(new Error(j?.error?.message || `Google Drive did not take the file (${put.status}).`), { status: put.status });
    return j.id;
  } finally { o.shut(); }
}

const AWAY = "claimed_at IS NOT NULL AND claimed_at < UTC_TIMESTAMP(6) - INTERVAL 16 MINUTE";
const DUE = `((state IN ('waiting','looking') AND (tries=0 OR updated_at < UTC_TIMESTAMP(6) - INTERVAL (tries*20) SECOND)) OR (state='saving' AND ${AWAY}))`;
/** Takes the next one under a lock on that one row, so two server processes never copy the same file. Folders come first. */
const next = () => work(async (tx) => {
  for (const { id } of await tx.ask(`SELECT id FROM studio_edit_saves WHERE ${DUE} ORDER BY part<>'folder', created_at LIMIT 8`)) {
    if (!(await tx.one(`SELECT id FROM studio_edit_saves WHERE id=? AND ${DUE} FOR UPDATE`, id))) continue;
    const r = (await tx.get(S, String(id))) as Save;
    await tx.change(S, r, { state: "saving", claimed_at: tx.now, tries: r.tries + 1, updated_at: tx.now });
    return { ...r, tries: r.tries + 1 };
  }
  return null;
});
const end = (id: string, c: Partial<Save>) => work(async (tx) => { const r = await tx.get(S, id); if (r) await tx.change(S, r, { claimed_at: null, ...c, updated_at: tx.now }); });
export const saying = (e: any): { text: string; final: boolean } => {
  const m = String(e?.message || e), s = Number(e?.status || 0);
  if (/storage ?quota|quota.*exceeded.*storage/i.test(m)) return { text: "Google Drive is full. Free some space, then try again.", final: true };
  if (e instanceof No) return { text: m, final: s < 500 };
  if (s === 409) return { text: "Google signed this Drive account out. Connect it again.", final: true };
  if (s === 403 && !/rate|limit/i.test(m)) return { text: `Google Drive refused: ${m.slice(0, 160)}`, final: true };
  return { text: "Google Drive did not answer. Try again in a few minutes.", final: false };
};
let busy: Promise<void> | null = null, more = false;
/** Copies what waits, three at a time. */
export function carryOn(): Promise<void> {
  more = true;
  return (busy ??= (async () => {
    while (more) {
      more = false;
      const run: Run = new Map();
      await Promise.all([0, 1, 2].map(async () => {
        for (;;) {
          const r = await next(); if (!r) return;
          try { await end(r.id, { state: "saved", drive_file_id: await copy(r, run), error: null }); }
          catch (e) {
            const w = saying(e); if (!(e instanceof No)) console.error("Drive save:", String((e as any)?.message || e).slice(0, 200));
            if ((e as any)?.status === 404) run.clear(); // a folder may have gone while we worked
            await end(r.id, w.final || r.tries >= 5 ? { state: "failed", error: w.text } : { state: "waiting", drive_file_id: null, error: null });
          }
        }
      }));
    }
  })().catch((e) => console.error("Drive save:", String(e?.message || e).slice(0, 200))).finally(() => { busy = null; }));
}

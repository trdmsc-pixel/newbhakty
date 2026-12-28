/** The Drive folders of each episode. They are found again by their number, so renaming or moving them in Drive breaks nothing. */
import crypto from "node:crypto";
import { Readable } from "node:stream";
import type { Request, Response } from "express";
import { ownerMember } from "../mysql/hooks.js";
import { accessToken, drive, qEsc } from "../phase9/drive.js";
import { F, No, work, type SourceFile } from "./jobs.js";

export const PARTS = { raw: "01 Raw", assets: "02 Assets", references: "03 References", project: "04 Project", exports: "05 Exports" } as const;
export type Part = keyof typeof PARTS;
export interface Folder { id: string; project_id: string; episode: number; account_id: string; folder_id: string; parts: Record<Part, string> }
const FOLDER = "application/vnd.google-apps.folder", LINK = "application/vnd.google-apps.shortcut", all = { supportsAllDrives: "true", includeItemsFromAllDrives: "true" };
const META = "id,name,mimeType,size,md5Checksum,thumbnailLink,webViewLink,webContentLink,modifiedTime,trashed,videoMediaMetadata(width,height,durationMillis),imageMediaMetadata(width,height)";
export const ID = /^[\w-]{5,64}$/;
export const plain = (s: string) => s.replace(/[\/\\\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "Untitled";

/* ---------- folders that are there already ---------- */
/** A name without case, spaces and signs. */
export const key = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, "");
/** The same without a leading order number: "02_Characters" is "characters". Only for our own few folder names, never for titles. */
const bare = (s: string) => key(s.replace(/^\s*\d+[\s._)-]+(?=\D)/, ""));
/** Other names people give the same folder. */
const SAME = [
  ["images", "image", "pictures", "photos", "stills"], ["videos", "video", "clips"], ["characters", "character", "chars", "cast"], ["charactersheets", "charactersheet", "charsheets"],
  ["locations", "location", "environments", "environment"], ["props", "prop", "objects"], ["referencesheets", "referencesheet", "refsheets", "moodboards", "moodboard"], ["masterframes", "masterframe", "keyframes"], ["misc", "miscellaneous", "other", "others", "otherimages"],
  ["raw", "rawfootage", "footage"], ["assets", "asset"], ["references", "reference", "refs"], ["project", "projectfiles"], ["exports", "export"],
];
const EPISODE = /^\s*(?:episode|epi|ep|e)[\s._#-]*0*(\d+)(?!\d)(.*)$/iu;
export interface Dir { id: string; name: string; shared?: boolean; parents?: string[] }
/** The folder that is meant by a name, or none. The same name wins, then another way to write it. Where two could be meant, neither is taken. */
export function meant(dirs: Dir[], name: string, also: string[] = []): Dir | undefined {
  const same = dirs.find((d) => d.name === name); if (same) return same;
  const ep = EPISODE.exec(name);
  if (ep && !key(ep[2])) {
    const all = dirs.flatMap((d) => { const m = EPISODE.exec(d.name); return m && Number(m[1]) === Number(ep[1]) ? [{ d, rest: key(m[2]) }] : []; });
    return all.find((x) => !x.rest)?.d || (all.length === 1 ? all[0].d : undefined);
  }
  const k = key(name), near = dirs.filter((d) => k && key(d.name) === k); if (near.length) return near[0];
  const group = SAME.find((x) => x.includes(bare(name))) || [], more = also.map(key).filter(Boolean), other = dirs.filter((d) => group.includes(bare(d.name)) || more.includes(key(d.name)));
  return other.length === 1 ? other[0] : undefined;
}
const DIRS = { pageSize: "1000", orderBy: "createdTime", fields: "files(id,name,shared,parents)", ...all };
const within = async (account: string, parent: string): Promise<Dir[]> => (await drive(account, "/files", { query: { q: `'${qEsc(parent)}' in parents and mimeType = '${FOLDER}' and trashed = false`, ...DIRS } }))?.files || [];
/** The studio's own folders anywhere in the Drive that have one of these names. Shared ones are left out: new work must not show up in front of others by itself. */
export async function anywhere(account: string, names: string[]): Promise<Dir[]> {
  const word = names[0].split(/[^\p{L}\p{M}\p{N}]+/u).sort((a, b) => b.length - a.length)[0], keys = new Set(names.map(key).filter(Boolean));
  if (!word || !keys.size) return [];
  const r = await drive(account, "/files", { query: { q: `name contains '${qEsc(word)}' and mimeType = '${FOLDER}' and 'me' in owners and trashed = false`, ...DIRS } });
  return ((r?.files || []) as Dir[]).filter((d) => !d.shared && keys.has(key(d.name)));
}
/** A folder that is there already. One that is shared, inside a folder that is not, is passed over. */
export async function existing(account: string, parent: string, name: string, also?: string[]): Promise<{ dir?: Dir; shared?: Dir }> {
  const dirs = await within(account, parent), dir = meant(dirs, name, also);
  if (!dir?.shared) return { dir };
  if (parent !== "root" && (await drive(account, `/files/${encodeURIComponent(parent)}`, { query: { fields: "shared", supportsAllDrives: "true" } }))?.shared) return { dir };
  const own = meant(dirs.filter((d) => !d.shared), name, also);
  return own ? { dir: own } : { shared: dir };
}
const create = async (account: string, parent: string, name: string): Promise<string> => (await drive(account, "/files", { method: "POST", query: { fields: "id", supportsAllDrives: "true" }, body: JSON.stringify({ name, mimeType: FOLDER, parents: [parent] }) })).id;
/** The folder with this name in another one: the one that is there, else a new one. */
export async function inside(account: string, parent: string, name: string, also?: string[]): Promise<string> {
  const { dir, shared } = await existing(account, parent, name, also);
  if (dir) return dir.id;
  const id = await create(account, parent, name);
  if (shared) await work(async (tx) => {
    const member_id = await ownerMember(tx);
    if (member_id) await tx.insert("studio_notifications", { member_id, kind: "drive_save", title: "A shared Drive folder was not used", body: `"${shared.name}" is shared with other people, so your files go to a new private folder.`.slice(0, 200), url: "/studio-os/workspace" });
  }).catch((e) => console.error("Drive folder note:", String(e?.message || e).slice(0, 200)));
  return id;
}
/** A picture's folder. A project that keeps its categories straight in the episode, without "Images", stays that way. */
export async function through(account: string, top: string, path: string[]): Promise<string> {
  let at = top;
  if (path.length > 1 && !(await existing(account, top, path[0])).dir) { const straight = (await existing(account, top, path[path.length - 1])).dir; if (straight) return straight.id; }
  for (const n of path) at = await inside(account, at, n);
  return at;
}
export const find = (project: string, episode: number) => work((tx) => tx.row(F, "WHERE t.project_id=? AND t.episode=?", project, episode)) as Promise<Folder | null>;
const busy = new Map<string, Promise<Folder>>();
/** Makes Client / Project / Episode and its five folders, using what is already there. */
export function make(o: { account: string; project: string; episode: number; names: string[]; /** Start from this folder instead of the top of the Drive. */ under?: string }): Promise<Folder> {
  const key = `${o.project}:${o.episode}`, run = busy.get(key) || (async () => {
    let at = o.under || "root";
    for (const n of o.names) at = await inside(o.account, at, plain(n));
    const parts = {} as Record<Part, string>;
    for (const k of Object.keys(PARTS) as Part[]) parts[k] = await inside(o.account, at, PARTS[k]);
    return work(async (tx) => {
      const old = await tx.row(F, "WHERE t.project_id=? AND t.episode=? FOR UPDATE", o.project, o.episode), row = { account_id: o.account, folder_id: at, parts };
      if (old) { await tx.change(F, old, { ...row, updated_at: tx.now }); return { ...old, ...row } as Folder; }
      return (await tx.insert(F, { id: crypto.randomUUID(), project_id: o.project, episode: o.episode, ...row })) as Folder;
    });
  })().finally(() => busy.delete(key));
  busy.set(key, run);
  return run;
}

export interface Seen extends SourceFile { thumb: string | null; link: string | null; changed: string | null; linked?: boolean }
const seen = (f: any, folder: Seen["folder"], name = f.name): Seen => ({ id: f.id, name, folder, size: Number(f.size || 0), md5: f.md5Checksum || null, mime: f.mimeType, thumb: f.thumbnailLink || null, link: f.webViewLink || null, changed: f.modifiedTime || null,
  seconds: Number(f.videoMediaMetadata?.durationMillis) / 1000 || null, width: f.videoMediaMetadata?.width || f.imageMediaMetadata?.width || null, height: f.videoMediaMetadata?.height || f.imageMediaMetadata?.height || null });
/** What is in the first three folders now. A shortcut counts as the file it points to. Google Docs and the like have no file to edit with. */
export async function list(f: Folder): Promise<Seen[] | null> {
  const top = await drive(f.account_id, `/files/${f.folder_id}`, { query: { fields: "id,trashed", supportsAllDrives: "true" } }).catch((e) => { if (e.status === 404) return null; throw e; });
  if (!top || top.trashed) return null;
  const out = await Promise.all((["raw", "assets", "references"] as const).map(async (part) => {
    const r = await drive(f.account_id, "/files", { query: { q: `'${qEsc(f.parts[part])}' in parents and trashed = false`, orderBy: "name", pageSize: "200", fields: `files(${META},shortcutDetails)`, ...all } });
    return Promise.all((r?.files || []).map(async (x: any) => {
      if (x.mimeType !== LINK) return seen(x, part);
      const t = x.shortcutDetails?.targetId && await drive(f.account_id, `/files/${encodeURIComponent(x.shortcutDetails.targetId)}`, { query: { fields: META, supportsAllDrives: "true" } }).catch(() => null);
      return t && !t.trashed ? { ...seen(t, part), linked: true } : null;
    }));
  }));
  const used = new Set<string>();
  return out.flat().filter((x): x is Seen => Boolean(x && x.size > 0 && ID.test(x.id) && !used.has(x.id) && used.add(x.id)));
}
export const point = (f: Folder, part: Part, file: string, name: string) => drive(f.account_id, "/files", { method: "POST", query: { fields: "id", supportsAllDrives: "true" }, body: JSON.stringify({ name: plain(name), mimeType: LINK, parents: [f.parts[part]], shortcutDetails: { targetId: file } }) });
const bin = (account: string, id: string) => drive(account, `/files/${encodeURIComponent(id)}`, { method: "PATCH", query: { fields: "id,trashed", supportsAllDrives: "true" }, body: JSON.stringify({ trashed: true }) });
/** Takes a file out of one of the three folders, into Drive's bin, where Google keeps it for 30 days. Only what lies in the folder goes: behind a link, the original stays where it is. */
export async function remove(f: Folder, part: "raw" | "assets" | "references", file: string): Promise<{ linked: boolean }> {
  const r = await drive(f.account_id, "/files", { query: { q: `'${qEsc(f.parts[part])}' in parents and trashed = false`, pageSize: "200", fields: "files(id,mimeType,shortcutDetails)", ...all } });
  const here = (r?.files || []).filter((x: any) => x.id === file || x.shortcutDetails?.targetId === file);
  if (!here.length) throw new No(404, "This file is not in the folder any more.");
  for (const x of here) await bin(f.account_id, x.id).catch((e: any) => { if (e.status === 403) throw new No(403, "Google does not let this account delete the file. Its owner can."); if (e.status !== 404) throw e; });
  return { linked: here.every((x: any) => x.mimeType === LINK) };
}
export const details = (account: string, id: string) => drive(account, `/files/${encodeURIComponent(id)}`, { query: { fields: `${META},parents`, supportsAllDrives: "true" } });

/** An address that takes this one file and nothing else. It works for about a week and survives broken connections. */
export async function uploadAddress(account: string, parent: string, f: { name: string; mime: string; size: number; mark?: string }): Promise<string> {
  const r = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,name,size,md5Checksum", {
    method: "POST", headers: { Authorization: `Bearer ${await accessToken(account)}`, "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": f.mime, "X-Upload-Content-Length": String(f.size) },
    body: JSON.stringify({ name: f.name, parents: [parent], ...(f.mark ? { appProperties: { studio: f.mark } } : {}) }), signal: AbortSignal.timeout(15_000),
  });
  const to = r.headers.get("location");
  if (!r.ok || !to) { const j: any = await r.json().catch(() => ({})); throw Object.assign(new Error(j?.error?.message || `Google Drive did not take the upload (${r.status}).`), { status: r.ok ? 502 : r.status }); }
  return to;
}
/** Does Google still know this address? */
export const stillOpen = async (url: string, size: number) => { const r = await fetch(url, { method: "PUT", headers: { "Content-Range": `bytes */${size}` }, signal: AbortSignal.timeout(10_000) }).catch(() => null); return !r || ![404, 410].includes(r.status); };

/** Passes a piece of a Drive file on, without keeping it. Pieces keep one request short, so a broken one costs little. */
export async function pass(req: Request, res: Response, account: string, file: string, size: number, mime: string, piece: number) {
  const m = /^bytes=(\d+)-(\d*)$/.exec(String(req.headers.range || "bytes=0-")), from = m ? Number(m[1]) : 0, to = Math.min(m?.[2] ? Number(m[2]) : size - 1, from + piece - 1, size - 1);
  if (from >= size || to < from) return void res.status(416).setHeader("Content-Range", `bytes */${size}`).end();
  const gone = new AbortController(); res.on("close", () => gone.abort());
  const r = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file)}?alt=media&supportsAllDrives=true`, { headers: { Authorization: `Bearer ${await accessToken(account)}`, Range: `bytes=${from}-${to}` }, signal: gone.signal });
  if (r.status !== 206 && !(r.status === 200 && from === 0 && to === size - 1)) { void r.body?.cancel(); throw new No(r.status === 404 ? 404 : 502, r.status === 404 ? "This file is no longer in Drive." : `Google Drive did not send the file (${r.status}).`); }
  res.status(206).set({ "Content-Type": mime, "Content-Length": String(to - from + 1), "Content-Range": `bytes ${from}-${to}/${size}`, "Accept-Ranges": "bytes", "Cache-Control": "private, no-transform, max-age=3600", "X-Content-Type-Options": "nosniff" });
  Readable.fromWeb(r.body as any).on("error", () => res.destroy()).pipe(res);
}
/** Copies a picture or clip from the studio's own files into the episode's folder. */
export async function bring(f: Folder, part: Part, url: string, name: string): Promise<void> {
  const r = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  const size = Number(r.headers.get("content-length") || 0), mime = (r.headers.get("content-type") || "application/octet-stream").split(";")[0];
  if (!r.ok || !r.body) throw new No(502, "The shot could not be opened.");
  if (!size || size > 500e6 || !/^(image|video|audio)\//.test(mime)) { void r.body.cancel(); throw new No(400, "This shot is not a picture or clip that can be copied."); }
  const to = await uploadAddress(f.account_id, f.parts[part], { name: plain(name), mime, size });
  const put = await fetch(to, { method: "PUT", headers: { "Content-Length": String(size), "Content-Type": mime }, body: r.body as any, duplex: "half", signal: AbortSignal.timeout(600_000) } as any);
  if (!put.ok) throw new No(502, "Google Drive did not take the shot.");
}

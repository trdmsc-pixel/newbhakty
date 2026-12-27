/**
 * Room on Hostinger: a Workspace original that is whole in Google Drive may leave the server. Its small copy stays: pictures in four sizes, videos as a light MP4.
 * Nothing leaves by itself: the owner first has the Drive copies checked, then says yes. What clients or the website show always stays.
 */
import fsp from "node:fs/promises";
import path from "node:path";
import { ownFile } from "../../src/lib/fileUrls.js";
import { away, bringBack, far, forgetAway, isHere, keepPreviews, listAway, locate, md5, safe, sendAway } from "../files/store.js";
import { converter, lightState, makeLight } from "../files/light.js";
import { privateDir } from "../hostSecrets.js";
import { ownerMember } from "../mysql/hooks.js";
import { accessToken, drive } from "../phase9/drive.js";
import { No, work } from "./jobs.js";

far.open = async (a, range, signal) => fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(a.file)}?alt=media&supportsAllDrives=true`, { headers: { Authorization: `Bearer ${await accessToken(a.account)}`, ...(range ? { Range: range } : {}) }, signal });

const PICTURE = /\.(jpe?g|png|webp|avif)$/i, VIDEO = /\.(mp4|m4v|mov|webm)$/i, SMALL = 1e6;
export type Kind = "pictures" | "videos";
interface Row { bucket: string; path: string; account: string; file: string; kind: Kind; size: number; md5?: string; at?: number; state: "new" | "whole" | "problem" | "heavy" }
interface Check { at: string; rows: Row[]; done: boolean }
const LIST = () => path.join(privateDir(), "away", "check.json");
const read = async (): Promise<Check | null> => { try { return JSON.parse(await fsp.readFile(LIST(), "utf8")); } catch { return null; } };
const write = async (c: Check) => { const f = LIST(), t = `${f}.${process.pid}`; await fsp.mkdir(path.dirname(f), { recursive: true, mode: 0o700 }); await fsp.writeFile(t, JSON.stringify(c), { mode: 0o600 }); await fsp.rename(t, f); };

/** Everywhere a client or a visitor can meet a file. */
const SHOWN = ["studio_asset_versions", "studio_assets", "studio_shot_assets", "studio_deliverables", "studio_client_uploads", "studio_portal_messages", "studio_review_comments", "studio_asset_comments", "studio_clients", "studio_settings", "portfolio", "portfolio_works", "portfolio_tabs", "client_work", "videos", "images", "media_assets", "site_settings", "site_content", "testimonials", "brand_logos", "website_admin_seo_records"];
const shown = () => work(async (tx) => {
  const have = new Set((await tx.ask("SELECT table_name t FROM information_schema.tables WHERE table_schema=DATABASE()")).map((r) => String(r.t)));
  let all = "";
  for (const t of SHOWN) if (have.has(t)) all += JSON.stringify(await tx.ask(`SELECT * FROM \`${t}\``));
  return all;
});
const isShown = (all: string, p: string) => all.includes(p) || all.includes(encodeURI(p)) || all.includes(p.split("/").pop()!);
/** Workspace originals on this server that are saved in Drive. */
export async function candidates(): Promise<Row[]> {
  const saved = await work((tx) => tx.ask("SELECT url, account_id, drive_file_id FROM studio_edit_saves WHERE part='media' AND state='saved' AND drive_file_id IS NOT NULL AND url IS NOT NULL ORDER BY created_at")), all = await shown(), out = new Map<string, Row>();
  for (const r of saved) {
    const o = ownFile(String(r.url)), kind = o && (PICTURE.test(o.path) ? "pictures" : VIDEO.test(o.path) ? "videos" : null), f = o && safe(o.bucket, o.path);
    if (!o || !kind || !f || isShown(all, o.path)) continue;
    const s = await fsp.stat(f).catch(() => null);
    if (!s?.isFile() || s.size < SMALL || (await away(o.bucket, o.path)) || (kind === "videos" && (await lightState(o.bucket, o.path)) === "same")) continue;
    out.set(`${o.bucket}/${o.path}`, { bucket: o.bucket, path: o.path, account: String(r.account_id), file: String(r.drive_file_id), kind, size: s.size, state: "new" });
  }
  return [...out.values()];
}
const inDrive = async (account: string, file: string): Promise<{ size: number; md5: string; trashed: boolean } | null> => {
  try { const d = await drive(account, `/files/${encodeURIComponent(file)}`, { query: { fields: "size,md5Checksum,trashed", supportsAllDrives: "true" } }); return { size: Number(d.size), md5: String(d.md5Checksum || ""), trashed: Boolean(d.trashed) }; }
  catch (e: any) { if (e?.status === 404) return null; throw e; }
};
const sum = (rows: Row[]) => (["pictures", "videos"] as const).map((kind) => { const r = rows.filter((x) => x.kind === kind); return { kind, files: r.length, bytes: r.reduce((n, x) => n + x.size, 0) }; });
const gone = async () => { const l = (await listAway()); return { files: l.length, bytes: l.reduce((n, a) => n + a.size, 0) }; };
const say = async (c: Check | null) => ({ checked: c?.done ? { at: c.at, whole: sum(c.rows.filter((r) => r.state === "whole")), problems: c.rows.filter((r) => r.state === "problem").length, heavy: c.rows.filter((r) => r.state === "heavy").length } : null, left: c && !c.done ? c.rows.filter((r) => r.state === "new").length : 0, away: await gone() });
export async function space() {
  return { ...(await say(await read())), can: sum(await candidates()) };
}
let busy = false;
const alone = async <T,>(f: () => Promise<T>): Promise<T> => { if (busy) throw new No(409, "This is running already."); busy = true; try { return await f(); } finally { busy = false; } };
/** Compares the originals here with their Drive copies, for up to 20 seconds a call. Changes nothing. */
export const check = (fresh: boolean) => alone(async () => {
  const stop = Date.now() + 20_000; let c = await read();
  if (fresh || !c || c.done) c = { at: new Date().toISOString(), rows: await candidates(), done: false };
  for (const r of c.rows) {
    if (r.state !== "new") continue;
    if (Date.now() > stop) break;
    const here = await md5(r.bucket, r.path), d = here && (await inDrive(r.account, r.file));
    r.state = here && d && !d.trashed && d.size === here.size && d.md5 === here.md5 ? "whole" : "problem";
    if (here) { r.md5 = here.md5; r.size = here.size; r.at = (await fsp.stat(safe(r.bucket, r.path)!)).mtimeMs; }
  }
  c.done = c.rows.every((r) => r.state !== "new"); c.at = new Date().toISOString();
  await write(c);
  return say(c);
});
/** Leaves a light copy here and removes the checked original, for the chosen kinds. Each one is looked at again first; one that changed, or is shown to clients by now, stays. */
export const free = (kinds: Kind[]) => alone(async () => {
  const stop = Date.now() + 20_000, c = await read();
  if (!c?.done || Date.now() - Date.parse(c.at) > 86_400_000) throw new No(409, "Check the Drive copies first.");
  const todo = c.rows.filter((r) => r.state === "whole" && kinds.includes(r.kind)).sort((a, b) => a.kind.localeCompare(b.kind) || a.size - b.size), all = await shown();
  const light = async (r: Row) => { const f = safe(r.bucket, r.path)!; return Promise.race([makeLight(r.bucket, r.path, f), new Promise<"later">((ok) => setTimeout(() => ok("later"), Math.max(1, stop - Date.now())))]); };
  let files = 0, bytes = 0, left = 0;
  for (const r of todo) {
    if (Date.now() > stop) { left++; continue; }
    const f = safe(r.bucket, r.path)!, s = await fsp.stat(f).catch(() => null), d = s && (await inDrive(r.account, r.file));
    const same = s && r.md5 && s.size === r.size && s.mtimeMs === r.at && d && !d.trashed && d.size === r.size && d.md5 === r.md5 && !isShown(all, r.path);
    if (!same || (r.kind === "pictures" && !(await keepPreviews(r.bucket, r.path)))) { r.state = "problem"; continue; }
    if (r.kind === "videos") {
      const l = await light(r);
      if (l === "later" || l === "busy") { left++; if (l === "busy") await new Promise((ok) => setTimeout(ok, 1000)); continue; }
      if (l === "same") { c.rows.splice(c.rows.indexOf(r), 1); continue; } // already as light as a copy would be
      if (l === "failed") { r.state = "heavy"; continue; }
    }
    await sendAway(r.bucket, r.path, { size: r.size, md5: r.md5!, account: r.account, file: r.file, at: new Date().toISOString() });
    c.rows.splice(c.rows.indexOf(r), 1); files++; bytes += r.size;
  }
  await write(c);
  return { ...(await say(c)), freed: { files, bytes }, more: left };
});
/** Light copies ahead of time, for up to 45 seconds a call, so a clip is ready to be optimised as soon as it is in Drive. */
export async function lighten() {
  const stop = Date.now() + 45_000, todo: { bucket: string; path: string }[] = []; let made = 0;
  const saved = await work((tx) => tx.ask("SELECT url FROM studio_edit_saves WHERE part='media' AND state='saved' AND url IS NOT NULL ORDER BY created_at DESC"));
  for (const r of saved) {
    const o = ownFile(String(r.url));
    if (!o || !VIDEO.test(o.path) || !safe(o.bucket, o.path) || (await lightState(o.bucket, o.path))) continue;
    const s = await fsp.stat(safe(o.bucket, o.path)!).catch(() => null);
    if (s ? s.size >= SMALL : await away(o.bucket, o.path)) todo.push(o);
  }
  if (!todo.length || !(await converter())) return { made, left: todo.length };
  const all = await shown();
  for (const o of todo) {
    if (Date.now() > stop) break;
    if (isShown(all, o.path)) continue;
    const f = await locate(o.bucket, o.path).catch(() => null);
    if (f && (await makeLight(o.bucket, o.path, f)) === "ready") made++;
  }
  return { made, left: todo.length - made };
}
/** Once a day: an original whose Drive copy is in the bin or changed comes back here and the owner is told. One that clients can see by now comes back too. One that was fetched for use goes again after a week. */
export async function watch() {
  const stop = Date.now() + 40_000, l = await listAway(), day = Math.floor(Date.now() / 86_400_000), turn = l.length ? (day * 997) % l.length : 0;
  const all = l.length ? await shown() : "", lost: string[] = []; let back = 0;
  for (const a of [...l.slice(turn), ...l.slice(0, turn)]) {
    if (Date.now() > stop) break;
    try {
      const d = await inDrive(a.account, a.file), good = d && !d.trashed && d.size === a.size && d.md5 === a.md5, here = await isHere(a.bucket, a.path);
      if (good && isShown(all, a.path)) { if (!here) await bringBack(a.bucket, a.path, a); await forgetAway(a.bucket, a.path); }
      else if (good) {
        const s = here && (await fsp.stat(safe(a.bucket, a.path)!)), m = s && Date.now() - s.mtimeMs > 7 * 86_400_000 && (await md5(a.bucket, a.path));
        if (m && m.md5 === a.md5) await fsp.rm(safe(a.bucket, a.path)!);
      } else if (here || (d && d.size === a.size && d.md5 === a.md5 && (await bringBack(a.bucket, a.path, a), true))) { await forgetAway(a.bucket, a.path); back++; }
      else lost.push(a.path);
    } catch (e: any) { console.error("Drive originals:", String(e?.message || e).slice(0, 160)); }
  }
  if (back || lost.length) await work(async (tx) => {
    const member_id = await ownerMember(tx); if (!member_id) return;
    await tx.insert("studio_notifications", { member_id, kind: "drive_save", title: lost.length ? `${lost.length} ${lost.length === 1 ? "original is" : "originals are"} no longer in Google Drive` : `${back} ${back === 1 ? "original" : "originals"} came back from the Drive bin`, body: lost.length ? "The full files were removed from Drive for good. Only the light copies are left in Studio OS." : "They were put in the bin in Drive, so Studio OS keeps them on Hostinger again.", url: "/studio-os/settings" });
  });
  return { looked: l.length, back, lost: lost.length };
}

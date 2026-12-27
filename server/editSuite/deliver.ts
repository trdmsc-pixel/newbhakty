/** Finished files on their way to Drive: an address for each one, and a look at what really arrived. */
import { drive, qEsc, accessToken } from "../phase9/drive.js";
import { details, ID, plain, stillOpen, uploadAddress, type Folder, type Part } from "./folders.js";
import * as jobs from "./jobs.js";
import { F, J, No, work, type Job, type Kind, type Mac, type Sent } from "./jobs.js";

const HOME: Record<Kind, Part> = { video: "exports", subtitles: "exports", premiere: "exports", preview: "project", project: "project" };
const folderOf = (j: Job) => work((tx) => tx.get(F, j.folder_row)) as Promise<Folder | null>;

/** An address that takes this one file. The same file asked for again gets the same address, so a broken upload carries on. */
export async function uploadLink(who: Mac, j: Job, b: any): Promise<{ url: string; fresh: boolean }> {
  const kind = b.kind as Kind, size = Number(b.size), name = String(b.name || ""), md5 = String(b.md5 || "");
  if (!Object.hasOwn(HOME, kind) || !Number.isSafeInteger(size) || size <= 0 || !/^[a-f0-9]{32}$/.test(md5) || name !== plain(name) || /^\./.test(name)) throw new No(400, "The file is not described in the right form.");
  const old = Object.hasOwn(j.uploads, name) ? j.uploads[name] : null;
  if (old && old.md5 === md5 && old.size === size && (await stillOpen(old.url, size))) return { url: old.url, fresh: false };
  const folder = await folderOf(j);
  if (!folder) throw new No(400, "The folders of this episode are gone.");
  const url = await uploadAddress(j.account_id, folder.parts[HOME[kind]], { name, size, mime: /^[\w.+-]+\/[\w.+-]+$/.test(String(b.mime)) ? String(b.mime) : "application/octet-stream" });
  await work(async (tx) => { const now = await jobs.held(tx, who, j.id, b.lease); await tx.change(J, now, { uploads: { ...now.uploads, [name]: { url, size, md5, kind } } }); });
  return { url, fresh: true };
}

/** The named files, once each is whole in the right folder with the size and sum it was announced with. */
export async function arrived(j: Job, list: any): Promise<Sent[]> {
  if (!Array.isArray(list) || !list.length || list.length > 60) throw new No(400, "No files were named.");
  const folder = await folderOf(j);
  const files = await Promise.all(list.map(async (f: any): Promise<Sent> => {
    const up = Object.hasOwn(j.uploads, String(f?.name)) ? j.uploads[String(f.name)] : null;
    const d = up && ID.test(String(f.fileId)) ? await details(j.account_id, String(f.fileId)).catch((e) => { if (e.status === 404) return null; throw e; }) : null;
    if (!up || !d || d.trashed || d.md5Checksum !== up.md5 || Number(d.size) !== up.size || !d.parents?.includes(folder?.parts[HOME[up.kind as Kind]])) throw new No(400, `${plain(String(f?.name)).slice(0, 80)} is not complete in Drive.`);
    return { fileId: d.id, name: String(f.name), kind: up.kind as Kind, size: up.size, md5: up.md5, lang: f.lang, shape: f.shape };
  }));
  if (!files.some((f) => f.kind === "video")) throw new No(400, "There is no video in the result.");
  return files;
}

/** Asks Google which file an upload address became. An unfinished one says how much is there. */
export async function became(j: Job, name: string): Promise<{ id: string } | { have: number }> {
  const up = j.uploads[name];
  const r = await fetch(up.url, { method: "PUT", headers: { "Content-Range": `bytes */${up.size}` }, signal: AbortSignal.timeout(15_000) });
  if (r.status === 308) { void r.body?.cancel(); return { have: Number(/-(\d+)$/.exec(r.headers.get("range") || "")?.[1] ?? -1) + 1 }; }
  const id = r.ok ? ((await r.json().catch(() => null)) as any)?.id : null;
  if (id) return { id };
  const folder = await folderOf(j), all = { supportsAllDrives: "true", includeItemsFromAllDrives: "true" };
  const found = folder && await drive(j.account_id, "/files", { query: { q: `'${qEsc(folder.parts[HOME[up.kind as Kind]])}' in parents and name = '${qEsc(name)}' and trashed = false`, fields: "files(id,md5Checksum)", ...all } });
  const hit = found?.files?.find((x: any) => x.md5Checksum === up.md5);
  return hit ? { id: hit.id } : { have: 0 };
}
/** A file that arrived wrong keeps its bytes but not its name, so nobody takes it for the result. */
export const setAside = (j: Job, id: string, name: string) => drive(j.account_id, `/files/${encodeURIComponent(id)}`, { method: "PATCH", query: { fields: "id", supportsAllDrives: "true" }, body: JSON.stringify({ name: `Not accepted, ${name}` }) }).catch(() => null);

export interface Clip { seconds: number; width: number; height: number; sound: boolean }
/** Length, size and sound of an MP4 or MOV from its index alone. Null when it cannot be read as a video. */
export async function readClip(read: (from: number, to: number) => Promise<Buffer>, size: number): Promise<Clip | null> {
  let at = 0, moov: Buffer | null = null;
  for (let i = 0; i < 200 && at + 8 <= size; i++) {
    const h = await read(at, Math.min(at + 15, size - 1));
    let n = h.readUInt32BE(0); const type = h.toString("latin1", 4, 8);
    if (n === 1 && h.length >= 16) n = Number(h.readBigUInt64BE(8)); else if (n === 0) n = size - at;
    if (n < 8 || at + n > size || (i === 0 && !["ftyp", "wide", "mdat", "moov", "free", "skip"].includes(type))) return null;
    if (type === "moov") { if (n > 64e6) return null; moov = await read(at, at + n - 1); break; }
    at += n;
  }
  if (!moov) return null;
  const boxes = (from: number, to: number) => { const out: { type: string; from: number; to: number }[] = []; for (let p = from; p + 8 <= to;) { const n = moov!.readUInt32BE(p); if (n < 8 || p + n > to) break; out.push({ type: moov!.toString("latin1", p + 4, p + 8), from: p + 8, to: p + n }); p += n; } return out; };
  try {
    const top = boxes(8, moov.length), mv = top.find((b) => b.type === "mvhd");
    if (!mv) return null;
    const long = moov[mv.from] === 1, scale = moov.readUInt32BE(mv.from + (long ? 20 : 12)), length = long ? Number(moov.readBigUInt64BE(mv.from + 24)) : moov.readUInt32BE(mv.from + 16);
    let width = 0, height = 0, sound = false;
    for (const t of top.filter((b) => b.type === "trak")) {
      const inner = boxes(t.from, t.to), md = inner.find((b) => b.type === "mdia"), hd = md && boxes(md.from, md.to).find((b) => b.type === "hdlr"), tk = inner.find((b) => b.type === "tkhd");
      const kind = hd && moov.toString("latin1", hd.from + 8, hd.from + 12);
      if (kind === "soun") sound = true;
      if (kind === "vide" && tk && !width) {
        const m = tk.from + (moov[tk.from] === 1 ? 52 : 40), turned = moov.readInt32BE(m) === 0 && moov.readInt32BE(m + 4) !== 0, w = moov.readUInt32BE(m + 36) / 65536, h = moov.readUInt32BE(m + 40) / 65536;
        [width, height] = turned ? [h, w] : [w, h];
      }
    }
    return width && height && scale && length ? { seconds: length / scale, width: Math.round(width), height: Math.round(height), sound } : null;
  } catch { return null; }
}
export const clipOf = (account: string, file: string, size: number) => readClip(async (from, to) => {
  const r = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file)}?alt=media&supportsAllDrives=true`, { headers: { Authorization: `Bearer ${await accessToken(account)}`, Range: `bytes=${from}-${to}` }, signal: AbortSignal.timeout(30_000) });
  if (r.status !== 206) { void r.body?.cancel(); throw new No(502, "Google Drive did not open the file. Try again."); }
  return Buffer.from(await r.arrayBuffer());
}, size);
export const shapeOf = (c: Pick<Clip, "width" | "height">) => Object.entries({ "16:9": 16 / 9, "9:16": 9 / 16, "1:1": 1 }).find(([, r]) => Math.abs(c.width / c.height / r - 1) < 0.02)?.[0] || null;

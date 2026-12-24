/**
 * Keeps a copy of the prompts exactly as the server last gave them, and downloads only what changed.
 * Edits shown on screen before they are saved never enter this copy, so a failed save is still undone.
 */
export type SyncRow = { id: string; updated_at?: string | null; position?: number | null; created_at?: string | null };
export type Mark = { id: string; updated_at: string | null };

const FULL_AT = 60;
const downloads = new Map<string, Promise<SyncRow[] | null>>();
const copies = new Map<string, Map<string, SyncRow>>();

export const serverCopy = <T extends SyncRow>(uid: string) => copies.get(uid) as Map<string, T> | undefined;
export const setServerCopy = (uid: string, rows: SyncRow[]) => { copies.set(uid, new Map(rows.map((r) => [r.id, r]))); };
/** The newest change and the number of rows, to compare with the server's in one small request. */
export function copyMark(uid: string): string {
  const c = copies.get(uid);
  if (!c) return "";
  let at = "";
  for (const r of c.values()) if (r.updated_at && (!at || Date.parse(r.updated_at) > Date.parse(at))) at = r.updated_at;
  return `${c.size}|${at ? Date.parse(at) : ""}`;
}
export const serverMark = (count: number | null, at?: string | null) => `${count ?? 0}|${at ? Date.parse(at) : ""}`;

const byOrder = (a: SyncRow, b: SyncRow) =>
  (a.position ?? Infinity) - (b.position ?? Infinity) || Date.parse(a.created_at || "") - Date.parse(b.created_at || "") || 0;

export async function syncPrompts<T extends SyncRow>(uid: string, io: {
  marks: () => Promise<Mark[] | null>; some: (ids: string[]) => Promise<T[] | null>; all: () => Promise<T[] | null>;
}): Promise<T[] | null> {
  const have = serverCopy<T>(uid);
  // Two callers asking at the same moment share one download.
  const full = () => {
    const busy = downloads.get(uid) as Promise<T[] | null> | undefined;
    if (busy) return busy;
    const job = io.all().then((rows) => { if (rows) setServerCopy(uid, rows); return rows; }).finally(() => downloads.delete(uid));
    downloads.set(uid, job);
    return job;
  };
  if (!have?.size) return full();
  const marks = await io.marks();
  if (!marks) return null;
  const stale = marks.filter((m) => { const h = have.get(m.id); return !h || !m.updated_at || h.updated_at !== m.updated_at; }).map((m) => m.id);
  if (stale.length > FULL_AT) return full();
  const got = stale.length ? await io.some(stale) : [];
  if (!got) return null;
  const next = new Map(got.map((r) => [r.id, r]));
  // A row archived between the two requests is simply left out.
  const rows = marks.map((m) => next.get(m.id) || (stale.includes(m.id) ? null : have.get(m.id)!)).filter(Boolean) as T[];
  rows.sort((a, b) => byOrder(a, b) || 0);
  setServerCopy(uid, rows);
  return rows;
}

/** A live change goes into the copy too, so the next check has nothing to fetch. */
export function noteLive(uid: string, id: string, row: SyncRow | null, whole: boolean) {
  const c = copies.get(uid);
  if (!c) return;
  if (!row) c.delete(id);
  else if (whole) c.set(id, { ...c.get(id), ...row });
}

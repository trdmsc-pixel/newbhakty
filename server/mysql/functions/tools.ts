/** Shared by all server functions. */
import { Refused, stamp, type Row, type Tx } from "../store.js";
import { viewSql } from "../views.js";

export type Fn = (tx: Tx, a: Row) => Promise<any>;

/** One of the signed-in client's own open projects, or nothing. */
export async function project(tx: Tx, id: any): Promise<Row | null> {
  const v = viewSql(tx.who, "portal_projects");
  return tx.one(`SELECT v.id FROM (${v.sql}) v WHERE v.id=? LIMIT 1`, ...v.params, id);
}
/** The next free task number of a project, such as TCS-12. */
export async function nextTaskKey(tx: Tx, id: any): Promise<string | null> {
  const p = await tx.one("SELECT code FROM studio_projects WHERE id=?", id);
  if (p?.code == null) return null;
  const used = (await tx.ask("SELECT `key` FROM studio_tasks WHERE project_id=?", id)).map((t) => String(t.key ?? "")).filter((k) => k.startsWith(`${p.code}-`) && /^\d+$/.test(k.slice(p.code.length + 1)));
  return `${p.code}-${Math.max(0, ...used.map((k) => Number(k.slice(p.code.length + 1)))) + 1}`;
}
/** A time as MySQL compares it. */
export const sqlTime = (t: string): string => { const m = /^(.*?T[\d:]+)(\.\d+)?(Z|[+-].*)$/.exec(String(t).replace(" ", "T"))!; return `${new Date(`${m[1]}${m[3]}`).toISOString().slice(0, 19).replace("T", " ")}${m[2] ?? ""}`; };
/** Now, or this many seconds from now. */
export const later = (seconds = 0): string => { const t = stamp(); return new Date(Date.parse(t) + seconds * 1000).toISOString().slice(0, 23) + t.slice(23); };
export const indiaToday = (): string => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
const wrong = (kind: string, v: string): never => { throw new Refused(`invalid input syntax for type ${kind}: "${v}"`, kind === "date" ? "22007" : "22P02"); };
export const castNumber = (v: string | null): number | null => (v === null ? null : /^\s*[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?\s*$/i.test(v) ? Number(v) : wrong("numeric", v));
export const castDate = (v: string | null): string | null => (v === null ? null : /^\s*\d{4}-\d\d-\d\d/.test(v) && !Number.isNaN(Date.parse(v.trim().slice(0, 10))) ? v.trim().slice(0, 10) : wrong("date", v));

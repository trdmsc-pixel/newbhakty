/** Brings the studio's own database in line with Supabase: reads every table there (never writes there) and changes only the rows that differ here. */
import type { Connection } from "mysql2/promise";
import { brokenLinks, fingerprint, prepare, readTable, type Row } from "./copy.js";
import { AUTH_USERS, createAll, PRIVATE, q, type Schema, type Table } from "./ddl.js";
import { toMysql } from "./values.js";

export type From = { url: string; key: string; fetch: typeof fetch };
export type MirrorReport = { table: string; rows: number; added: number; changed: number; removed: number; left: number };

async function get(f: From, path: string, init: RequestInit = {}): Promise<any> {
  for (let again = 0; ; again++) {
    try {
      const r = await f.fetch(`${f.url}/rest/v1/${path}`, { ...init, headers: { apikey: f.key, authorization: `Bearer ${f.key}`, "content-type": "application/json", prefer: "count=exact" }, signal: AbortSignal.timeout(30_000) });
      if (r.ok || r.status === 206) return { rows: await r.json(), total: Number(r.headers.get("content-range")?.split("/")[1]) };
      throw new Error(`${path.split("?")[0]}: ${r.status}`);
    } catch (e) { if (again === 2) throw e; await new Promise((ok) => setTimeout(ok, 1000 * (again + 1))); }
  }
}
const keyOf = (t: Table) => t.constraints.find((k) => k.kind === "p")!.columns;
async function all(f: From, name: string, t: Table): Promise<Row[]> {
  const cols = t.columns.map((c) => c.name).join(","), order = keyOf(t).map((k) => `${k}.asc`).join(","), out: Row[] = [];
  for (;;) {
    const { rows, total } = await get(f, `${name}?select=${cols}&order=${order}&offset=${out.length}&limit=500`);
    out.push(...rows);
    if (out.length >= total || !rows.length) { if (out.length !== total) throw new Error(`${name}: ${out.length} of ${total} rows read`); return out; }
  }
}
/** Makes one table hold exactly `want`. */
async function settle(db: Connection, name: string, t: Table, want: Row[]): Promise<MirrorReport> {
  const key = keyOf(t), cols = t.columns.filter((c) => !c.generated), id = (r: Row) => JSON.stringify(key.map((k) => r[k])), at = key.map((k) => `${q(k)}=?`).join(" AND ");
  const vals = (r: Row) => key.map((k) => toMysql(t.columns.find((c) => c.name === k)!, r[k]));
  const have = new Map((await readTable(db, name, t)).map((r) => [id(r), r])), report = { table: name, rows: want.length, added: 0, changed: 0, removed: 0, left: 0 }, fresh: Row[] = [], wanted = new Set(want.map(id));
  // First what goes away, so a name or number that moved to another row is free again.
  for (const [k, r] of have) if (!wanted.has(k)) { await db.query(`DELETE FROM ${q(name)} WHERE ${at}`, vals(r)); report.removed++; }
  for (const r of want) {
    const old = have.get(id(r));
    if (!old) fresh.push(r);
    else if (fingerprint(t, old) !== fingerprint(t, r)) { await db.query(`DELETE FROM ${q(name)} WHERE ${at}`, vals(r)); fresh.push(r); report.changed++; }
  }
  report.added = fresh.length - report.changed;
  for (let i = 0; i < fresh.length; i += 50) { const part = fresh.slice(i, i + 50); await db.query(`INSERT INTO ${q(name)} (${cols.map((c) => q(c.name)).join(",")}) VALUES ${part.map(() => `(${cols.map(() => "?").join(",")})`).join(",")}`, part.flatMap((r) => cols.map((c) => toMysql(c, r[c.name])))); }
  // Read back and compare every value.
  const now = new Map((await readTable(db, name, t)).map((r) => [id(r), fingerprint(t, r)]));
  report.left = want.filter((r) => now.get(id(r)) !== fingerprint(t, r)).length + (now.size - wanted.size);
  return report;
}
/** Makes the tables if the database is empty; a database with other things in it is refused. */
export async function ensureTables(db: Connection, schema: Schema): Promise<boolean> {
  const names = new Set((await db.query<any[]>("SELECT table_name n FROM information_schema.tables WHERE table_schema=DATABASE()"))[0].map((r) => r.n)), need = [...Object.keys(PRIVATE), ...Object.keys(schema)];
  if (need.every((n) => names.has(n)) && names.has("studio_live_people")) return false;
  if (names.size) throw new Error(`The database is only partly set up (${names.size} tables).`);
  for (const s of createAll(schema)) await db.query(s);
  return true;
}
export type Logins = { users: Row[]; owners: { studio: string[]; site: string[] } };
export async function mirror(db: Connection, schema: Schema, from: From): Promise<{ made: boolean; tables: MirrorReport[]; broken: string[]; logins: Logins }> {
  await prepare(db);
  const [[lock]] = await db.query<any[]>("SELECT GET_LOCK(CONCAT(DATABASE(),' mirror'),0) n");
  if (Number(lock.n) !== 1) throw new Error("A copy is already running.");
  const beat = setInterval(() => { db.ping().catch(() => {}); }, 5000); // reading takes a while; the host closes connections that stay quiet
  try {
    const made = await ensureTables(db, schema), logins = (await get(from, "rpc/studio_move_logins", { method: "POST", body: "{}" })).rows as Logins;
    const read: [string, Table, Row[]][] = [["auth_users", AUTH_USERS, logins.users]], names = Object.keys(schema);
    for (let i = 0; i < names.length; i += 6) read.push(...(await Promise.all(names.slice(i, i + 6).map(async (n) => [n, schema[n], await all(from, n, schema[n])] as [string, Table, Row[]]))));
    await db.query("SET foreign_key_checks=0");
    const tables: MirrorReport[] = [];
    await db.beginTransaction();
    try { for (const [n, t, rows] of read) tables.push(await settle(db, n, t, rows)); await db.commit(); } catch (e) { await db.rollback(); throw e; }
    await db.query("SET foreign_key_checks=1");
    return { made, tables, broken: await brokenLinks(db, { auth_users: AUTH_USERS, ...schema }), logins };
  } finally { clearInterval(beat); await db.query("SELECT RELEASE_LOCK(CONCAT(DATABASE(),' mirror'))").catch(() => {}); }
}

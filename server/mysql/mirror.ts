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
      const r = await f.fetch(`${f.url}/rest/v1/${path}`, { ...init, headers: { apikey: f.key, authorization: `Bearer ${f.key}`, "content-type": "application/json", prefer: "count=exact", "x-studio-move": "1" }, signal: AbortSignal.timeout(30_000) });
      if (r.status === 204) return { rows: null, total: 0 };
      if (r.ok || r.status === 206) return { rows: await r.json(), total: Number(r.headers.get("content-range")?.split("/")[1]) };
      throw new Error(`${path.split("?")[0]}: ${r.status} ${String((await r.json().catch(() => null))?.message || "").slice(0, 120)}`);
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

export type BackReport = { rows: number; sent: number; takenOut: number; left: string[]; logins: number; keys: number };
/**
 * The way back: makes Supabase hold exactly what the own database holds. Changes only rows that differ; Supabase keeps a copy of everything it replaces.
 * Can be stopped and started again at any point. `readToken` reads the Google key of an account here.
 */
export async function carryBack(db: Connection, schema: Schema, to: From, readToken: (secretId: string) => Promise<string | null>): Promise<BackReport> {
  await prepare(db);
  const rpc = (name: string, body: any) => get(to, `rpc/${name}`, { method: "POST", body: JSON.stringify(body) }), out: BackReport = { rows: 0, sent: 0, takenOut: 0, left: [], logins: 0, keys: 0 };
  const beat = setInterval(() => { db.ping().catch(() => {}); }, 5000), print = (t: Table, r: Row) => fingerprint(t, r);
  try {
    const there = async () => ((await rpc("studio_move_logins", {})).rows as Logins).users;
    // Logins first: taking one out also touches rows that belong to it, and those are put right after.
    const mine = await readTable(db, "auth_users", AUTH_USERS), theirs = new Map((await there()).map((u) => [u.id, u]));
    if (!mine.length) throw new Error("The own database has no logins; nothing was changed.");
    for (const u of theirs.values()) if (!mine.some((m) => m.id === u.id)) { await rpc("studio_move_login", { p_user: u, p_remove: true }); out.logins++; }
    for (const u of mine) if (!theirs.has(u.id) || print(AUTH_USERS, theirs.get(u.id)!) !== print(AUTH_USERS, u)) { await rpc("studio_move_login", { p_user: u }); out.logins++; }
    const after = new Map((await there()).map((u) => [u.id, print(AUTH_USERS, u)]));
    if (after.size !== mine.length || mine.some((u) => after.get(u.id) !== print(AUTH_USERS, u))) out.left.push("auth_users");
    const names = Object.keys(schema);
    const one = async (name: string) => {
      const t = schema[name], key = keyOf(t), id = (r: Row) => JSON.stringify(key.map((k) => r[k])), only = (r: Row) => Object.fromEntries(key.map((k) => [k, r[k]]));
      const kind = /^studio_(gmail|drive)_accounts$/.exec(name)?.[1], look = kind ? { ...t, columns: t.columns.filter((c) => c.name !== "refresh_token_secret_id") } : t; // each side names its keys itself
      const here = await readTable(db, name, t), had = new Map((await all(to, name, t)).map((r) => [id(r), r])), wanted = new Map(here.map((r) => [id(r), r]));
      const send = here.filter((r) => !had.has(id(r)) || print(look, had.get(id(r))!) !== print(look, r)).map((r) => (kind && r.refresh_token_secret_id && had.get(id(r))?.refresh_token_secret_id ? { ...r, refresh_token_secret_id: had.get(id(r))!.refresh_token_secret_id } : r));
      const gone = [...had.values()].filter((r) => !wanted.has(id(r))), del = [...gone, ...send.filter((r) => had.has(id(r)))].map(only);
      const parts: Row[][] = [[]]; let size = 0;
      for (const r of send) { const n = JSON.stringify(r).length; if (parts.at(-1)!.length >= 200 || (size + n > 2e6 && parts.at(-1)!.length)) { parts.push([]); size = 0; } parts.at(-1)!.push(r); size += n; }
      if (del.length || send.length) for (const [i, p] of parts.entries()) await rpc("studio_move_rows", { p_table: name, p_delete: i ? [] : del, p_insert: p });
      if (kind) for (const r of [...here, ...gone]) {
        const live = wanted.has(id(r)) && r.refresh_token_secret_id, before = had.get(id(r))?.refresh_token_secret_id;
        await rpc("studio_move_key", { p_kind: kind, p_account: r.id, p_token: live ? await readToken(r.refresh_token_secret_id) : null, p_forgotten: live ? null : before ?? null }); if (live) out.keys++;
      }
      const now = del.length || send.length ? new Map((await all(to, name, t)).map((r) => [id(r), print(look, r)])) : new Map([...had].map(([k, r]) => [k, print(look, r)]));
      if (now.size !== here.length || here.some((r) => now.get(id(r)) !== print(look, r))) out.left.push(name);
      out.rows += here.length; out.sent += send.length; out.takenOut += gone.length;
    };
    for (let i = 0; i < names.length; i += 6) await Promise.all(names.slice(i, i + 6).map(one));
    return out;
  } finally { clearInterval(beat); }
}

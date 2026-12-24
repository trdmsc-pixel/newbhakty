/**
 * Every change to MySQL goes through here, inside one transaction, so the studio's automatic rules
 * (updated times, client notifications, invoice totals…) always run, in the same order as in Postgres.
 */
import type { Pool, PoolConnection } from "mysql2/promise";
import { PRIVATE, isArray, isJson, q, type Column, type Schema } from "./ddl.js";
import { fromMysql, toMysql } from "./values.js";
import type { Action, Sql, Who } from "./rules.js";

export type Row = Record<string, any>;
export type Changed = { table: string; action: Action; next: Row | null; prev: Row | null };
export type Broadcast = { topic: string; event: string; payload: any };
/** `named`: the columns the change asked for (Postgres looks at these for "update of" rules). `direct`: sent by a signed-in person, not by one of our functions. */
export type Change = { tx: Tx; table: string; action: Action; next: Row; prev: Row; named: Set<string>; direct: boolean };
export type Hooks = { before(c: Change): Promise<void>; after(c: Change): Promise<void> };
export type Options = { direct?: boolean; allow?: (row: Row) => Promise<void> };

/** An error meant for the person, like `raise exception` in Postgres. */
export class Refused extends Error {
  constructor(message: string, public state = "P0001") { super(message); }
}
export const canon = (v: any): any => (Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v ?? null);
export const differs = (a: any, b: any) => (a ?? null) !== (b ?? null) && JSON.stringify(canon(a)) !== JSON.stringify(canon(b));

/** Rounds like a bank and like Postgres: 1.005 → 1.01, -2.5 → -3. */
export function round(n: number, digits = 2): number {
  const s = String(Number(Math.abs(n).toPrecision(15))), r = /e/.test(s) ? Number(Math.abs(n).toFixed(digits)) : Number(`${Math.round(Number(`${s}e${digits}`))}e-${digits}`);
  return n < 0 ? -r || 0 : r;
}
/** The form a value has after being stored and read back. */
export function tidy(c: Column, v: any): any {
  if (v === null || v === undefined) return null;
  const scale = /^numeric\(\d+,(\d+)\)$/.exec(c.type);
  if (scale) return round(Number(v), Number(scale[1]));
  return isJson(c.type) || isArray(c.type) ? JSON.parse(JSON.stringify(v)) : fromMysql(c, toMysql(c, v));
}
let last = 0;
/** Now, always a little later than the previous answer, so "newest first" stays right. */
export function stamp(): string {
  last = Math.max(last + 1, Date.now() * 1000);
  return new Date(Math.floor(last / 1000)).toISOString().slice(0, 23) + String(last % 1000).padStart(3, "0") + "+00:00";
}
const short = (t: string) => t.replace(/(\.\d*?)0+(?=\+)/, "$1").replace(/\.(?=\+)/, "");

export function defaultValue(c: Column, uid: string | null, now: string): any {
  const d = c.default;
  if (d == null) return null;
  if (d === "auth.uid()") return uid;
  if (/^(now\(\)|clock_timestamp\(\)|timezone\()/.test(d)) return tidy(c, d.startsWith("clock") ? stamp() : now);
  if (d === "CURRENT_DATE") return now.slice(0, 10);
  if (d === "gen_random_uuid()") return crypto.randomUUID();
  if (d === "true" || d === "false") return d === "true";
  const lit = /^'((?:[^']|'')*)'::/.exec(d);
  if (!lit) return Number(d.replace(/[()]|::\w+/g, ""));
  const v = lit[1].replace(/''/g, "'");
  if (isJson(c.type)) return JSON.parse(v);
  if (isArray(c.type)) return v === "{}" ? [] : v.slice(1, -1).split(",").map((x) => (/int/.test(c.type) ? Number(x) : x.replace(/^"|"$/g, "")));
  return tidy(c, v);
}

type Child = { table: string; column: string; rule: string; name: string };
const childrenOf = new WeakMap<Schema, Map<string, Child[]>>();
function children(schema: Schema, table: string): Child[] {
  let all = childrenOf.get(schema);
  if (!all) {
    childrenOf.set(schema, (all = new Map()));
    for (const [t, d] of Object.entries(schema)) for (const k of d.constraints) if (k.kind === "f") all.set(k.refTable!, [...(all.get(k.refTable!) || []), { table: t, column: k.columns[0], rule: k.onDelete || "a", name: k.name }]);
  }
  return all.get(table) || [];
}

export class Tx {
  readonly now = short(stamp());
  readonly changes: Changed[] = [];
  readonly sends: Broadcast[] = [];
  readonly flags = new Set<string>();
  private waiting: Change[] | null = null;
  constructor(readonly db: PoolConnection, readonly schema: Schema, readonly who: Who, private hooks?: Hooks) {}

  columns = (t: string): Column[] => (PRIVATE[t] ?? this.schema[t]).columns;
  key = (t: string): string[] => (PRIVATE[t] ?? this.schema[t]).constraints.find((k) => k.kind === "p")!.columns;
  column = (t: string, n: string): Column => { const c = this.columns(t).find((x) => x.name === n); if (!c) throw new Error(`column ${t}.${n} does not exist`); return c; };

  /** Any question. Values arrive as MySQL gives them (numbers with decimals as text). */
  async ask(sql: string, ...params: any[]): Promise<Row[]> { return (await this.db.query<any[]>(sql, params))[0]; }
  async one(sql: string, ...params: any[]): Promise<Row | null> { return (await this.ask(sql, ...params))[0] ?? null; }
  async num(sql: string, ...params: any[]): Promise<number> { const r = await this.one(sql, ...params); return Number(r ? Object.values(r)[0] ?? 0 : 0); }
  async has(sql: string, ...params: any[]): Promise<boolean> { return (await this.ask(`${sql} LIMIT 1`, ...params)).length > 0; }
  /** Whole rows of a table (as `t`), in the form the app knows. */
  async rows(table: string, rest: string, ...params: any[]): Promise<Row[]> {
    const cols = this.columns(table);
    return (await this.ask(`SELECT ${cols.map((c) => `t.${q(c.name)}`).join(", ")} FROM ${q(table)} t ${rest}`, ...params)).map((r) => Object.fromEntries(cols.map((c) => [c.name, fromMysql(c, r[c.name])])));
  }
  async row(table: string, rest: string, ...params: any[]): Promise<Row | null> { return (await this.rows(table, `${rest}${/\bLIMIT\b/i.test(rest) ? "" : / FOR UPDATE$/.test(rest) ? "" : " LIMIT 1"}`, ...params))[0] ?? null; }
  get(table: string, id: any): Promise<Row | null> { return id == null ? Promise.resolve(null) : this.row(table, `WHERE t.${q(this.key(table)[0])}=?`, id); }

  byKey(t: string, row: Row): Sql { const k = this.key(t); return { sql: k.map((n) => `t.${q(n)}=?`).join(" AND "), params: k.map((n) => toMysql(this.column(t, n), row[n])) }; }

  /** Follow-up rules wait until the whole change is done, as in Postgres. */
  async statement<T>(work: () => Promise<T>): Promise<T> {
    const outer = this.waiting, mine: Change[] = (this.waiting = []);
    try {
      const out = await work();
      this.waiting = null;
      for (const c of mine) await this.hooks?.after(c);
      return out;
    } finally { this.waiting = outer; }
  }
  private done(c: Change) { this.changes.push({ table: c.table, action: c.action, next: c.action === "delete" ? null : c.next, prev: c.action === "insert" ? null : c.prev }); this.waiting!.push(c); }
  /** Rules that run before a change. What they write themselves is a change of its own. */
  private async first(c: Change) { const outer = this.waiting; this.waiting = null; try { await this.hooks?.before(c); } finally { this.waiting = outer; } }
  private inside<T>(work: () => Promise<T>): Promise<T> { return this.waiting ? work() : this.statement(work); }

  /** A complete new row: given values plus defaults. */
  fresh(table: string, given: Row): Row {
    for (const n of Object.keys(given)) this.column(table, n);
    return Object.fromEntries(this.columns(table).filter((c) => !c.generated).map((c) => [c.name, given[c.name] !== undefined ? tidy(c, given[c.name]) : defaultValue(c, this.who.uid, this.now)]));
  }
  async insert(table: string, given: Row, o: Options = {}): Promise<Row> {
    return this.inside(async () => {
      const next = this.fresh(table, given), cols = this.columns(table).filter((c) => !c.generated);
      const change: Change = { tx: this, table, action: "insert", next, prev: {}, named: new Set(cols.map((c) => c.name)), direct: Boolean(o.direct) };
      await this.first(change);
      for (const c of cols) if (c.notNull && next[c.name] === null) throw new Refused(`null value in column "${c.name}" of relation "${table}" violates not-null constraint`, "23502");
      await o.allow?.(next);
      await this.ask(`INSERT INTO ${q(table)} (${cols.map((c) => q(c.name)).join(",")}) VALUES (${cols.map(() => "?").join(",")})`, ...cols.map((c) => toMysql(c, next[c.name])));
      const k = this.byKey(table, next);
      change.next = (await this.row(table, `WHERE ${k.sql}`, ...k.params))!;
      this.done(change);
      return change.next;
    });
  }
  /** What a new row would look like after the automatic rules, without saving it. */
  async proposed(table: string, given: Row, o: Options = {}): Promise<Row> {
    const next = this.fresh(table, given);
    await this.first({ tx: this, table, action: "insert", next, prev: {}, named: new Set(Object.keys(next)), direct: Boolean(o.direct) });
    await o.allow?.(next);
    return next;
  }
  /** Changes one known row. */
  async change(table: string, prev: Row, patch: Row, o: Options = {}): Promise<Row> {
    return this.inside(async () => {
      const next: Row = { ...prev };
      for (const [n, v] of Object.entries(patch)) if (v !== undefined) next[n] = tidy(this.column(table, n), v);
      const change: Change = { tx: this, table, action: "update", next, prev, named: new Set(Object.keys(patch).filter((n) => patch[n] !== undefined)), direct: Boolean(o.direct) };
      await this.first(change);
      const cols = this.columns(table).filter((c) => !c.generated), set = cols.filter((c) => differs(next[c.name], prev[c.name]));
      for (const c of set) if (c.notNull && next[c.name] === null) throw new Refused(`null value in column "${c.name}" of relation "${table}" violates not-null constraint`, "23502");
      await o.allow?.(next);
      if (set.length) {
        const k = this.byKey(table, prev), n = this.byKey(table, next);
        await this.ask(`UPDATE ${q(table)} t SET ${set.map((c) => `t.${q(c.name)}=?`).join(",")} WHERE ${k.sql}`, ...set.map((c) => toMysql(c, next[c.name])), ...k.params);
        change.next = (await this.row(table, `WHERE ${n.sql}`, ...n.params))!;
      }
      this.done(change);
      return change.next;
    });
  }
  /** Changes every matching row; `patch` may look at the row as it is. */
  async update(table: string, where: string, params: any[], patch: Row | ((r: Row) => Row), o: Options = {}): Promise<Row[]> {
    return this.inside(async () => {
      const out: Row[] = [];
      for (const r of await this.rows(table, `WHERE ${where} FOR UPDATE`, ...params)) out.push(await this.change(table, r, typeof patch === "function" ? patch(r) : patch, o));
      return out;
    });
  }
  /** Removes rows and does to linked rows what the links say: remove them, or empty the link. */
  async remove(table: string, rows: Row[], o: Options = {}): Promise<void> {
    await this.inside(async () => {
      const links = children(this.schema, table);
      for (const prev of rows) {
        const change: Change = { tx: this, table, action: "delete", next: {}, prev, named: new Set(), direct: Boolean(o.direct) };
        await this.first(change);
        const k = this.byKey(table, prev);
        if (links.length) await this.ask("SET foreign_key_checks=0");
        try { await this.ask(`DELETE t FROM ${q(table)} t WHERE ${k.sql}`, ...k.params); } finally { if (links.length) await this.ask("SET foreign_key_checks=1"); }
        this.done(change);
      }
      const id = this.key(table)[0], ids = rows.map((r) => r[id]);
      if (!ids.length) return;
      const list = ids.map(() => "?").join(",");
      for (const l of links.filter((x) => x.rule === "c")) await this.statement(async () => this.remove(l.table, await this.rows(l.table, `WHERE t.${q(l.column)} IN (${list})`, ...ids)));
      for (const l of links.filter((x) => x.rule === "n")) await this.statement(async () => { await this.update(l.table, `t.${q(l.column)} IN (${list})`, ids, { [l.column]: null }); });
      for (const l of links.filter((x) => x.rule !== "c" && x.rule !== "n")) if (await this.has(`SELECT 1 FROM ${q(l.table)} t WHERE t.${q(l.column)} IN (${list})`, ...ids))
        throw new Refused(`update or delete on table "${table}" violates foreign key constraint "${l.name}" on table "${l.table}"`, "23503");
    });
  }
  /** Work that may fail without spoiling the rest. */
  async attempt<T>(work: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: any }> {
    const n = `s${this.flags.size}_${Math.random().toString(36).slice(2, 8)}`, c = this.changes.length, s = this.sends.length;
    await this.ask(`SAVEPOINT ${n}`);
    try { return { ok: true, value: await work() }; }
    catch (error: any) {
      if ([1213, 1020].includes(error?.errno)) throw error;
      await this.ask(`ROLLBACK TO SAVEPOINT ${n}`); this.changes.length = c; this.sends.length = s;
      return { ok: false, error };
    }
  }
}

export type Shop = { pool: Pool; schema: Schema; hooks?: Hooks; onChange?(changes: Changed[], sends: Broadcast[]): void };
/** One transaction. When two meet, the later one starts again from nothing. */
export async function transact<T>(shop: Shop, who: Who, work: (tx: Tx) => Promise<T>, keep: (out: T, tx: Tx) => boolean = () => true): Promise<T> {
  for (let again = 0; ; again++) {
    const db = await shop.pool.getConnection();
    try {
      await db.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");
      await db.beginTransaction();
      const tx = new Tx(db, shop.schema, who, shop.hooks), out = await work(tx);
      if (!keep(out, tx)) { await db.rollback(); return out; }
      await db.commit();
      if (tx.changes.length || tx.sends.length) try { shop.onChange?.(tx.changes, tx.sends); } catch (e) { console.error("live update failed", e); }
      return out;
    } catch (e: any) {
      await db.rollback().catch(() => {});
      if (![1213, 1020].includes(e?.errno) || again === 7) throw e;
    } finally { db.release(); }
    await new Promise((ok) => setTimeout(ok, 15 * 2 ** again * (1 + Math.random())));
  }
}

/**
 * Answers the app's database requests in the same language Supabase uses, but from MySQL.
 * The app's own code does not change: it sends the same request and gets the same answer.
 */
import type { Pool, PoolConnection } from "mysql2/promise";
import { isArray, isJson, q, type Column, type Schema } from "./ddl.js";
import { fromMysql, toMysql } from "./values.js";
import { and, granted, or, readable, rowRule, type Action, type Sql, type Who } from "./rules.js";
import { viewSql } from "./views.js";

export type Row = Record<string, any>;
export type RestRequest = { method: string; table: string; query: [string, string][]; headers: Record<string, string | undefined>; body?: any };
export type RestAnswer = { status: number; headers: Record<string, string>; body: any };
/** What Postgres triggers do today: `before` may change the new row, `after` does follow-up work, both in the same transaction. */
export type Hooks = {
  before?(ctx: WriteContext, table: string, action: Action, next: Row | null, prev: Row | null): Promise<Row | null | void>;
  after?(ctx: WriteContext, table: string, action: Action, next: Row | null, prev: Row | null): Promise<void>;
};
export type WriteContext = { db: PoolConnection; who: Who; now: string };
export type Changed = { table: string; action: Action; next: Row | null; prev: Row | null };
export type Engine = { pool: Pool; schema: Schema; views: Record<string, Column[]>; hooks?: Hooks; onChange?(c: Changed[]): void; /** Local checks only: `Prefer: tx=rollback` answers without keeping anything. */ tryOnly?: boolean };

export class RestError extends Error {
  constructor(public status: number, public code: string, message: string, public details: string | null = null, public hint: string | null = null) { super(message); }
}
const MAX_ROWS = 1000; // the same page size as today
const denied = (w: Who, t: string, view = false) => new RestError(w.role === "anon" ? 401 : 403, "42501", `permission denied for ${view ? "view" : "table"} ${t}`);

/* ---------- reading the request ---------- */
type Path = { column: string; keys: { key: string; text: boolean }[] };
type Field = { kind: "column"; path: Path; alias: string | null; cast?: string } | { kind: "all" } | { kind: "embed"; table: string; alias: string | null; hint?: string; inner: boolean; fields: Field[] };
type Filter = { kind: "test"; path: Path; not: boolean; op: string; value: string } | { kind: "and" | "or"; not: boolean; parts: Filter[] };

function split(s: string, by = ","): string[] {
  const out: string[] = []; let depth = 0, quoted = false, cur = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) { cur += c; if (c === "\\") cur += s[++i] ?? ""; else if (c === '"') quoted = false; continue; }
    if (c === '"') quoted = true;
    else if (c === "(" || c === "{") depth++;
    else if (c === ")" || c === "}") depth--;
    if (c === by && !depth) { out.push(cur); cur = ""; } else cur += c;
  }
  if (cur || out.length) out.push(cur);
  return out;
}
const bad = (what: string) => new RestError(400, "PGRST100", `"failed to parse ${what}"`);
function parsePath(s: string): Path {
  const m = /^("?)([A-Za-z_][\w$]*)\1((?:->>?[^->]+)*)$/.exec(s.trim());
  if (!m) throw bad(`column (${s})`);
  return { column: m[2], keys: [...m[3].matchAll(/->(>?)([^->]+)/g)].map((k) => ({ text: Boolean(k[1]), key: k[2].replace(/^["']|["']$/g, "") })) };
}
export function parseSelect(s: string): Field[] {
  return split(s.replace(/\s+/g, "")).filter(Boolean).map((part): Field => {
    if (part === "*") return { kind: "all" };
    const embed = /^(?:([\w$]+):)?([\w$]+)((?:![\w$]+)*)\((.*)\)$/.exec(part);
    if (embed) {
      const marks = embed[3].split("!").filter(Boolean);
      return { kind: "embed", alias: embed[1] || null, table: embed[2], inner: marks.includes("inner"), hint: marks.find((x) => x !== "inner" && x !== "left"), fields: parseSelect(embed[4]) };
    }
    const m = /^(?:([\w$]+):(?!:))?(.+?)(?:::(\w+))?$/.exec(part);
    if (!m) throw bad(`select parameter (${s})`);
    return { kind: "column", alias: m[1] || null, path: parsePath(m[2]), cast: m[3] };
  });
}
const OPS = /^(eq|neq|gt|gte|lt|lte|like|ilike|is|in|cs|cd|ov|match|imatch|isdistinct)\.([\s\S]*)$/;
function parseTest(path: string, s: string): Filter {
  const not = s.startsWith("not."), m = OPS.exec(not ? s.slice(4) : s);
  if (!m) throw bad(`filter (${s})`);
  return { kind: "test", path: parsePath(path), not, op: m[1], value: m[2] };
}
function parseLogic(kind: "and" | "or", not: boolean, s: string): Filter {
  const m = /^\(([\s\S]*)\)$/.exec(s.trim());
  if (!m) throw bad(`logic tree (${s})`);
  return { kind, not, parts: split(m[1]).map((p) => {
    const g = /^(not\.)?(and|or)(\([\s\S]*\))$/.exec(p.trim());
    if (g) return parseLogic(g[2] as "and" | "or", Boolean(g[1]), g[3]);
    const t = /^((?:"?[\w$]+"?)(?:->>?[^.]+)*)\.([\s\S]+)$/.exec(p.trim());
    if (!t) throw bad(`logic tree (${s})`);
    const f = parseTest(t[1], t[2]);
    if (f.kind === "test" && f.op !== "in" && f.op !== "cs" && f.op !== "cd" && f.op !== "ov") f.value = unquote(f.value);
    return f;
  }) };
}
const unquote = (s: string) => (/^"[\s\S]*"$/.test(s) ? s.slice(1, -1).replace(/\\(.)/g, "$1") : s);
/** `{a,"b,c"}` → ["a","b,c"] */
function pgArray(s: string): any[] {
  if (!/^\{[\s\S]*\}$/.test(s)) throw new RestError(400, "22P02", `malformed array literal: "${s}"`);
  return split(s.slice(1, -1)).map((v) => (v === "NULL" ? null : unquote(v)));
}

/* ---------- values ---------- */
const UUID = /^\{?[0-9a-f]{8}-?([0-9a-f]{4}-?){3}[0-9a-f]{12}\}?$/i;
export function check(c: Column, v: any): any {
  if (v === null || v === undefined) return null;
  const wrong = (type = c.type) => new RestError(400, "22P02", `invalid input syntax for type ${type}: "${v}"`);
  if (c.type === "uuid") { if (!UUID.test(String(v))) throw wrong(); return v; }
  if (["integer", "smallint", "bigint"].includes(c.type)) {
    if (!/^\s*[+-]?\d+\s*$/.test(String(v))) throw wrong();
    if (c.type !== "bigint" && Math.abs(Number(v)) > (c.type === "integer" ? 2147483647 : 32767)) throw new RestError(400, "22003", `value "${v}" is out of range for type ${c.type}`);
    return String(v).trim();
  }
  if (c.type.startsWith("numeric")) { if (!/^\s*[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?\s*$/i.test(String(v))) throw wrong("numeric"); return Number.isInteger(Number(v)) || !/e/i.test(String(v)) ? String(v).trim() : Number(v); }
  if (c.type === "boolean") { if (!/^(true|false|t|f|yes|no|on|off|1|0)$/i.test(String(v))) throw wrong(); return /^(true|t|yes|on|1)$/i.test(String(v)); }
  if (c.type === "date") {
    const m = /^(\d{4}-\d\d-\d\d)([T ].*)?$/.exec(String(v)); if (!m || Number.isNaN(Date.parse(m[1]))) throw new RestError(400, "22007", `invalid input syntax for type date: "${v}"`);
    return m[1];
  }
  if (c.type.startsWith("timestamp")) { try { toMysql(c, v); } catch (e: any) { throw new RestError(400, "22007", e.message); } return v; }
  if (c.enum && !c.enum.includes(String(v))) throw wrong();
  if (isArray(c.type)) { const a = typeof v === "string" ? pgArray(v) : v; if (!Array.isArray(a)) throw new RestError(400, "22P02", "expected JSON array"); return /int|numeric/.test(c.type) ? a.map(Number) : /^text/.test(c.type) ? a.map((x) => (x === null ? null : typeof x === "object" ? JSON.stringify(x) : String(x))) : a; }
  return v;
}
function dig(v: any, path: Path): any {
  for (const k of path.keys) {
    v = v === null || typeof v !== "object" ? null : (Array.isArray(v) && /^-?\d+$/.test(k.key) ? v.at(Number(k.key)) : v[k.key]) ?? null;
    if (k.text && v !== null) v = typeof v === "object" ? JSON.stringify(v) : String(v);
  }
  return v;
}

/* ---------- questions ---------- */
type Shape = { name: string; columns: Column[]; view: boolean };
export class Rest {
  constructor(private e: Engine) {}
  /** The alphabet rules used for sorting names: the best one this MySQL server knows. */
  private words = "";
  private async alphabet() {
    if (this.words) return;
    const best = ["utf8mb4_uca1400_nopad_as_cs", "utf8mb4_0900_as_cs", "utf8mb4_unicode_520_nopad_ci", "utf8mb4_unicode_520_ci"];
    for (const c of best) { try { await this.e.pool.query(`SELECT 'a' COLLATE ${c}`); this.words = c; return; } catch (e: any) { if (e?.errno !== 1273) throw e; } }
  }

  shape(name: string): Shape {
    if (this.e.schema[name]) return { name, columns: this.e.schema[name].columns, view: false };
    if (this.e.views[name]) return { name, columns: this.e.views[name], view: true };
    throw new RestError(404, "PGRST205", `Could not find the table 'public.${name}' in the schema cache`);
  }
  private column(s: Shape, name: string): Column {
    const c = s.columns.find((x) => x.name === name);
    if (!c) throw new RestError(400, "42703", `column ${s.name}.${name} does not exist`);
    return c;
  }
  private from(w: Who, s: Shape, a: string): Sql {
    if (!s.view) return { sql: `${q(s.name)} ${a}`, params: [] };
    const v = viewSql(w, s.name);
    return { sql: `(${v.sql}) ${a}`, params: v.params };
  }
  private rule = (w: Who, s: Shape, action: Action, a: string): Sql => (s.view ? { sql: "1", params: [] } : rowRule(w, s.name, action, a));

  private test(w: Who, s: Shape, a: string, f: Filter): Sql {
    if (f.kind !== "test") {
      const parts = f.parts.map((p) => this.test(w, s, a, p));
      const x = f.kind === "and" ? and(...parts) : or(...parts);
      return f.not ? { sql: `NOT (${x.sql})`, params: x.params } : x;
    }
    const c = this.column(s, f.path.column);
    if (!readable(w, s.name, c)) throw denied(w, s.name);
    let col = `${a}.${q(c.name)}`, type: Column = c;
    if (f.path.keys.length) {
      const j = `JSON_EXTRACT(${col}, ${this.e.pool.escape("$" + f.path.keys.map((k) => (/^\d+$/.test(k.key) ? `[${k.key}]` : `."${k.key.replace(/["\\]/g, "")}"`)).join(""))})`;
      const text = f.path.keys.at(-1)!.text;
      col = text ? `(CASE WHEN JSON_TYPE(${j})='NULL' THEN NULL ELSE JSON_UNQUOTE(${j}) END COLLATE utf8mb4_nopad_bin)` : j;
      type = { name: c.name, type: text ? "text" : "jsonb" };
    }
    const val = (v: any, t = type) => toMysql(t, check(t, v));
    let out: Sql;
    switch (f.op) {
      case "eq": out = isJson(type.type) || isArray(type.type) ? { sql: `JSON_EQUALS(${col}, ?)`, params: [isArray(type.type) ? val(f.value) : f.value] } : { sql: `${col}=?`, params: [val(f.value)] }; break;
      case "neq": out = isJson(type.type) || isArray(type.type) ? { sql: `NOT JSON_EQUALS(${col}, ?)`, params: [isArray(type.type) ? val(f.value) : f.value] } : { sql: `${col}<>?`, params: [val(f.value)] }; break;
      case "gt": case "gte": case "lt": case "lte":
        out = { sql: `${type.type === "text" ? `${col} COLLATE ${this.words}` : col}${{ gt: ">", gte: ">=", lt: "<", lte: "<=" }[f.op]}?`, params: [val(f.value)] }; break;
      case "isdistinct": out = { sql: `NOT (${col}<=>?)`, params: [val(f.value)] }; break;
      case "like": case "ilike": {
        if (type.type !== "text") throw new RestError(404, "42883", `operator does not exist: ${type.type} ${f.op === "like" ? "~~" : "~~*"} unknown`);
        const p = f.value.replace(/\*/g, "%");
        out = f.op === "like" ? { sql: `${col} LIKE ?`, params: [p] } : { sql: `LOWER(${col}) LIKE LOWER(?)`, params: [p] }; break;
      }
      case "is": {
        const v = f.value.toLowerCase();
        if (v === "null" || v === "not_null") out = { sql: `${col} IS ${v === "null" ? "" : "NOT "}NULL`, params: [] };
        else if (v === "true" || v === "false") out = { sql: `(${col} IS NOT NULL AND ${col}=${v === "true" ? 1 : 0})`, params: [] };
        else throw bad(`filter (is.${f.value})`);
        break;
      }
      case "in": {
        const m = /^\(([\s\S]*)\)$/.exec(f.value); if (!m) throw bad(`filter (in.${f.value})`);
        const list = m[1] === "" ? [] : split(m[1]).map((v) => val(unquote(v)));
        out = list.length ? { sql: `${col} IN (${list.map(() => "?").join(",")})`, params: list } : { sql: `(${col} IS NOT NULL AND 0)`, params: [] }; break;
      }
      case "cs": out = { sql: `JSON_CONTAINS(${col}, ?)`, params: [isArray(type.type) ? val(f.value) : f.value] }; break;
      case "cd": out = { sql: `JSON_CONTAINS(?, ${col})`, params: [isArray(type.type) ? val(f.value) : f.value] }; break;
      case "ov": out = { sql: `JSON_OVERLAPS(${col}, ?)`, params: [val(f.value)] }; break;
      default: throw bad(`filter (${f.op})`);
    }
    return f.not ? { sql: `NOT (${out.sql})`, params: out.params } : out;
  }

  /** How two tables belong together, from the same links the database has. */
  private link(from: Shape, f: Extract<Field, { kind: "embed" }>) {
    const found: { mine: string[]; theirs: string[]; one: boolean; table: string }[] = [];
    const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
    for (const k of this.e.schema[from.name]?.constraints || []) if (k.kind === "f" && (k.refTable === f.table || k.name === f.table || (k.columns.length === 1 && k.columns[0] === f.table)) && (!f.hint || f.hint === k.name || k.columns.includes(f.hint))) found.push({ mine: k.columns, theirs: k.refColumns!, one: true, table: k.refTable! });
    if (!found.length) for (const k of this.e.schema[f.table]?.constraints || []) if (k.kind === "f" && k.refTable === from.name && (!f.hint || f.hint === k.name || k.columns.includes(f.hint)))
      found.push({ mine: k.refColumns!, theirs: k.columns, table: f.table, one: this.e.schema[f.table].constraints.some((u) => (u.kind === "p" || u.kind === "u") && sameSet(u.columns, k.columns)) });
    if (!found.length) throw new RestError(400, "PGRST200", `Could not find a relationship between '${from.name}' and '${f.table}' in the schema cache`);
    if (found.length > 1) throw new RestError(300, "PGRST201", `Could not embed because more than one relationship was found for '${from.name}' and '${f.table}'`);
    return found[0];
  }

  private filters(query: [string, string][], prefix = ""): Filter[] {
    const out: Filter[] = [];
    for (const [k0, v] of query) {
      if (!k0.startsWith(prefix)) continue;
      const k = k0.slice(prefix.length);
      if (["select", "order", "limit", "offset", "on_conflict", "columns"].includes(k)) continue;
      const g = /^(not\.)?(and|or)$/.exec(k);
      if (g) out.push(parseLogic(g[2] as "and" | "or", Boolean(g[1]), v));
      else if (/^"?[\w$]+"?(->>?[^.]+)*$/.test(k)) out.push(parseTest(k, v));
    }
    return out;
  }

  private where(w: Who, s: Shape, a: string, query: [string, string][], fields: Field[], prefix = ""): Sql {
    const parts = this.filters(query, prefix).map((f) => this.test(w, s, a, f));
    for (const f of fields) if (f.kind === "embed" && f.inner) {
      const l = this.link(s, f), t = this.shape(l.table), b = `${a}_${t.name.length}`;
      if (!granted(w, t.name, "select", t.view)) throw denied(w, t.name);
      const inner = and(this.rule(w, t, "select", b), this.where(w, t, b, query, f.fields, `${prefix}${f.alias || f.table}.`));
      const src = this.from(w, t, b);
      parts.push({ sql: `EXISTS (SELECT 1 FROM ${src.sql} WHERE ${l.mine.map((m, i) => `${b}.${q(l.theirs[i])}=${a}.${q(m)}`).join(" AND ")} AND ${inner.sql})`, params: [...src.params, ...inner.params] });
    }
    return and(...parts);
  }

  /** Names sort by alphabet rules. The first letters go first: MySQL ignores capitals when it sorts very long text. */
  private order(s: Shape, a: string, spec: string | undefined): string {
    if (!spec) return "";
    return " ORDER BY " + split(spec).map((o) => {
      const m = /^([^.]+)(?:\.(asc|desc))?(?:\.(nullsfirst|nullslast))?$/.exec(o.trim()); if (!m) throw bad(`order (${spec})`);
      const c = this.column(s, parsePath(m[1]).column), col = `${a}.${q(c.name)}`, desc = m[2] === "desc";
      const nullsFirst = m[3] ? m[3] === "nullsfirst" : desc, dir = desc ? " DESC" : "";
      return `${col} IS NULL${nullsFirst ? " DESC" : ""}, ${c.type === "text" ? `WEIGHT_STRING(LEFT(${col}, 120) COLLATE ${this.words})${dir}, ${col} COLLATE ${this.words}${dir}, ` : ""}${col}${dir}`;
    }).join(", ");
  }

  private async rows(db: Pool | PoolConnection, s: Shape, sql: string, params: any[]): Promise<Row[]> {
    const [r] = await db.query<any[]>(sql, params);
    return r.map((x) => Object.fromEntries(s.columns.filter((c) => c.name in x).map((c) => [c.name, fromMysql(c, x[c.name])])));
  }
  private columnsFor(w: Who, s: Shape, fields: Field[]): Column[] {
    if (fields.some((f) => f.kind === "all")) { if (s.columns.some((c) => !readable(w, s.name, c))) throw denied(w, s.name); return s.columns; }
    const names = new Set<string>();
    for (const f of fields) {
      if (f.kind === "column") { const c = this.column(s, f.path.column); if (!readable(w, s.name, c)) throw denied(w, s.name); names.add(c.name); }
      if (f.kind === "embed") this.link(s, f).mine.forEach((m) => names.add(m));
    }
    return s.columns.filter((c) => names.has(c.name));
  }

  /** Picks the asked-for fields and attaches rows of linked tables. */
  private async project(db: Pool | PoolConnection, w: Who, s: Shape, fields: Field[], rows: Row[], query: [string, string][], prefix = ""): Promise<Row[]> {
    const linked = new Map<Field, (r: Row) => any>();
    for (const f of fields) if (f.kind === "embed") {
      const l = this.link(s, f), t = this.shape(l.table), path = `${prefix}${f.alias || f.table}.`;
      if (!granted(w, t.name, "select", t.view)) throw denied(w, t.name);
      const key = (r: Row, c: string[]) => JSON.stringify(c.map((x) => r[x]));
      const wanted = new Map(rows.filter((r) => l.mine.every((m) => r[m] !== null)).map((r) => [key(r, l.mine), l.mine.map((m) => r[m])]));
      const groups = new Map<string, Row[]>();
      if (wanted.size) {
        const cols = t.columns.filter((c) => l.theirs.includes(c.name) || this.columnsFor(w, t, f.fields).includes(c));
        const src = this.from(w, t, "e"), cond = and(this.rule(w, t, "select", "e"), this.where(w, t, "e", query, f.fields, path));
        const get = (n: string) => query.find(([k]) => k === path + n)?.[1];
        const got = await this.rows(db, t, `SELECT ${cols.map((c) => `e.${q(c.name)}`).join(", ")} FROM ${src.sql} WHERE (${l.theirs.map((c) => `e.${q(c)}`).join(",")}) IN (${[...wanted].map(() => `(${l.theirs.map(() => "?").join(",")})`).join(",")}) AND ${cond.sql}${this.order(t, "e", get("order"))}`, [...src.params, ...[...wanted.values()].flat(), ...cond.params]);
        const done = await this.project(db, w, t, f.fields, got, query, path);
        got.forEach((g, i) => { const k = key(g, l.theirs), list = groups.get(k); if (list) list.push(done[i]); else groups.set(k, [done[i]]); });
      }
      linked.set(f, (r) => { const g = groups.get(key(r, l.mine)) || []; return l.one ? g[0] ?? null : g; });
    }
    return rows.map((r) => {
      const out: Row = {};
      for (const f of fields) {
        if (f.kind === "all") for (const c of s.columns) out[c.name] = r[c.name];
        else if (f.kind === "embed") out[f.alias || f.table] = linked.get(f)!(r);
        else { const v = dig(r[f.path.column], f.path); out[f.alias || f.path.keys.at(-1)?.key || f.path.column] = f.cast === "text" && v !== null ? String(v) : v; }
      }
      return out;
    });
  }

  /* ---------- answering ---------- */
  async handle(w: Who, r: RestRequest): Promise<RestAnswer> {
    try {
      await this.alphabet();
      const s = this.shape(r.table), prefer = (r.headers.prefer || "").split(",").map((x) => x.trim());
      const fields = parseSelect(r.query.find(([k]) => k === "select")?.[1] || "*");
      const single = /vnd\.pgrst\.object\+json/.test(r.headers.accept || "");
      const finish = (status: number, rows: Row[], range: string): RestAnswer => {
        const type = single ? "application/vnd.pgrst.object+json; charset=utf-8" : "application/json; charset=utf-8";
        if (single && rows.length !== 1) throw new RestError(406, "PGRST116", "Cannot coerce the result to a single JSON object", `The result contains ${rows.length} rows`);
        return { status, headers: { "content-type": type, "content-range": range }, body: r.method === "HEAD" ? null : single ? rows[0] : rows };
      };
      if (r.method === "GET" || r.method === "HEAD") {
        if (!granted(w, s.name, "select", s.view)) throw denied(w, s.name, s.view);
        const get = (k: string) => r.query.find(([x]) => x === k)?.[1];
        const cols = this.columnsFor(w, s, fields), src = this.from(w, s, "t");
        const cond = and(this.rule(w, s, "select", "t"), this.where(w, s, "t", r.query, fields));
        const range = /^(\d+)-(\d*)$/.exec(r.headers.range || "");
        const offset = Number(get("offset") ?? range?.[1] ?? 0) || 0;
        const asked = get("limit") ?? (range?.[2] ? String(Number(range[2]) - offset + 1) : undefined);
        const limit = Math.min(asked === undefined ? MAX_ROWS : Math.max(0, Number(asked)), MAX_ROWS);
        const base = `FROM ${src.sql} WHERE ${cond.sql}`, params = [...src.params, ...cond.params];
        const wantsCount = prefer.find((p) => p.startsWith("count="));
        const [rows, count] = await Promise.all([
          r.method === "HEAD" && wantsCount ? [] : this.rows(this.e.pool, s, `SELECT ${cols.map((c) => `t.${q(c.name)}`).join(", ") || "1"} ${base}${this.order(s, "t", get("order"))} LIMIT ${limit} OFFSET ${offset}`, params),
          wantsCount ? this.e.pool.query<any[]>(`SELECT COUNT(*) n ${base}`, params).then(([x]) => Number(x[0].n)) : null,
        ]);
        const n = r.method === "HEAD" && count !== null ? Math.max(0, Math.min(limit, count - offset)) : rows.length;
        if (count !== null && offset > 0 && offset > count) throw new RestError(416, "PGRST103", "Requested range not satisfiable", `An offset of ${offset} was requested, but there are only ${count} rows.`);
        const out = r.method === "HEAD" ? [] : await this.project(this.e.pool, w, s, fields, rows, r.query);
        const status = count !== null && n < count ? 206 : 200;
        const span = `${n ? `${offset}-${offset + n - 1}` : "*"}/${count ?? "*"}`;
        return r.method === "HEAD" ? { status, headers: { "content-type": "application/json; charset=utf-8", "content-range": span }, body: null } : finish(status, out, span);
      }
      if (s.view) throw denied(w, s.name, true);
      for (let again = 0; ; again++) {
        try { return await this.write(w, r, s, prefer, fields, finish); }
        catch (e: any) { if (![1213, 1020].includes(e?.errno) || again === 4) throw e; await new Promise((ok) => setTimeout(ok, 15 * 2 ** again * (1 + Math.random()))); } // two writes met: nothing was kept, so try again
      }
    } catch (e: any) {
      const x = e instanceof RestError ? e : translate(e);
      return { status: x.status, headers: { "content-type": "application/json; charset=utf-8" }, body: { code: x.code, details: x.details, hint: x.hint, message: x.message } };
    }
  }

  private async write(w: Who, r: RestRequest, s: Shape, prefer: string[], fields: Field[], finish: (status: number, rows: Row[], range: string) => RestAnswer): Promise<RestAnswer> {
    const back = prefer.includes("return=representation"), t = this.e.schema[s.name], pk = t.constraints.find((k) => k.kind === "p")!.columns;
    const action: Action = r.method === "POST" ? "insert" : r.method === "PATCH" ? "update" : "delete";
    if (!["POST", "PATCH", "DELETE"].includes(r.method)) throw new RestError(405, "PGRST117", `Unsupported HTTP method: ${r.method}`);
    const known = (o: Row) => {
      for (const n of Object.keys(o)) if (!t.columns.some((c) => c.name === n)) throw new RestError(400, "PGRST204", `Could not find the '${n}' column of '${s.name}' in the schema cache`);
      for (const c of t.columns) if (c.generated && c.name in o) throw new RestError(400, "428C9", `cannot insert a non-DEFAULT value into column "${c.name}"`);
    };
    for (const o of Array.isArray(r.body) ? r.body : [r.body ?? {}]) known(o);
    if (!granted(w, s.name, action, false)) throw denied(w, s.name);
    // Finding rows, or giving them back, also needs permission to read.
    const reads = back || prefer.some((p) => p.startsWith("resolution=")) || (action !== "insert" && this.filters(r.query).length > 0);
    if (reads && !granted(w, s.name, "select", false)) throw denied(w, s.name);
    if (prefer.includes("resolution=merge-duplicates") && [r.body ?? {}].flat().some((o: Row) => Object.keys(o).some((n) => !readable(w, s.name, this.column(s, n))))) throw denied(w, s.name);
    if (back) this.columnsFor(w, s, fields);
    const rls = () => new RestError(w.role === "anon" ? 401 : 403, "42501", `new row violates row-level security policy for table "${s.name}"`);
    const changes: Changed[] = [];
    const db = await this.e.pool.getConnection();
    const now = stamp(), ctx: WriteContext = { db, who: w, now };
    try {
      await db.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");
      await db.beginTransaction();
      const cols = t.columns.filter((c) => !c.generated), all = t.columns.map((c) => `t.${q(c.name)}`).join(", ");
      const byKey = (row: Row): Sql => ({ sql: pk.map((k) => `t.${q(k)}=?`).join(" AND "), params: pk.map((k) => toMysql(this.column(s, k), row[k])) });
      const read = async (row: Row) => { const k = byKey(row); return (await this.rows(db, s, `SELECT ${all} FROM ${q(s.name)} t WHERE ${k.sql}`, k.params))[0] ?? null; };
      const passes = async (row: Row, rule: Sql) => {
        if (rule.sql === "1") return true; if (rule.sql === "0") return false;
        const k = byKey(row); const [x] = await db.query<any[]>(`SELECT 1 FROM ${q(s.name)} t WHERE ${k.sql} AND ${rule.sql}`, [...k.params, ...rule.params]); return x.length > 0;
      };
      const rule = (a: Action) => rowRule(w, s.name, a, "t");
      /** May this row exist? Asked before it is written, so a forbidden row says nothing about what is already there. */
      const mayWrite = async (row: Row, ...actions: Action[]) => {
        const r = and(...actions.map(rule));
        if (r.sql === "1") return; if (r.sql === "0") throw rls();
        const used = cols.filter((c) => r.sql.includes(`t.${c.name}`));
        const [x] = await db.query<any[]>(`SELECT 1 FROM (SELECT ${used.map((c) => `? AS ${q(c.name)}`).join(", ") || "1 AS one"}) t WHERE ${r.sql}`, [...used.map((c) => toMysql(c, row[c.name])), ...r.params]);
        if (!x.length) throw rls();
      };
      const insert = async (row: Row) => {
        const next = ((await this.e.hooks?.before?.(ctx, s.name, "insert", row, null)) || row) as Row;
        await mayWrite(next, "insert");
        await db.query(`INSERT INTO ${q(s.name)} (${cols.map((c) => q(c.name)).join(",")}) VALUES (${cols.map(() => "?").join(",")})`, cols.map((c) => toMysql(c, next[c.name])));
        const saved = await read(next);
        await this.e.hooks?.after?.(ctx, s.name, "insert", saved, null);
        changes.push({ table: s.name, action: "insert", next: saved, prev: null });
        return saved!;
      };
      const update = async (prev: Row, patch: Row) => {
        const asked = { ...prev, ...patch }, next = ((await this.e.hooks?.before?.(ctx, s.name, "update", asked, prev)) || asked) as Row;
        const set = cols.filter((c) => JSON.stringify(next[c.name] ?? null) !== JSON.stringify(prev[c.name] ?? null));
        await mayWrite(next, "update", "select");
        if (set.length) { const k = byKey(prev); await db.query(`UPDATE ${q(s.name)} t SET ${set.map((c) => `t.${q(c.name)}=?`).join(",")} WHERE ${k.sql}`, [...set.map((c) => toMysql(c, next[c.name])), ...k.params]); }
        const saved = await read(next);
        await this.e.hooks?.after?.(ctx, s.name, "update", saved, prev);
        changes.push({ table: s.name, action: "update", next: saved, prev });
        return saved!;
      };
      const clean = (o: Row): Row => Object.fromEntries(Object.entries(o).map(([n, v]) => [n, check(this.column(s, n), v)]));
      let rows: Row[] = [], inserted = 0;

      if (action === "insert") {
        const list: Row[] = Array.isArray(r.body) ? r.body : [r.body ?? {}];
        const named = r.query.find(([n]) => n === "columns")?.[1];
        const only = named ? split(named).map(unquote) : null;
        if (!only && list.some((o) => Object.keys(o).sort().join() !== Object.keys(list[0]).sort().join())) throw new RestError(400, "PGRST102", "All object keys must match");
        const merge = prefer.includes("resolution=merge-duplicates"), ignore = prefer.includes("resolution=ignore-duplicates"), useDefault = prefer.includes("missing=default");
        const target = r.query.find(([n]) => n === "on_conflict")?.[1]?.split(",").map((x) => unquote(x.trim())) ?? pk;
        for (const o of list) {
          if (only) known(Object.fromEntries(only.map((n) => [n, null])));
          const given = clean(only && !useDefault ? Object.fromEntries(only.map((n) => [n, o[n] ?? null])) : o);
          const full: Row = Object.fromEntries(cols.map((c) => [c.name, c.name in given ? given[c.name] : defaultValue(c, w, now)]));
          for (const c of cols) if (c.notNull && full[c.name] === null) throw new RestError(400, "23502", `null value in column "${c.name}" of relation "${s.name}" violates not-null constraint`);
          if (merge || ignore) {
            await mayWrite(full, "insert", "select");
            const at = target.map((n) => this.column(s, n));
            const [old] = at.some((c) => full[c.name] === null) ? [] : await this.rows(db, s, `SELECT ${all} FROM ${q(s.name)} t WHERE ${at.map((c) => `t.${q(c.name)}=?`).join(" AND ")} FOR UPDATE`, at.map((c) => toMysql(c, full[c.name])));
            if (old) {
              if (ignore) continue;
              if (rule("insert").sql === "0" || !(await passes(old, rule("update"))) || !(await passes(old, rule("select")))) throw rls();
              rows.push(await update(old, given)); continue;
            }
          }
          rows.push(await insert(full)); inserted++;
        }
      } else {
        const cond = and(rule(action), rule("select"), this.where(w, s, "t", r.query, back ? fields : []));
        const found = await this.rows(db, s, `SELECT ${all} FROM ${q(s.name)} t WHERE ${cond.sql} FOR UPDATE`, cond.params);
        if (action === "update") { const patch = clean(r.body || {}); for (const c of cols) if (c.notNull && c.name in patch && patch[c.name] === null && found.length) throw new RestError(400, "23502", `null value in column "${c.name}" of relation "${s.name}" violates not-null constraint`); for (const f of found) rows.push(await update(f, patch)); }
        else for (const f of found) {
          await this.e.hooks?.before?.(ctx, s.name, "delete", null, f);
          const key = byKey(f); await db.query(`DELETE t FROM ${q(s.name)} t WHERE ${key.sql}`, key.params);
          await this.e.hooks?.after?.(ctx, s.name, "delete", null, f);
          changes.push({ table: s.name, action: "delete", next: null, prev: f }); rows.push(f);
        }
      }
      if (back && action === "insert") for (const row of rows) if (!(await passes(row, rule("select")))) throw rls();
      const shown = back ? await this.project(db, w, s, fields, rows, r.query) : [];
      const range = action !== "update" ? "*/*" : rows.length ? `0-${rows.length - 1}/*` : "*/*";
      const ok = action === "insert" ? (inserted || !prefer.includes("resolution=merge-duplicates") ? 201 : 200) : back ? 200 : 204;
      const answer: RestAnswer = back ? finish(ok, shown, range) : { status: ok, headers: { "content-range": range }, body: null };
      if (this.e.tryOnly && prefer.includes("tx=rollback")) { await db.rollback(); return answer; }
      await db.commit();
      this.e.onChange?.(changes);
      return answer;
    } catch (e) { await db.rollback().catch(() => {}); throw e; } finally { db.release(); }
  }
}

/* ---------- small helpers ---------- */
let last = 0;
/** Now, always a little later than the previous answer, so "newest first" stays right. */
export function stamp(): string {
  last = Math.max(last + 1, Date.now() * 1000);
  const ms = Math.floor(last / 1000);
  return new Date(ms).toISOString().slice(0, 23) + String(last % 1000).padStart(3, "0") + "+00:00";
}
export function defaultValue(c: Column, w: Who, now: string): any {
  const d = c.default;
  if (d == null) return null;
  if (d === "auth.uid()") return w.uid;
  if (/^(now\(\)|clock_timestamp\(\)|timezone\()/.test(d)) return now;
  if (d === "CURRENT_DATE") return now.slice(0, 10);
  if (d === "gen_random_uuid()") return crypto.randomUUID();
  if (d === "true" || d === "false") return d === "true";
  const lit = /^'((?:[^']|'')*)'::/.exec(d);
  if (!lit) return Number(d.replace(/[()]|::\w+/g, ""));
  const v = lit[1].replace(/''/g, "'");
  return isJson(c.type) ? JSON.parse(v) : isArray(c.type) ? check(c, v) : v;
}
function translate(e: any): RestError {
  const m = String(e?.sqlMessage || e?.message || e);
  switch (e?.errno) {
    case 1062: return new RestError(409, "23505", `duplicate key value violates unique constraint "${/for key '(?:[^']*\.)?([^']+)'/.exec(m)?.[1] ?? ""}"`);
    case 1451: case 1452: return new RestError(409, "23503", `foreign key constraint fails: ${/CONSTRAINT `([^`]+)`/.exec(m)?.[1] ?? ""}`);
    case 1048: return new RestError(400, "23502", m);
    case 4025: return new RestError(400, "23514", `new row violates check constraint ${/`([^`]+)`$/.exec(m)?.[1] ?? m}`);
    case 1406: case 1264: return new RestError(400, "22003", m);
    case 1213: case 1205: return new RestError(500, "40001", "The database was busy. Please try again.");
  }
  if (e?.code === "P0001") return new RestError(400, "P0001", m);
  return new RestError(500, "XX000", m);
}

/** Answers an ordinary web request (`/rest/v1/<table>?…`), so the app's database client works unchanged. */
export async function respond(rest: Rest, who: Who, req: Request): Promise<Response> {
  const url = new URL(req.url), text = ["GET", "HEAD", "DELETE"].includes(req.method) ? "" : await req.text();
  const json = (status: number, code: string, message: string) => Response.json({ code, message, details: null, hint: null }, { status });
  let body: any;
  try { body = text ? JSON.parse(text) : undefined; } catch { return json(400, "PGRST102", "Empty or invalid json"); }
  const a = await rest.handle(who, { method: req.method, table: decodeURIComponent(url.pathname.split("/").pop() || ""), query: [...url.searchParams], headers: Object.fromEntries(req.headers), body });
  return new Response(a.body === null ? null : JSON.stringify(a.body), { status: a.status, headers: a.headers });
}

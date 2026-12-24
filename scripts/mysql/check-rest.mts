/**
 * Local proof that the MySQL answers equal today's answers.
 * Sends the same requests, as each kind of person, to PostgREST on a throwaway Postgres copy and to server/mysql/rest.ts, and compares.
 * STRICTER: tables where MySQL may refuse more than today, comma separated.
 * PGREF: psql arguments (a new copy). MYSQL_TEST_URL: a new, empty, local database. PGRST: address of the local PostgREST. Writes are always rolled back.
 */
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import mysql from "mysql2/promise";
import { createAll, isArray, isJson, q, type Column, type Schema } from "../../server/mysql/ddl.js";
import { CONNECTION, copyTable, prepare, type Row } from "../../server/mysql/copy.js";
import { respond, Rest, type RestRequest } from "../../server/mysql/rest.js";
import { whoIs, type Role, type Who } from "../../server/mysql/rules.js";
import { hex, madeUp, pick, rnd, uuid } from "./made-up.mjs";

const url = process.env.MYSQL_TEST_URL || "", base = process.env.PGRST || "";
if (!/@127\.0\.0\.1:/.test(url) || !/^http:\/\/127\.0\.0\.1:/.test(base)) throw new Error("Only local test databases are allowed.");
const load = (f: string) => JSON.parse(fs.readFileSync(new URL(`../../server/mysql/${f}`, import.meta.url), "utf8"));
const schema: Schema = load("schema.json"), views: Record<string, Column[]> = load("views.json");
const value = madeUp(schema), names = Object.keys(schema);
const args = [...(process.env.PGREF || "").split(" "), "-X", "-q", "-At"];
const pg = (sql: string) => { const r = spawnSync("psql", args, { input: `set timezone='UTC';\n${sql}`, encoding: "utf8", maxBuffer: 1 << 29 }); return r.stdout; };

/* made-up rows that really belong together */
const pool: Record<string, string[]> = {};
for (const n of names) pool[n] = Array.from({ length: 14 }, uuid);
const people = { owner: uuid(), member: uuid(), client: uuid(), finance: uuid(), stranger: uuid() };
let sql = "set session_replication_role=replica;\n";
for (const id of Object.values(people)) sql += `insert into auth.users(id) values('${id}');\n`;
for (const n of names) for (let i = 0; i < 14; i++) {
  const row: Row = Object.fromEntries(schema[n].columns.filter((c) => !c.generated).map((c) => [c.name, value(n, c)]));
  for (const k of schema[n].constraints) if (k.kind === "f" && k.columns.length === 1 && pool[k.refTable!]) { const c = schema[n].columns.find((x) => x.name === k.columns[0])!; row[c.name] = !c.notNull && rnd() < 0.3 ? null : pool[k.refTable!][Math.floor(rnd() * 5)]; }
  for (const c of schema[n].columns) if (c.name === "id") row.id = c.type === "uuid" ? pool[n][i] : c.type === "integer" ? i + 1 : row.id;
  if ("archived_at" in row && rnd() < 0.8) row.archived_at = null;
  for (const f of ["portal_visible", "shared_with_client"]) if (f in row) row[f] = rnd() < 0.75;
  if (n === "studio_members" && i < 2) Object.assign(row, { user_id: i ? people.member : people.owner, role: i ? "editor" : "owner", is_active: true, archived_at: null, email: `m${i}@x.test` });
  if (n === "studio_client_contacts" && i < 2) Object.assign(row, { auth_user_id: i ? people.finance : people.client, is_portal_user: true, archived_at: null, portal_role: i ? "finance" : "viewer", email: `c${i}@x.test`, client_id: pool.studio_clients[i] });
  if (n === "studio_clients" && i < 3) row.archived_at = null;
  if (n === "studio_projects" && i < 4) Object.assign(row, { client_id: pool.studio_clients[i % 2], portal_visible: true, archived_at: null, status: ["active", "lead", "delivered", "paid"][i] });
  if (n === "studio_assets" && i % 3) row.status = "approved";
  if (n === "studio_tasks" && i % 2) Object.assign(row, { source: "portal", source_ref: pick(["portal:gate:x:r2", "portal:gate:y", "portal:gate:z:r15"]), title: pick(["Gate name R2: fix this", "नमस्ते R1:  x", "no round"]) });
  if (n === "studio_approvals") { row.entity_type = pick(["asset", "gate", "deliverable", "change_request"]); row.entity_id = pick(pool[({ asset: "studio_assets", gate: "studio_gates", deliverable: "studio_deliverables", change_request: "studio_change_requests" } as any)[row.entity_type]].slice(0, 6)); }
  if (n === "studio_members" && i >= 2) row.user_id = null;
  if (n === "ledger_user_data") row.user_id = Object.values(people)[i] ?? uuid();
  if (["studio_push_subscriptions", "studio_time_entries", "studio_project_members"].includes(n) && i % 2) row.member_id = pool.studio_members[1];
  const cols = Object.keys(row).map((c) => `"${c}"`).join(",");
  sql += `insert into public.${n}(${cols}) select ${cols} from jsonb_populate_record(null::public.${n}, $j$${JSON.stringify(row)}$j$::jsonb);\n`;
}
pg(sql);
const db = await mysql.createConnection({ uri: url, ...CONNECTION });
await prepare(db);
if (Number((await db.query<any[]>("SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=DATABASE()"))[0][0].n)) throw new Error("The MySQL test database must be new and empty.");
for (const s of createAll(schema)) await db.query(s);
await db.query("SET foreign_key_checks=0");
for (const id of Object.values(people)) await db.query("INSERT INTO auth_users (id) VALUES (?)", [id]);
const live: Record<string, Row[]> = {};
for (const n of names) {
  live[n] = pg(`select to_jsonb(x) from public.${n} x;`).trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const r = await copyTable(db, n, schema[n], { async *rows() { yield live[n]; } });
  if (r.missing || r.extra) throw new Error(`copy differs: ${n}`);
}
console.log("tables with too few test rows:", names.filter((n) => live[n].length < 3).join(", ") || "none");
await db.end();

const mypool = mysql.createPool({ uri: url, ...CONNECTION, connectionLimit: 8 });
mypool.on("connection", (c: any) => { c.query("SET time_zone='+00:00'"); });
const rest = new Rest({ pool: mypool, schema, views, tryOnly: true });
const b64 = (o: any) => Buffer.from(JSON.stringify(o)).toString("base64url");
const sign = (o: any) => { const h = `${b64({ alg: "HS256", typ: "JWT" })}.${b64(o)}`; return `${h}.${createHmac("sha256", process.env.PGRST_SECRET || "").update(h).digest("base64url")}`; };
type Person = { name: string; who: Who; token: string };
const ask = async (s: string, p: any[]) => (await mypool.query<any[]>(s, p))[0];
const persons: Person[] = [];
for (const [name, role, uid, email] of [["owner", "authenticated", people.owner, "m0@x.test"], ["member", "authenticated", people.member, "M1@x.test"], ["client", "authenticated", people.client, "c0@x.test"], ["finance", "authenticated", people.finance, "C1@x.test"], ["stranger", "authenticated", people.stranger, "z@x.test"], ["visitor", "anon", null, null], ["server", "service_role", null, null]] as [string, Role, string | null, string | null][])
  persons.push({ name, who: await whoIs(ask, { studio: [], site: [] }, { role, uid, email }), token: sign({ role, sub: uid ?? undefined, email: email ?? undefined, exp: Math.floor(Date.now() / 1000) + 3600 }) });

for (const v of Object.keys(views)) for (const p of persons.filter((x) => ["client", "finance", "server"].includes(x.name))) (live[v] ??= []).push(...await fetch(`${base}/${v}`, { headers: { authorization: `Bearer ${p.token}` } }).then((x) => (x.ok ? x.json() as Promise<Row[]> : [])));
console.log("views without test rows:", Object.keys(views).filter((v) => !live[v].length).join(", ") || "none");

/* requests */
const JSONB = "application/json", ONE = "application/vnd.pgrst.object+json";
type Job = { p: Person; r: RestRequest };
const jobs: Job[] = [];
const add = (p: Person, method: string, table: string, query: [string, string][] = [], headers: Record<string, string> = {}, body?: any) => jobs.push({ p, r: { method, table, query, headers: { accept: JSONB, ...headers }, body } });
const cell = (n: string, c: string) => (live[n]?.length ? pick(live[n])[c] : uuid());
const quote = (v: any) => `"${String(v).replace(/(["\\])/g, "\\$1")}"`;
function filterFor(n: string, c: Column): [string, string] | null {
  if (isJson(c.type)) return [c.name, pick(["is.null", "not.is.null"])];
  const v = cell(n, c.name);
  if (isArray(c.type)) return Array.isArray(v) && v.length && !v.some((x: any) => /[{}",\\\n]/.test(String(x)) || x === "") ? [c.name, `cs.{${v[0]}}`] : [c.name, "is.null"];
  if (v == null) return [c.name, pick(["is.null", "not.is.null"])];
  if (c.type === "boolean") return [c.name, pick([`eq.${v}`, `is.${v}`, `not.is.${v}`, `neq.${v}`])];
  if (c.type === "uuid") return [c.name, pick([`eq.${v}`, `in.(${v},${uuid()})`, `neq.${v}`, "in.()"])];
  if (c.type === "text" && !c.enum) return [c.name, pick([`eq.${v}`, `ilike.%${[...String(v)].slice(0, 2).join("").replace(/[%_\\*]/g, "")}%`, `like.${[...String(v)].slice(0, 3).join("").replace(/[%_\\*]/g, "")}%`, `in.(${quote(v)},"zz,(")`, `not.eq.${v}`, `neq.${v}`])];
  if (c.enum) return [c.name, `eq.${v}`];
  return [c.name, `${pick(["eq", "gt", "gte", "lt", "lte", "neq"])}.${v}`];
}
const shapes: [string, Column[]][] = [...names.map((n) => [n, schema[n].columns] as [string, Column[]]), ...Object.entries(views)];
for (const p of persons) for (const [n, cols] of shapes) {
  add(p, "GET", n, [["select", "*"]]);
  add(p, "HEAD", n, [["select", "*"]], { prefer: "count=exact" });
  const some = cols.filter(() => rnd() < 0.5).map((c) => c.name);
  add(p, "GET", n, [["select", [...some, cols[0].name].filter((x, i, a) => a.indexOf(x) === i).join(",")], ["limit", "3"], ["order", `${cols[0].name}.asc`]], { prefer: "count=exact" });
  for (let i = 0; i < 6; i++) {
    const a = filterFor(n, pick(cols)), b = filterFor(n, pick(cols));
    if (a) add(p, "GET", n, [["select", cols[0].name], a, ...(b && b[0] !== a[0] ? [b] : [])]);
    if (a && b) add(p, "GET", n, [["select", cols[0].name], ["or", `(${a[0]}.${pq(a[1])},and(${b[0]}.${pq(b[1])},${a[0]}.not.is.null))`]]);
  }
  const by = pick(cols.filter((c) => !isJson(c.type) && !isArray(c.type)));
  add(p, "GET", n, [["select", `${by.name},${cols[0].name}`], ["order", `${by.name}.${pick(["asc", "desc"])}${pick(["", ".nullsfirst", ".nullslast"])},${cols[0].name}.asc`], ["offset", "1"], ["limit", "5"]]);
  add(p, "GET", n, [["select", cols[0].name], [cols[0].name, `eq.${cell(n, cols[0].name)}`]], { accept: ONE });
}
function pq(s: string) { const m = /^((?:not\.)?(?:eq|neq|gt|gte|lt|lte|like|ilike))\.([\s\S]*)$/.exec(s); return m ? `${m[1]}.${quote(m[2])}` : s; }
for (const p of persons) {
  for (const [t, s, more] of [
    ["studio_tasks", "id,title,project:studio_projects(id,title)", []], ["studio_prompt_versions", "id,studio_prompts(code)", []], ["studio_projects", "id,studio_clients(is_confidential)", []], ["studio_projects", "id,studio_clients!inner(name)", [["studio_clients.is_confidential", "is.false"]]],
    ["studio_invoices", "id,number,payment:studio_invoice_payments(id,amount)", []], ["studio_invoices", "id,studio_invoice_projects(project_id)", []], ["studio_receipt_allocations", "*,receipt:studio_money_receipts(*)", []], ["studio_mcp_connections", "server_id,studio_mcp_servers!inner(purpose)", []],
    ["studio_prompts", "id,code,status:generation->>status,g:generation->nested", []], ["studio_prompts", "id", [["generation->>b", "eq.1"]]], ["studio_prompts", "id", [["generation->>status", "is.null"]]], ["studio_prompts", "nope", []], ["studio_prompts", "id", [["nope", "eq.1"]]], ["studio_prompts", "id", [["id", "eq.nope"]]], ["no_such_table", "*", []],
  ] as [string, string, [string, string][]][]) add(p, "GET", t, [["select", s], ...more]);
  for (const n of names) {
    const cols = schema[n].columns.filter((c) => !c.generated), pk = schema[n].constraints.find((k) => k.kind === "p")!.columns;
    const key = (r: Row): [string, string][] => pk.map((k) => [k, `eq.${r[k]}`]);
    const keep = { prefer: "return=representation,tx=rollback" }, quiet = { prefer: "tx=rollback" };
    for (const r of live[n].slice(0, 4)) {
      const c = pick(cols.filter((x) => !pk.includes(x.name)).length ? cols.filter((x) => !pk.includes(x.name)) : cols);
      add(p, "PATCH", n, [...key(r), ["select", pk.join(",")]], keep, { [c.name]: r[c.name] });
      add(p, "PATCH", n, key(r), quiet, { [c.name]: r[c.name] });
      add(p, "DELETE", n, key(r), quiet);
      const copy: Row = Object.fromEntries(cols.map((x) => [x.name, r[x.name]]));
      add(p, "POST", n, [["select", pk.join(",")]], { prefer: "return=representation,resolution=merge-duplicates,tx=rollback" }, copy);
      add(p, "POST", n, [], { prefer: "resolution=ignore-duplicates,tx=rollback" }, copy);
      add(p, "POST", n, [], quiet, copy);
      const fresh = { ...copy }; for (const k of pk) { const col = cols.find((x) => x.name === k)!; fresh[k] = col.type === "uuid" ? uuid() : col.type === "text" && !col.enum ? hex(12) : fresh[k]; }
      add(p, "POST", n, [], quiet, fresh);
    }
    add(p, "POST", n, [], quiet, { nope: 1 });
  }
}

/* compare */
const canon = (v: any): any => (Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, k === "shot_ids" && v[k] ? [...v[k]].sort() : canon(v[k])])) : v);
const text = (rows: any, sorted: boolean) => (Array.isArray(rows) ? (sorted ? rows.map((r) => JSON.stringify(canon(r))) : rows.map((r) => JSON.stringify(canon(r))).sort()).join("\n") : JSON.stringify(canon(rows)));
const stricter = new Set((process.env.STRICTER || "").split(","));
let tighter = 0, same = 0, given = 0, refusedBoth = 0;
const kinds = new Map<string, { n: number; first: string }>();
const both = new Set(["23503", "23505"]); // a row that breaks two rules at once: which one is named first does not matter
const diff = (a: string, b: string) => { const x = a.split("\n"), y = b.split("\n"), i = x.findIndex((l, k) => l !== y[k]); return i < 0 ? [a, b] : [`#${i} ${x[i]}`, `#${i} ${y[i]}`]; };
async function one({ p, r }: Job) {
  const qs = r.query.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
  const [res, mine] = await Promise.all([
    fetch(`${base}/${r.table}?${qs}`, { method: r.method, headers: { ...(r.headers as Record<string, string>), authorization: `Bearer ${p.token}`, ...(r.body ? { "content-type": "application/json" } : {}) }, body: r.body ? JSON.stringify(r.body) : undefined }).then(async (x) => ({ status: x.status, range: x.headers.get("content-range"), body: await x.text() })),
    rest.handle(p.who, r),
  ]);
  const theirs = res.body ? JSON.parse(res.body) : null, ordered = r.query.some(([k]) => k === "order");
  let why = "";
  if (res.status !== mine.status) why = `status ${res.status} → ${mine.status}`;
  else if (res.status >= 400) { if (theirs && theirs.code !== mine.body?.code && !(both.has(theirs.code) && both.has(mine.body?.code))) why = `code ${theirs.code} → ${mine.body?.code}`; }
  else if (text(theirs, ordered) !== text(mine.body, ordered)) why = "body";
  else if (res.range !== (mine.headers["content-range"] ?? null)) why = `range ${res.range} → ${mine.headers["content-range"]}`;
  if (!why) { same++; if (res.status < 300 && Array.isArray(theirs) && theirs.length) given++; if (res.status >= 400) refusedBoth++; return; }
  if (stricter.has(r.table) && res.status < 500 && ([401, 403].includes(mine.status) || (mine.status < 300 && !(mine.body?.length)) || mine.status === 406)) { tighter++; return; }
  const kind = `${why.replace(/\d+-\d+/g, "a-b")} | ${r.method} ${r.method === "GET" || r.method === "HEAD" ? "" : p.name + " " + r.table}`, k = kinds.get(kind);
  const [ta, tb] = diff(text(theirs, ordered), text(mine.body, ordered));
  if (k) k.n++; else kinds.set(kind, { n: 1, first: `${p.name} ${r.method} ${r.table}?${decodeURIComponent(qs).slice(0, 260)} ${r.headers.prefer || ""}\n     today: ${(theirs?.message ? JSON.stringify(theirs) : ta).slice(0, 260)}\n     mysql: ${(mine.body?.message ? JSON.stringify(mine.body) : tb).slice(0, 260)}` });
}
const t0 = Date.now(), queue = jobs[Symbol.iterator]();
await Promise.all(Array.from({ length: 8 }, async () => { for (const j of queue) await one(j); }));
let bad = 0;
for (const [k, v] of [...kinds].sort((a, b) => b[1].n - a[1].n)) bad += v.n;
for (const [k, v] of [...kinds].sort((a, b) => b[1].n - a[1].n).slice(0, Number(process.env.SHOW || 25))) console.log(`\n[${v.n}] ${k}\n     ${v.first}`);
console.log(`\n${jobs.length} requests, ${same} the same (${given} with rows, ${refusedBoth} refused by both), ${tighter} stricter on purpose, ${bad} different, ${Math.round((Date.now() - t0) / 1000)} s`);

/* the app's own database client, talking to both */
const { createClient } = await import("@supabase/supabase-js");
const strip = (u: any) => String(u?.url ?? u).replace("/rest/v1", "");
const [today, soon] = [(p: Person) => createClient(base, p.token, { auth: { persistSession: false }, global: { headers: { authorization: `Bearer ${p.token}` }, fetch: (u, o) => fetch(strip(u), o) } }),
  (p: Person) => createClient(base, p.token, { auth: { persistSession: false }, global: { fetch: (u, o) => respond(rest, p.who, new Request(strip(u), o)) } })];
const P = pool.studio_projects;
const uuid0 = uuid();
const calls: [string, (c: any) => any][] = [
  ["list", (c) => c.from("studio_projects").select("id,title,status").is("archived_at", null).order("updated_at", { ascending: false }).order("id").limit(5)],
  ["maybeSingle none", (c) => c.from("studio_tasks").select("id").eq("id", uuid0).maybeSingle()],
  ["maybeSingle one", (c) => c.from("studio_projects").select("id,title").eq("id", P[0]).maybeSingle()],
  ["single none", (c) => c.from("studio_tasks").select("id").eq("id", uuid0).single()],
  ["count", (c) => c.from("studio_tasks").select("id", { count: "exact", head: true }).in("project_id", P.slice(0, 3))],
  ["range", (c) => c.from("studio_time_entries").select("id,started_at", { count: "exact" }).order("started_at").order("id").range(2, 6)],
  ["or", (c) => c.from("studio_tasks").select("id").or(`project_id.eq.${P[0]},and(title.ilike.%plain%,project_id.in.(${P[1]},${P[2]}))`).order("id")],
  ["join", (c) => c.from("studio_prompts").select("id,code,studio_projects(id,title,studio_clients(name))").not("project_id", "is", null).order("id")],
  ["inner", (c) => c.from("studio_projects").select("id,studio_clients!inner(name)").eq("studio_clients.id", pool.studio_clients[0]).order("id")],
  ["json", (c) => c.from("studio_prompts").select("id,n:generation->nested,b:generation->>b").eq("generation->>b", "1").order("id")],
  ["contains", (c) => c.from("studio_assets").select("id").contains("episodes", [1, 2]).order("id")],
  ["match", (c) => c.from("studio_projects").select("id").match({ is_confidential: false, portal_visible: true }).order("id")],
  ["portal", (c) => c.from("portal_projects").select("*").order("id")],
  ["wrong", (c) => c.from("studio_projects").select("nothing")],
  ["insert+rollback", (c) => c.from("studio_client_uploads").insert([{ nothing: 1 }]).select().single()],
];
let clientBad = 0;
for (const p of persons) for (const [n, f] of calls) {
  const [a, b] = await Promise.all([f(today(p)), f(soon(p))]);
  const see = (x: any) => JSON.stringify(canon({ status: x.status, data: x.data, count: x.count, code: x.error?.code }));
  if (see(a) !== see(b)) { clientBad++; console.log(`CLIENT DIFFERS ${p.name} ${n}\n  ${see(a).slice(0, 300)}\n  ${see(b).slice(0, 300)}`); }
}
console.log(`${persons.length * calls.length} calls with the app's own client, ${clientBad} different`);
bad += clientBad;
await mypool.end();
process.exit(bad ? 1 : 0);

/**
 * Which database the studio uses: Supabase (as today), or its own MySQL database at the host.
 * The choice is one small file in the private folder, so it changes for every server process within seconds, and back again the same way.
 * While Supabase is in use, the own database only receives copies.
 */
import type { Express, Request, Response } from "express";
import fs from "fs";
import type { Server } from "http";
import path from "path";
import mysql, { type Pool } from "mysql2/promise";
import { WebSocketServer } from "ws";
import { privateDir } from "./hostSecrets.js";
import { CONNECTION } from "./mysql/copy.js";
import type { Schema } from "./mysql/ddl.js";
import { saveKey } from "./mysql/functions/keys.js";
import { Gateway } from "./mysql/gateway.js";
import { SERVER } from "./mysql/auth.js";
import { mirror } from "./mysql/mirror.js";
import { whoIs } from "./mysql/rules.js";
import { transact } from "./mysql/store.js";
import schemaFile from "./mysql/schema.json" with { type: "json" };
import viewsFile from "./mysql/views.json" with { type: "json" };
import { sendSignInMail } from "./signInMail.js";
import { getEnv, getSupabaseUrl, verifyCronOrOwnerAuth } from "./studioOsRoutes.js";

const schema = schemaFile as unknown as Schema, views = viewsFile as any;
const direct = globalThis.fetch; // Supabase itself, whatever is chosen
const file = () => path.join(privateDir(), "database.json");
let seen = { at: 0, own: false };
/** Is the studio's own database in use? */
export function ownDatabase(): boolean {
  if (Date.now() - seen.at > 1500) {
    let own = getEnv("STUDIO_DATABASE") === "mysql";
    try { own = JSON.parse(fs.readFileSync(file(), "utf8")).use === "mysql"; } catch { /* never chosen: as today */ }
    seen = { at: Date.now(), own };
  }
  return seen.own && Boolean(getEnv("DATABASE_URL"));
}
export function chooseDatabase(use: "mysql" | "supabase") {
  fs.mkdirSync(privateDir(), { recursive: true, mode: 0o700 });
  const tmp = `${file()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ use, at: new Date().toISOString() }), { mode: 0o600 }); fs.renameSync(tmp, file()); seen.at = 0;
}

/** hPanel shows the address with the outside name; from the app the database is next door. */
function address(): string {
  const raw = getEnv("DATABASE_URL"), m = /^(?:mysql|mariadb):\/\/([^:@/]+):(.*)@([^@/:]+)(?::(\d+))?\/([^/?]+)/.exec(raw);
  if (!m) throw new Error("DATABASE_URL is not a MySQL address.");
  const dec = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
  return `mysql://${encodeURIComponent(dec(m[1]))}:${encodeURIComponent(dec(m[2]))}@${/hstgr\.io$|^localhost$/.test(m[3]) ? "127.0.0.1" : m[3]}:${m[4] || 3306}/${m[5]}`;
}
let pool: Pool | null = null, gate: Gateway | null = null;
function getPool(): Pool {
  if (!pool) {
    pool = mysql.createPool({ uri: address(), ...CONNECTION, connectionLimit: 8, maxIdle: 4, idleTimeout: 60_000, enableKeepAlive: true, connectTimeout: 10_000 });
    pool.on("connection", (c: any) => { c.query("SET wait_timeout=300, time_zone='+00:00', sql_mode='STRICT_ALL_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_ZERO_DATE,NO_ZERO_IN_DATE,NO_ENGINE_SUBSTITUTION'"); });
    // The host may close a quiet connection at any moment: reading is tried once more on a new one, and saving starts only on a connection that answers.
    const query = pool.query.bind(pool) as any, take = pool.getConnection.bind(pool), lost = (e: any) => e?.fatal || /ECONNRESET|EPIPE|PROTOCOL_CONNECTION_LOST|closed state/.test(`${e?.code} ${e?.message}`);
    pool.query = (async (sql: any, p?: any) => { try { return await query(sql, p); } catch (e) { if (!lost(e) || !/^\s*SELECT/i.test(String(sql))) throw e; return query(sql, p); } }) as any;
    pool.getConnection = async () => { for (let i = 0; ; i++) { const c = await take(); try { await c.ping(); return c; } catch (e) { c.destroy(); if (i === 9) throw e; } } };
  }
  return pool;
}
const home = () => new URL(getEnv("STUDIO_MCP_ORIGIN") || "https://www.thechantingstudio.in").origin;
function gateway(): Gateway {
  for (const k of ["STUDIO_DATABASE_SECRET", "SUPABASE_SERVICE_ROLE_KEY"]) if (getEnv(k).length < 32) throw new Error(`${k} is missing.`); // never run with a guessable secret
  return (gate ??= new Gateway({
    pool: getPool(), schema, views, publicKey: getEnv("VITE_SUPABASE_ANON_KEY") || getEnv("SUPABASE_ANON_KEY"), serverKey: getEnv("SUPABASE_SERVICE_ROLE_KEY"), secret: getEnv("STUDIO_DATABASE_SECRET"), origin: home(), mail: sendSignInMail,
    callJob: async (p, token) => { await direct(`${home()}${p}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: "{}", signal: AbortSignal.timeout(120_000) }); },
  }));
}

/** Pages reach the own database at this site's address; the server's own code reaches it without leaving the process. */
export function useDatabase(app: Express) {
  if (!getEnv("DATABASE_URL")) return;
  globalThis.fetch = ((input: any, init?: any) => {
    if (ownDatabase()) {
      const url = String(input instanceof Request_ ? input.url : input), base = getSupabaseUrl();
      if (base && url.startsWith(`${base}/`) && /^\/(rest|auth|realtime)\/v1\//.test(url.slice(base.length))) return gateway().fetch(input, init);
    }
    return direct(input, init);
  }) as typeof fetch;
  const mounted: { handle?: any } = {};
  app.use((req, res, next) => {
    if (!/^\/(rest|auth|realtime)\/v1\/|^\/api\/cron\/tick$/.test(req.path) || !ownDatabase()) return next();
    try { mounted.handle ??= gateway().door(); } catch (e: any) { console.error("[database]", e?.message); return void res.status(503).json({ message: "The database is not available right now." }); }
    mounted.handle(req, res, next);
  });
}
const Request_ = globalThis.Request;

export function attachDatabase(server: Server) {
  if (!getEnv("DATABASE_URL")) return;
  let on = false; const probe = new WebSocketServer({ noServer: true });
  // Only live connections are "upgrades"; anything else that asks for one is answered as a normal page, as before.
  (server as any).shouldUpgradeCallback = (req: any) => String(req.headers.upgrade || "").toLowerCase() === "websocket";
  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url || "/", "http://x");
    if (url.pathname === "/realtime/v1/probe" && probe.clients.size < 5) return probe.handleUpgrade(req, socket, head, (ws) => { ws.send(`hello ${process.pid}`); ws.on("message", (m) => ws.send(String(m).slice(0, 100))); ws.on("error", () => ws.terminate()); setTimeout(() => ws.close(), 150_000).unref(); });
    if (!on) socket.destroy();
  });
  const look = () => {
    const own = ownDatabase();
    if (own && !on) { try { gateway().attach(server); on = true; } catch (e: any) { console.error("[database]", e?.message); } }
    if (on) gateway().pause(!own);
  };
  look(); setInterval(look, 2000).unref();
}

/** Copies now. Returns only counts, never contents. */
async function copyNow() {
  const db = await mysql.createConnection({ uri: address(), ...CONNECTION, connectTimeout: 10_000 });
  try {
    const from = { url: getSupabaseUrl(), key: getEnv("SUPABASE_SERVICE_ROLE_KEY"), fetch: direct }, r = await mirror(db, schema, from), g = gateway();
    await g.setOwners(r.logins.owners);
    // Gmail and Drive sign-ins: read once through the same doors the app uses, stored encrypted here.
    let keys = 0;
    for (const kind of ["gmail", "drive"]) for (const a of (await getPool().query<any[]>(`SELECT id, refresh_token_secret_id s FROM studio_${kind}_accounts WHERE refresh_token_secret_id IS NOT NULL`))[0]) {
      const t = await direct(`${from.url}/rest/v1/rpc/studio_${kind}_get_token`, { method: "POST", headers: { apikey: from.key, authorization: `Bearer ${from.key}`, "content-type": "application/json" }, body: JSON.stringify({ p_account_id: a.id }) }).then((x) => (x.ok ? x.json() : null));
      if (typeof t === "string" && t) { await transact(g.engine, SERVER, async (tx) => { await saveKey(tx, `kept ${a.s}`, t, a.s); }); keys++; }
    }
    return { made: r.made, rows: r.tables.reduce((n, t) => n + t.rows, 0), different: r.tables.reduce((n, t) => n + t.left, 0), touched: r.tables.filter((t) => t.added || t.changed || t.removed), broken: r.broken, logins: r.logins.users.length, owners: r.logins.owners.studio.length + r.logins.owners.site.length, keys };
  } finally { await db.end().catch(() => {}); }
}
let job: { step: string; at: string; state: "running" | "done" | "failed"; answer?: any } | null = null;
/** What each person may see: how many rows, and a fingerprint of which ones. */
async function digest() {
  const g = gateway(), ask = async (s: string, p: any[]) => (await getPool().query<any[]>(s, p))[0], out: Record<string, Record<string, string>> = {};
  const people: [string, any][] = [["visitor", { ...SERVER, role: "anon" }]];
  const owners = await g.ownerList();
  for (const u of await ask("SELECT id,email FROM auth_users ORDER BY id", [])) people.push([u.id, await whoIs(ask, owners, { role: "authenticated", uid: u.id, email: u.email })]);
  for (const [name, who] of people) { out[name] = {}; for (const t of [...Object.keys(schema), ...Object.keys(views)]) out[name][t] = await g.rest.seen(who, t); }
  return out;
}
const stable = (v: any): any => (Array.isArray(v) ? v.map(stable) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, stable(v[k])])) : v);
/** Asks both databases the same questions, the way the app does, and compares every value of every answer. Reads only; returns counts and times, never contents. */
async function compareNow() {
  const base = getSupabaseUrl(), key = getEnv("SUPABASE_SERVICE_ROLE_KEY"), headers = { apikey: key, authorization: `Bearer ${key}`, prefer: "count=exact" }, g = gateway();
  const cols = (n: string): string[] => (schema[n]?.columns ?? views[n]).map((c: any) => c.name), out = { questions: 0, rows: 0, different: [] as string[], ms: { supabase: 0, own: 0 } };
  const read = async (f: typeof fetch, side: "supabase" | "own", path: string) => { const t = Date.now(), r = await f(`${base}/rest/v1/${path}`, { headers }), j = await r.json(); out.ms[side] += Date.now() - t; return { s: r.status, n: r.headers.get("content-range")?.split("/")[1], j }; };
  for (const name of [...Object.keys(schema), ...Object.keys(views)]) {
    const c = cols(name), id = ["id", "key"].filter((x) => c.includes(x)), own = schema[name]?.constraints.find((k) => k.kind === "p")?.columns, order = (own ?? (id.length ? id : c.filter((x) => /_id$|slug|email|token/.test(x)))).map((x) => `${x}.asc`).join(",");
    const asks = [`${name}?select=*&limit=1000${order ? `&order=${order}` : ""}`];
    if (id.length) for (const x of ["created_at", "updated_at", "status", "title", "name", "category"]) if (c.includes(x)) asks.push(`${name}?select=${id[0]},${x}&order=${x}.desc,${id[0]}.asc&limit=200`);
    for (const p of asks) {
      const [a, b] = await Promise.all([read(direct, "supabase", p), read(g.fetch as typeof fetch, "own", p)]); out.questions++;
      if (Array.isArray(a.j)) out.rows += a.j.length;
      if (a.s !== b.s || a.n !== b.n || JSON.stringify(stable(a.j)) !== JSON.stringify(stable(b.j))) {
        const row = Array.isArray(a.j) && Array.isArray(b.j) ? a.j.findIndex((r: any, i: number) => JSON.stringify(stable(r)) !== JSON.stringify(stable(b.j[i]))) : -1, fields = row >= 0 && b.j[row] ? Object.keys(a.j[row]).filter((k) => JSON.stringify(stable(a.j[row][k])) !== JSON.stringify(stable(b.j[row][k]))).slice(0, 4) : [];
        out.different.push(`${p.split("&limit")[0]}: ${a.s}/${b.s}, ${a.n}/${b.n} rows, first at ${row} ${fields}`);
      }
    }
  }
  return out;
}
export function registerDatabaseRoutes(app: Express) {
  app.get("/api/database", (_req: Request, res: Response) => { res.setHeader("Cache-Control", "no-store"); res.json({ own: ownDatabase() }); });
  app.post("/api/cron/database", async (req: Request, res: Response) => {
    if (!(await verifyCronOrOwnerAuth(req).catch(() => false))) return res.status(401).json({ error: "Not allowed." });
    const step = String(req.query.step || "status");
    if (step === "status") {
      const facts = getEnv("DATABASE_URL") ? await Promise.resolve().then(() => getPool()).then((p) => p.query<any[]>("SELECT VERSION() v, @@global.wait_timeout w, DATABASE() d, @@max_allowed_packet p, @@max_user_connections c, @@collation_database k")).then((r) => r[0][0], (e) => ({ error: e?.code || e?.message })) : { error: "DATABASE_URL is not set" };
      return res.json({ own: ownDatabase(), facts, job });
    }
    if (ownDatabase() || !["copy", "digest", "compare"].includes(step)) return res.status(409).json({ error: "Not possible now." }); // a copy must never replace the database in use
    if (job?.state === "running") return res.status(409).json({ error: "Already running." });
    const mine: NonNullable<typeof job> = (job = { step, at: new Date().toISOString(), state: "running" });
    const work: Promise<unknown> = (step === "copy" ? copyNow() : step === "compare" ? compareNow() : digest()).then((answer) => { mine.answer = answer; mine.state = "done"; }, (e) => { mine.answer = String(e?.message || e).slice(0, 300); mine.state = "failed"; console.error("[database]", step, mine.answer); });
    await Promise.race([work, new Promise((ok) => setTimeout(ok, 50_000))]);
    res.json(job);
  });
}

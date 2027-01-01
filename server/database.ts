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
import { createMissing, type Schema } from "./mysql/ddl.js";
import { readKey, saveKey } from "./mysql/functions/keys.js";
import { Gateway } from "./mysql/gateway.js";
import { SERVER } from "./mysql/auth.js";
import { carryBack, mirror } from "./mysql/mirror.js";
import { whoIs } from "./mysql/rules.js";
import { transact, type Tx } from "./mysql/store.js";
import schemaFile from "./mysql/schema.json" with { type: "json" };
import viewsFile from "./mysql/views.json" with { type: "json" };
import { sendSignInMail } from "./signInMail.js";
import { getEnv, getSupabaseUrl, verifyCronOrOwnerAuth } from "./studioOsRoutes.js";

const schema = schemaFile as unknown as Schema, views = viewsFile as any;
const direct = globalThis.fetch; // Supabase itself, whatever is chosen
/** Only the previously authorized owner planner config and PDF bucket stay in Supabase.
 * Auth and membership must always use the active Studio database, never this transport. */
export function plannerPrivateFetch(input: Parameters<typeof fetch>[0], init?: RequestInit): ReturnType<typeof fetch> {
  const u = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const method = String(init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
  const base = new URL(getSupabaseUrl());
  const config = method === "GET" && u.pathname === "/rest/v1/studio_owner_planner_config";
  const list = method === "POST" && u.pathname === "/storage/v1/object/list/studio-owner-documents";
  const object = (method === "GET" || method === "POST") && /^\/storage\/v1\/object\/(?:authenticated\/)?studio-owner-documents\/[a-f0-9-]{36}\/[a-f0-9-]{36}_[^/]+\.pdf$/i.test(u.pathname);
  if (base.protocol !== "https:" || u.origin !== base.origin || u.username || u.password || u.hash || !(config || list || object))
    return Promise.reject(new Error("Private planner transport rejected."));
  return direct(input, { ...init, redirect: "error", cache: "no-store" });
}
const file = () => path.join(privateDir(), "database.json");
let seen = { at: 0, own: false, hold: 0 };
/** Is the studio's own database in use? */
export function ownDatabase(): boolean {
  if (Date.now() - seen.at > 1500) {
    let own = getEnv("STUDIO_DATABASE") === "mysql", hold = 0;
    try { const c = JSON.parse(fs.readFileSync(file(), "utf8")); own = c.use === "mysql"; hold = Number(c.hold) || 0; } catch { /* never chosen: as today */ }
    seen = { at: Date.now(), own, hold };
  }
  return seen.own && Boolean(getEnv("DATABASE_URL"));
}
/** During the way back, saving waits a moment. The wait ends by itself if something breaks. */
const waiting = () => ownDatabase() && seen.hold > Date.now();
const mayPass = (method: string, path: string) => /^(GET|HEAD|OPTIONS)$/.test(method) || path === "/auth/v1/token" || !waiting();
const pleaseWait = { code: "PT503", message: "Saving is paused for a minute. Please try again.", details: null, hint: null };
function chooseDatabase(use: "mysql" | "supabase", hold = 0) {
  fs.mkdirSync(privateDir(), { recursive: true, mode: 0o700 });
  const tmp = `${file()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ use, hold, at: new Date().toISOString() }), { mode: 0o600 }); fs.renameSync(tmp, file()); seen.at = 0;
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

const made = new Map<string, Promise<unknown>>();
/** Work on some of the server's private tables, which pages can never ask for. Only while the studio's own database is in use. */
export async function privateWork<T>(tables: string | string[], work: (tx: Tx) => Promise<T>): Promise<T> {
  if (!ownDatabase() || waiting()) throw new Error("This is not available right now. Please try again in a minute.");
  await Promise.all([tables].flat().map((table) => {
    if (!made.has(table)) { const p = getPool().query(createMissing(table)); p.catch(() => made.delete(table)); made.set(table, p); }
    return made.get(table);
  }));
  return transact(gateway().engine, SERVER, work);
}

/** Pages reach the own database at this site's address; the server's own code reaches it without leaving the process. */
export function useDatabase(app: Express) {
  if (!getEnv("DATABASE_URL")) return;
  globalThis.fetch = ((input: any, init?: any) => {
    if (ownDatabase()) {
      const url = String(input instanceof Request_ ? input.url : input), base = getSupabaseUrl();
      if (base && url.startsWith(`${base}/`) && /^\/(rest|auth|realtime)\/v1\//.test(url.slice(base.length))) {
        if (!mayPass(String(init?.method || (input instanceof Request_ ? input.method : "GET")).toUpperCase(), new URL(url).pathname)) return Promise.resolve(globalThis.Response.json(pleaseWait, { status: 503 }));
        return gateway().fetch(input, init);
      }
    }
    return direct(input, init);
  }) as typeof fetch;
  const mounted: { handle?: any } = {};
  app.use((req, res, next) => {
    if (!/^\/(rest|auth|realtime)\/v1\/|^\/api\/cron\/tick$/.test(req.path) || !ownDatabase()) return next();
    if (req.path === "/api/cron/tick" ? waiting() : !mayPass(req.method, req.path)) return void res.status(503).setHeader("Access-Control-Allow-Origin", "*").json(pleaseWait);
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
    if (on) gateway().pause(!own, waiting());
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
      const t = await direct(`${from.url}/rest/v1/rpc/studio_${kind}_get_token`, { method: "POST", headers: { apikey: from.key, authorization: `Bearer ${from.key}`, "content-type": "application/json", "x-studio-move": "1" }, body: JSON.stringify({ p_account_id: a.id }) }).then((x) => (x.ok ? x.json() : null));
      if (typeof t === "string" && t) { await transact(g.engine, SERVER, async (tx) => { await saveKey(tx, `kept ${a.s}`, t, a.s); }); keys++; }
    }
    return { made: r.made, rows: r.tables.reduce((n, t) => n + t.rows, 0), different: r.tables.reduce((n, t) => n + t.left, 0), touched: r.tables.filter((t) => t.added || t.changed || t.removed), broken: r.broken, logins: r.logins.users.length, owners: r.logins.owners.studio.length + r.logins.owners.site.length, keys };
  } finally { await db.end().catch(() => {}); }
}
const nap = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const old = () => ({ url: getSupabaseUrl(), key: getEnv("SUPABASE_SERVICE_ROLE_KEY"), fetch: direct });
const oldRpc = async (name: string, body: any, first = true) => { const f = old(); return direct(`${f.url}/rest/v1/rpc/${name}`, { method: "POST", headers: { apikey: f.key, authorization: `Bearer ${f.key}`, "content-type": "application/json", ...(first ? { "x-studio-move": "1" } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) }); };
async function lockOld(until: string | null) { const r = await oldRpc("studio_move_lock", { p_until: until }); if (!r.ok) throw new Error(`Supabase could not be ${until ? "closed" : "opened"} for saving (${r.status}).`); }
const PAUSE = 60_000, soon = () => new Date(Date.now() + PAUSE).toISOString();
/** Keeps a pause going only while this process is alive and working: after a crash it is over within a minute. */
function keep(renew: () => unknown) { const t = setInterval(() => { Promise.resolve().then(renew).catch(() => {}); }, 15_000); return () => clearInterval(t); }

/** The switch: Supabase stops saving, the last changes are copied and proven, then the own database takes over. Any doubt: nothing is switched. */
async function switchNow() {
  await copyNow(); // most of the work, while everything still runs
  await lockOld(soon());
  const stop = keep(() => lockOld(soon()));
  try {
    // Proof that Supabase really refuses to save now; without it a change could land there unseen.
    if ((await oldRpc("studio_move_lock", { p_until: soon() }, false)).status !== 503) throw new Error("Supabase still accepts changes; the gate is not on.");
    await nap(2000);
    const r = await copyNow();
    if (r.different || r.broken.length) throw new Error(`Not switched: ${r.different} rows differ, ${r.broken.length} broken links.`);
    stop(); await nap(1000); await lockOld("infinity"); chooseDatabase("mysql");
    return { switched: true, ...r };
  } catch (e) { stop(); await nap(1000); await lockOld(null).catch(() => {}); throw e; }
}
async function backOnce() {
  const db = await mysql.createConnection({ uri: address(), ...CONNECTION, connectTimeout: 10_000 }), g = gateway();
  try { return await carryBack(db, schema, old(), (id) => transact(g.engine, SERVER, (tx) => readKey(tx, id))); } finally { await db.end().catch(() => {}); }
}
/** The way back: everything new here is carried to Supabase and proven, then Supabase takes over again. Any doubt: the own database stays in use. */
async function returnNow() {
  const first = await backOnce(); // most of the work, while everything still runs
  const pause = () => chooseDatabase("mysql", Date.now() + PAUSE); pause();
  const stop = keep(pause);
  try {
    await nap(4000); // every server process has seen the pause, and saves that had begun are finished
    const last = await backOnce();
    if (last.left.length) throw new Error(`Not returned: ${last.left.join(", ")} differ.`);
    if (!waiting()) throw new Error("Not returned: it took too long. Please start again.");
    stop(); await lockOld(null); chooseDatabase("supabase");
    return { returned: true, first, last };
  } catch (e) { stop(); chooseDatabase("mysql"); throw e; }
}
/** Works whichever database is in use: Supabase's own timed-work word also opens this one address. */
async function mayAsk(req: Request): Promise<boolean> {
  if (await verifyCronOrOwnerAuth(req).catch(() => false)) return true;
  const word = /^Bearer (.{32,200})$/.exec(req.headers.authorization || "")?.[1];
  if (!word || !ownDatabase()) return false;
  const r = await oldRpc("studio_os_cron_secret_matches", { p_token: word }).catch(() => null);
  return Boolean(r?.ok) && (await r!.json()) === true;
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
    if (!(await mayAsk(req))) return res.status(401).json({ error: "Not allowed." });
    const step = String(req.query.step || "status");
    if (step === "status") {
      const facts = getEnv("DATABASE_URL") ? await Promise.resolve().then(() => getPool()).then((p) => p.query<any[]>("SELECT VERSION() v, @@global.wait_timeout w, DATABASE() d, @@max_allowed_packet p, @@max_user_connections c, @@collation_database k")).then((r) => r[0][0], (e) => ({ error: e?.code || e?.message })) : { error: "DATABASE_URL is not set" };
      return res.json({ own: ownDatabase(), facts, job });
    }
    const steps: Record<string, () => Promise<unknown>> = ownDatabase() ? { return: returnNow, back: backOnce } : { copy: copyNow, digest, compare: compareNow, switch: switchNow };
    if (!steps[step] || (["switch", "return"].includes(step) && req.query.sure !== "yes")) return res.status(409).json({ error: "Not possible now." }); // a copy must never replace the database in use
    if (job?.state === "running") return res.status(409).json({ error: "Already running." });
    const mine: NonNullable<typeof job> = (job = { step, at: new Date().toISOString(), state: "running" });
    const work: Promise<unknown> = steps[step]().then((answer) => { mine.answer = answer; mine.state = "done"; }, (e) => { mine.answer = String(e?.message || e).slice(0, 300); mine.state = "failed"; console.error("[database]", step, mine.answer); });
    await Promise.race([work, new Promise((ok) => setTimeout(ok, 50_000))]);
    res.json(job);
  });
}

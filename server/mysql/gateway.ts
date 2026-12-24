/**
 * One door to the studio's own database. It answers the same addresses as Supabase (`/rest/v1`, `/auth/v1`, `/realtime/v1`),
 * so the app's database client works unchanged with this server as its address. Nothing here runs unless the server is told to use it.
 */
import type { Express, Request as Ask, Response as Reply } from "express";
import type { Server } from "node:http";
import type { Pool } from "mysql2/promise";
import { Auth, SERVER, type LoginMail } from "./auth.js";
import { call, returnsNothing } from "./functions/index.js";
import { open, saveKey, useMasterKey } from "./functions/keys.js";
import { hooks } from "./hooks.js";
import { Jobs } from "./jobs.js";
import { Live, mayHear, maySay } from "./live.js";
import { respond, Rest, RestError, type Engine } from "./rest.js";
import { whoIs, type Owners, type Who } from "./rules.js";
import { transact } from "./store.js";
import type { Column, Schema } from "./ddl.js";

export type GatewaySettings = {
  pool: Pool; schema: Schema; views: Record<string, Column[]>;
  /** The app's two keys: the public one pages use, and the server's own. */
  publicKey: string; serverKey: string;
  /** Protects sign-ins and stored keys. Kept outside the code. */
  secret: string; origin: string; mail(m: LoginMail): Promise<void>;
  /** Runs one of the app's own timed addresses. */
  callJob?(path: string, token: string): Promise<void>;
  quick?: boolean; life?: number; pollEvery?: number;
};
const CORS = { "access-control-allow-origin": "*", "access-control-expose-headers": "Content-Range, Content-Location, Content-Type, X-Total-Count, Link" };
const MAX_BODY = 60 << 20;

export class Gateway {
  readonly engine: Engine; readonly rest: Rest; readonly auth: Auth; readonly live: Live; readonly jobs: Jobs;
  private people = new Map<string, { at: number; who: Promise<Who> }>(); private owners: { at: number; list: Promise<Owners> } | null = null;
  constructor(private s: GatewaySettings) {
    if (!s.publicKey || !s.serverKey || s.publicKey === s.serverKey) throw new Error("The app's two database keys are missing.");
    useMasterKey(s.secret);
    this.engine = { pool: s.pool, schema: s.schema, views: s.views, hooks, onChange: (c, m) => { if (c.some((x) => /^studio_(members|client_contacts|clients)$/.test(x.table))) this.people.clear(); this.live.changed(c, m); } };
    this.rest = new Rest(this.engine);
    this.auth = new Auth(this.engine, { secret: s.secret, origin: s.origin, mail: s.mail, quick: s.quick, life: s.life });
    this.live = new Live(this.engine, async (token) => { const id = await this.identify(token); return id && { who: id.who, until: id.until }; }, [s.publicKey, s.serverKey], s.pollEvery);
    this.jobs = new Jobs(this.engine, async (path) => { if (s.callJob) await s.callJob(path, await this.jobToken()); }, this.auth.tidy);
  }
  private ask = async (sql: string, p: any[]) => (await this.s.pool.query<any[]>(sql, p))[0];

  /** The owners' addresses live in the database, encrypted, never in the code. */
  async ownerList(): Promise<Owners> {
    const load = async () => { const k = (await this.ask("SELECT id,secret FROM studio_keys WHERE name='owners'", []))[0]; return k ? (JSON.parse(open(k.secret, k.id)) as Owners) : { studio: [], site: [] }; };
    if (!this.owners || Date.now() - this.owners.at > 60_000) { const mine = { at: Date.now(), list: load() }; mine.list.catch(() => { if (this.owners === mine) this.owners = null; }); this.owners = mine; }
    return this.owners.list;
  }
  setOwners = (o: Owners) => transact(this.engine, SERVER, async (tx) => { await saveKey(tx, "owners", JSON.stringify(o)); }).then(() => { this.owners = null; this.people.clear(); });
  /** The word our own timed jobs show at the door. Made once, whichever process is first. */
  private word: Promise<string> | null = null;
  private jobToken(): Promise<string> { return (this.word ??= this.findWord().catch(() => this.findWord()).catch((e) => { this.word = null; throw e; })); }
  private findWord = () => transact(this.engine, SERVER, async (tx) => {
    const k = await tx.row("studio_keys", "WHERE t.name='studio_os_cron_secret'");
    if (k) return open(k.secret, k.id);
    const word = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
    await saveKey(tx, "studio_os_cron_secret", word);
    return word;
  });

  /** `null`: not a valid key or sign-in. `"old"`: its hour is over. */
  async identify(token: string): Promise<{ who: Who; until: number } | null> { const x = await this.person(token); return x === "old" ? null : x; }
  private async person(token: string): Promise<{ who: Who; until: number } | "old" | null> {
    if (token === this.s.serverKey) return { who: SERVER, until: Infinity };
    if (!token || token === this.s.publicKey) return { who: { ...SERVER, role: "anon" }, until: Infinity };
    const c = this.auth.read(token);
    if (!c) return null;
    if (c === "old") return "old";
    const id = `${c.sub} ${c.email}`, had = this.people.get(id);
    if (had && Date.now() - had.at < 3000) return { who: await had.who, until: c.exp * 1000 };
    if (this.people.size > 500) this.people.clear();
    const who = this.ownerList().then((o) => whoIs(this.ask, o, { role: "authenticated", uid: c.sub, email: c.email }));
    this.people.set(id, { at: Date.now(), who }); who.catch(() => this.people.delete(id));
    return { who: await who, until: c.exp * 1000 };
  }

  /** Answers one request. Used by web visitors through `mount`, and directly by this server's own code. */
  fetch = async (input: string | URL | Request, init?: RequestInit, ip = ""): Promise<Response> => {
    const req = new Request(input as any, init), answer = await this.route(req, ip), headers = new Headers(answer.headers);
    for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
    if (!headers.has("cache-control")) headers.set("cache-control", "no-store");
    return new Response(answer.body, { status: answer.status, headers });
  };
  private async route(req: Request, ip: string): Promise<Response> {
    const path = new URL(req.url).pathname, no = (status: number, code: string, message: string) => Response.json({ code, message, details: null, hint: null }, { status });
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { "access-control-allow-methods": "GET,HEAD,POST,PATCH,PUT,DELETE,OPTIONS", "access-control-allow-headers": req.headers.get("access-control-request-headers") || "*", "access-control-max-age": "3600" } });
    const key = req.headers.get("apikey") || "", bearer = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    if (path === "/auth/v1/verify" && req.method === "GET") return this.auth.handle(req, false, ip); // opened from an email
    if (key !== this.s.publicKey && key !== this.s.serverKey) return Response.json({ message: key ? "Invalid API key" : "No API key found in request" }, { status: 401 });
    if (path.startsWith("/auth/v1/")) return this.auth.handle(req, (bearer || key) === this.s.serverKey, ip);
    try {
      const id = await this.person(bearer || key);
      if (!id) return no(401, "PGRST301", "No suitable key or wrong key type");
      if (id === "old") return no(401, "PGRST303", "JWT expired");
      if (path === "/realtime/v1/api/broadcast" && req.method === "POST") {
        for (const m of ((await req.json())?.messages || []).slice(0, 50)) if (!m.private || id.who.role === "service_role" || maySay(id.who, m.topic)) await this.live.say(String(m.topic), String(m.event), m.payload ?? {}, Boolean(m.private));
        return new Response(null, { status: 202 });
      }
      const rpc = /^\/rest\/v1\/rpc\/([a-z0-9_]+)$/.exec(path)?.[1];
      if (rpc) return await this.rpc(id.who, rpc, req);
      if (/^\/rest\/v1\/[^/]+$/.test(path)) return await respond(this.rest, id.who, req);
      return no(404, "PGRST125", "Invalid path specified in request URL");
    } catch (e: any) {
      if (e instanceof RestError) return Response.json({ code: e.code, message: e.message, details: e.details ?? null, hint: null }, { status: e.status });
      console.error("database request failed", e?.code || e?.message);
      return no(503, "PGRST000", "The database is not available right now. Please try again.");
    }
  }
  private async rpc(who: Who, name: string, req: Request): Promise<Response> {
    let given: any = {};
    if (req.method === "GET" || req.method === "HEAD") given = Object.fromEntries(new URL(req.url).searchParams);
    else { const text = await req.text(); try { given = text ? JSON.parse(text) : {}; } catch { throw new RestError(400, "PGRST102", "Empty or invalid json"); } }
    const out = await call(this.engine, who, name, given);
    if (returnsNothing(name)) return new Response(null, { status: 204 });
    if (/vnd\.pgrst\.object\+json/.test(req.headers.get("accept") || "") && Array.isArray(out)) {
      if (out.length !== 1) throw new RestError(406, "PGRST116", "Cannot coerce the result to a single JSON object", `The result contains ${out.length} rows`);
      return Response.json(out[0]);
    }
    return new Response(req.method === "HEAD" ? null : JSON.stringify(out), { headers: { "content-type": "application/json; charset=utf-8" } });
  }

  /** Puts the door in front of the web server. Must come before anything that reads request bodies. */
  mount(app: Express) { app.use(this.door()); }
  door() {
    return async (req: Ask, res: Reply, next: () => void) => {
      // Asked every minute from outside, so timed work happens even when nobody has the site open.
      if (req.path === "/api/cron/tick") return void res.json({ ran: (await this.jobs.tick()).length });
      if (!/^\/(rest|auth|realtime)\/v1\//.test(req.path)) return next();
      try {
        const parts: Buffer[] = []; let size = 0;
        for await (const b of req) { size += b.length; if (size > MAX_BODY) { res.status(413).json({ message: "Request is too large" }); return; } parts.push(b); }
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string" && !["host", "connection", "content-length", "transfer-encoding"].includes(k)) headers.set(k, v);
        const a = await this.fetch(new URL(req.originalUrl, this.s.origin), { method: req.method, headers, ...(["GET", "HEAD"].includes(req.method) ? {} : { body: Buffer.concat(parts) }) }, req.ip || "");
        res.status(a.status); a.headers.forEach((v, k) => res.setHeader(k, v));
        res.end(Buffer.from(await a.arrayBuffer()));
      } catch (e: any) { console.error("gateway failed", e?.message); if (!res.headersSent) res.status(500).json({ message: "Please try again." }); }
    };
  }
  attach(server: Server) { this.live.attach(server); this.jobs.start(); }
  /** When the other database is chosen again: no new visitors, no timed work. */
  pause(off: boolean, waiting = false) { this.jobs.held = off || waiting; if (this.off === off) return; this.off = off; this.live.off = off; if (off) this.jobs.stop(); else this.jobs.start(); }
  private off = false;
  close() { this.live.close(); this.jobs.stop(); }
}
export { mayHear };

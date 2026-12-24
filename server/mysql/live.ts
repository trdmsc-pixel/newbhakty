/** Live updates for the open pages: changed rows, short messages and who is online, in the same form the app's Supabase client expects. */
import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import { q, type Schema } from "./ddl.js";
import { and, granted, readable, rowRule, type Who } from "./rules.js";
import type { Broadcast, Changed, Row, Shop } from "./store.js";
import { toMysql } from "./values.js";

/** Tables whose changes the pages may follow. */
export const FOLLOWED = new Set(`navigation_menu portfolio_works pricing_tiers media_assets site_settings chat_sessions chat_messages chat_users studio_settings studio_projects studio_gates studio_tasks studio_deliverables
  studio_inbox_items studio_email_threads studio_notifications studio_portal_messages studio_portal_notifications studio_approvals studio_shots studio_assets studio_review_comments studio_change_requests studio_wa_chats
  studio_ai_activity studio_ai_commands studio_ai_fix_requests studio_ai_fix_messages`.split(/\s+/));

/** Who a sign-in is, and until when. `null`: not valid. */
export type Identify = (token: string) => Promise<{ who: Who; until: number } | null>;
type Follow = { id: number; event: string; schema: string; table: string; filter?: string };
type Channel = { sock: Sock; topic: string; key: string; join: string | null; closed: boolean; self: boolean; ack: boolean; online: boolean; name: string; ref: string; tracked: boolean; follows: Follow[]; token: string; who: Who; until: number; checked: number };
type Sock = { ws: WebSocket; v1: boolean; key: string; channels: Map<string, Channel>; alive: boolean };
type Mail = { kind: "row"; change: Changed; at: string } | { kind: "say"; key: string; event: string; payload: any; from?: string } | { kind: "people"; key: string; joins: Row; leaves: Row };

const uuidTopic = (topic: string, start: string) => (topic.startsWith(start) ? topic.slice(start.length) : null);
/** Private channels: a client's own chat and online state, for that client and the owner. */
export function mayHear(w: Who, topic: string): boolean {
  const id = uuidTopic(topic, "presence:client:") ?? (/^portal-chat:[0-9a-f-]{36}$/.test(topic) ? uuidTopic(topic, "portal-chat:") : null);
  return id !== null && (w.isOwner || w.clientIds.includes(id));
}
export const maySay = (w: Who, topic: string) => topic.startsWith("presence:client:") && mayHear(w, topic);

export function matches(filter: string | undefined, row: Row): boolean {
  const m = filter ? /^([a-z0-9_]+)=(eq|neq|lt|lte|gt|gte|in)\.(.*)$/s.exec(filter) : null;
  if (!filter) return true;
  if (!m || !(m[1] in row)) return false;
  const v = row[m[1]], text = typeof v === "object" && v !== null ? JSON.stringify(v) : String(v);
  if (v === null || v === undefined) return false;
  if (m[2] === "in") return m[3].replace(/^\(|\)$/g, "").split(",").map((x) => x.trim().replace(/^"|"$/g, "")).includes(text);
  const n = typeof v === "number" ? v - Number(m[3]) : text < m[3] ? -1 : text > m[3] ? 1 : 0;
  return { eq: n === 0, neq: n !== 0, lt: n < 0, lte: n <= 0, gt: n > 0, gte: n >= 0 }[m[2] as "eq"];
}

export class Live {
  private me = crypto.randomUUID();
  private wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
  private socks = new Set<Sock>();
  private rooms = new Map<string, Set<Channel>>();
  private seen = new Set<number>(); private last = -1; private busy = false; private timers: NodeJS.Timeout[] = []; private queue: Promise<unknown> = Promise.resolve();
  private next = 1;
  constructor(private shop: Shop, private identify: Identify, private keys: string[], private every = 700) {
    this.timers.push(setInterval(() => void this.poll(), every), setInterval(() => void this.beat(), 20_000));
    for (const t of this.timers) t.unref();
  }
  private ask = async (sql: string, p: any[] = []): Promise<any[]> => (await this.shop.pool.query<any[]>(sql, p))[0];
  /** Not in use: refuse new pages and let the open ones go. */
  private shut = false;
  set off(v: boolean) { this.shut = v; if (v) for (const s of this.socks) s.ws.terminate(); }
  get open() { return this.socks.size; }

  attach(server: Server) {
    server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      const url = new URL(req.url || "/", "http://x");
      if (url.pathname !== "/realtime/v1/websocket") return;
      const key = url.searchParams.get("apikey") || "";
      if (this.shut || !this.keys.includes(key) || this.socks.size > 2000) { socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n"); return; }
      this.wss.handleUpgrade(req, socket, head, (ws) => this.welcome({ ws, v1: url.searchParams.get("vsn") === "1.0.0", key, channels: new Map(), alive: true }));
    });
  }
  close() { this.timers.forEach(clearInterval); for (const s of this.socks) s.ws.terminate(); this.wss.close(); }

  private welcome(s: Sock) {
    this.socks.add(s);
    let turn: Promise<unknown> = Promise.resolve();
    s.ws.on("pong", () => { s.alive = true; });
    s.ws.on("message", (data, binary) => { s.alive = true; turn = turn.then(() => this.hear(s, data as Buffer, binary)).catch((e) => console.error("live message failed", e?.message)); });
    s.ws.on("error", () => s.ws.terminate());
    s.ws.on("close", () => { this.socks.delete(s); turn = turn.then(() => Promise.all([...s.channels.values()].map((c) => this.leave(c)))).catch(() => {}); });
  }
  private write(s: Sock, join: string | null, ref: string | null, topic: string, event: string, payload: any) {
    if (s.ws.readyState !== WebSocket.OPEN) return;
    if (s.ws.bufferedAmount > 8 << 20) return s.ws.terminate(); // a page that no longer reads; it will connect again
    s.ws.send(JSON.stringify(s.v1 ? { topic, event, payload, ref } : [join, ref, topic, event, payload]));
  }
  private push = (c: Channel, event: string, payload: any) => { if (!c.closed) this.write(c.sock, c.join, null, c.topic, event, payload); };

  private async hear(s: Sock, data: Buffer, binary: boolean) {
    let join: string | null, ref: string | null, topic: string, event: string, payload: any;
    if (binary) {
      if (data[0] !== 3) return;
      const [a, b, t, e, m, enc] = [...data.subarray(1, 7)]; let at = 7; const take = (n: number) => data.subarray(at, (at += n)).toString();
      join = take(a) || null; ref = take(b) || null; topic = take(t); const name = take(e); take(m);
      if (enc !== 1) return;
      event = "broadcast"; payload = { type: "broadcast", event: name, payload: JSON.parse(data.subarray(at).toString() || "{}") };
    } else {
      const x = JSON.parse(data.toString());
      [join, ref, topic, event, payload] = Array.isArray(x) ? x as any : [x.join_ref ?? x.ref ?? null, x.ref ?? null, x.topic, x.event, x.payload];
    }
    const reply = (status: string, response: any = {}) => this.write(s, join, ref, topic, "phx_reply", { status, response });
    if (topic === "phoenix") return reply("ok");
    if (event === "phx_join") return this.join(s, join, topic, payload || {}, reply);
    const c = s.channels.get(topic);
    if (!c || (join && c.join && join !== c.join)) return event === "phx_leave" ? reply("ok") : undefined;
    if (event === "phx_leave") { await this.leave(c); reply("ok"); return this.write(s, join, ref, topic, "phx_close", {}); }
    if (event === "access_token") return this.renew(c, String(payload?.access_token || ""));
    const secret = c.key.startsWith("private "), allowed = !secret || maySay(c.who, c.key.slice(8));
    if (event === "broadcast") {
      if (allowed) await this.post({ kind: "say", key: c.key, event: String(payload?.event), payload: payload?.payload ?? {}, from: c.self ? undefined : c.ref });
      if (c.ack) reply(allowed ? "ok" : "error");
    } else if (event === "presence") {
      if (allowed && payload?.event === "track") await this.track(c, payload.payload ?? {});
      else if (payload?.event === "untrack") await this.untrack(c);
      reply(allowed ? "ok" : "error");
    }
  }
  private async known(s: Sock, token: string) { return this.identify(token || s.key); }

  private async join(s: Sock, join: string | null, topic: string, p: any, reply: (status: string, r?: any) => void) {
    const cfg = p.config || {}, secret = Boolean(cfg.private), bare = topic.replace(/^realtime:/, ""), token = String(p.access_token || "");
    const id = await this.known(s, token);
    if (!id) return reply("error", { reason: "InvalidJWTToken: Token has expired or is not valid" });
    if (secret && !mayHear(id.who, bare)) return reply("error", { reason: `Unauthorized: You do not have permissions to read from this Channel topic: ${bare}` });
    const old = s.channels.get(topic);
    if (old) await this.leave(old);
    if (s.channels.size >= 100) return reply("error", { reason: "ChannelRateLimitReached: Too many channels" });
    const follows: Follow[] = (Array.isArray(cfg.postgres_changes) ? cfg.postgres_changes : []).map((f: any) => ({ id: this.next++, event: String(f.event || "*").toUpperCase(), schema: String(f.schema || "public"), table: String(f.table || "*"), filter: f.filter || undefined }));
    const c: Channel = { sock: s, topic, key: `${secret ? "private" : "open"} ${bare}`, join, closed: false, self: Boolean(cfg.broadcast?.self), ack: Boolean(cfg.broadcast?.ack), online: cfg.presence?.enabled !== false, name: "", ref: crypto.randomUUID(), tracked: false, follows, token, who: id.who, until: id.until, checked: Date.now() };
    c.name = String(cfg.presence?.key || c.ref).slice(0, 255);
    s.channels.set(topic, c);
    if (s.ws.readyState !== WebSocket.OPEN) { s.channels.delete(topic); return; }
    if (!this.rooms.has(c.key)) this.rooms.set(c.key, new Set());
    this.rooms.get(c.key)!.add(c);
    if (this.last < 0) await this.catchUp();
    reply("ok", { postgres_changes: follows.map((f) => ({ id: f.id, event: f.event, schema: f.schema, table: f.table, ...(f.filter ? { filter: f.filter } : {}) })) });
    if (follows.length) this.push(c, "system", { channel: bare, extension: "postgres_changes", message: "Subscribed to PostgreSQL", status: "ok" });
    if (c.online) this.push(c, "presence_state", await this.people(c.key));
  }
  private async leave(c: Channel) {
    if (c.closed) return;
    c.closed = true;
    if (c.sock.channels.get(c.topic) === c) c.sock.channels.delete(c.topic);
    const room = this.rooms.get(c.key); room?.delete(c); if (!room?.size) this.rooms.delete(c.key);
    await this.untrack(c);
  }
  private async renew(c: Channel, token: string) {
    const id = await this.known(c.sock, token);
    if (!id || (c.key.startsWith("private ") && !mayHear(id.who, c.key.slice(8)))) return this.stop(c);
    Object.assign(c, { token, who: id.who, until: id.until, checked: Date.now() });
  }
  /** The sign-in is over: the page joins again with a fresh one. */
  private async stop(c: Channel) { this.push(c, "phx_error", { reason: "Token has expired" }); await this.leave(c); }

  /* ---------- who is online ---------- */
  private async people(key: string): Promise<Row> {
    const out: Row = {};
    for (const r of await this.ask("SELECT ref,name,meta FROM studio_live_people WHERE channel=? AND seen > CURRENT_TIMESTAMP(3) - INTERVAL 70 SECOND ORDER BY seen", [key])) (out[r.name] ??= { metas: [] }).metas.push({ ...JSON.parse(r.meta), phx_ref: r.ref });
    return out;
  }
  private meta = new Map<string, any>();
  private one = (c: Channel) => ({ [c.name]: { metas: [{ ...this.meta.get(c.ref), phx_ref: c.ref }] } });
  private async track(c: Channel, meta: any) {
    const leaves = c.tracked ? this.one(c) : {};
    if (c.tracked) { await this.ask("DELETE FROM studio_live_people WHERE ref=?", [c.ref]); this.meta.delete(c.ref); c.ref = crypto.randomUUID(); }
    if (c.closed) return;
    this.meta.set(c.ref, meta); c.tracked = true;
    await this.ask("INSERT INTO studio_live_people (channel,ref,name,meta,sender) VALUES (?,?,?,?,?)", [c.key, c.ref, c.name, JSON.stringify(meta), this.me]);
    await this.post({ kind: "people", key: c.key, joins: this.one(c), leaves });
  }
  private async untrack(c: Channel) {
    if (!c.tracked) return;
    const leaves = this.one(c); c.tracked = false; this.meta.delete(c.ref);
    await this.ask("DELETE FROM studio_live_people WHERE ref=?", [c.ref]);
    await this.post({ kind: "people", key: c.key, joins: {}, leaves });
  }

  /* ---------- passing messages on ---------- */
  /** After a saved change: tell the pages here at once, and the other server processes through the database. */
  changed = (changes: Changed[], sends: Broadcast[]) => {
    const at = new Date().toISOString();
    for (const c of changes) if (FOLLOWED.has(c.table)) void this.post({ kind: "row", change: c, at });
    for (const s of sends) void this.post({ kind: "say", key: `private ${s.topic}`, event: s.event, payload: { ...s.payload, id: crypto.randomUUID() } });
  };
  say(topic: string, event: string, payload: any, secret: boolean) { return this.post({ kind: "say", key: `${secret ? "private" : "open"} ${topic}`, event, payload }); }
  private post(m: Mail): Promise<unknown> {
    this.deliver(m);
    return this.ask("INSERT INTO studio_live (sender,body) VALUES (?,?)", [this.me, JSON.stringify(m)]).catch((e) => console.error("live update not passed on", e?.code || e?.message));
  }
  private deliver(m: Mail) { this.queue = this.queue.then(() => this.give(m)).catch((e) => console.error("live update failed", e?.message)); }
  /** Start from now: everything already there is old news. */
  private async catchUp() { const ids = (await this.ask("SELECT id FROM studio_live ORDER BY id DESC LIMIT 1000")).map((r) => Number(r.id)); for (const id of ids) this.seen.add(id); this.last = Math.max(this.last, ids[0] ?? 0); }
  private async poll() {
    if (this.busy || !this.socks.size || this.last < 0) { if (!this.socks.size) this.last = -1; return; }
    this.busy = true;
    try {
      // Numbers are given out before a message is saved, so look back a little for late ones.
      const rows = await this.ask("SELECT id,sender,body FROM studio_live WHERE id>? AND sender<>? ORDER BY id LIMIT 500", [this.last - 200, this.me]);
      for (const r of rows) { const id = Number(r.id); if (this.seen.has(id)) continue; this.seen.add(id); if (id > this.last) this.last = id; this.deliver(JSON.parse(r.body)); }
      if (this.seen.size > 5000) this.seen = new Set([...this.seen].slice(-1000));
    } catch (e: any) { console.error("live updates paused", e?.code || e?.message); } finally { this.busy = false; }
  }
  private async beat() {
    for (const s of this.socks) { if (!s.alive) { s.ws.terminate(); continue; } s.alive = false; s.ws.ping(); for (const c of [...s.channels.values()]) if (c.until < Date.now() - 60_000) await this.stop(c); }
    const refs = [...this.meta.keys()];
    try {
      if (refs.length) await this.ask("UPDATE studio_live_people SET seen=CURRENT_TIMESTAMP(3) WHERE ref IN (?)", [refs]);
      await this.ask("DELETE FROM studio_live WHERE at < CURRENT_TIMESTAMP(3) - INTERVAL 3 MINUTE LIMIT 5000");
      await this.ask("DELETE FROM studio_live_people WHERE seen < CURRENT_TIMESTAMP(3) - INTERVAL 3 MINUTE");
    } catch (e: any) { console.error("live upkeep failed", e?.code || e?.message); }
  }
  private async give(m: Mail) {
    if (m.kind === "row") return this.row(m.change, m.at);
    for (const c of this.rooms.get(m.key) || []) {
      if (m.kind === "say") { if (c.ref !== m.from) this.push(c, "broadcast", { type: "broadcast", event: m.event, payload: m.payload }); }
      else if (c.online) { // leaving first: the page's client loses track of an entry that is still there when its next one arrives
        if (Object.keys(m.leaves).length) this.push(c, "presence_diff", { joins: {}, leaves: m.leaves });
        if (Object.keys(m.joins).length) this.push(c, "presence_diff", { joins: m.joins, leaves: {} });
      }
    }
  }
  /** Each page only hears of rows its person may read. */
  private async row(ch: Changed, at: string) {
    const t = this.shop.schema[ch.table], key = t.constraints.find((k) => k.kind === "p")!.columns, row = (ch.next ?? ch.prev)!, type = ch.action.toUpperCase();
    const keys = (r: Row) => Object.fromEntries(key.map((k) => [k, r[k]])), may = new Map<string, boolean>();
    for (const s of this.socks) for (const c of s.channels.values()) {
      const ids = c.follows.filter((f) => (f.schema === "public" || f.schema === "*") && (f.table === ch.table || f.table === "*") && (f.event === "*" || f.event === type) && (type === "DELETE" || matches(f.filter, row))).map((f) => f.id);
      if (!ids.length) continue;
      if (c.until < Date.now()) continue;
      if (Date.now() - c.checked > 60_000) { const id = await this.known(s, c.token); if (!id) continue; Object.assign(c, { who: id.who, checked: Date.now() }); }
      const w = c.who, one = `${w.role} ${w.uid}`;
      if (!may.has(one)) {
        let ok = granted(w, ch.table, "select", false) && rowRule(w, ch.table, "select", "t").sql !== "0";
        if (ok && ch.next) { const rule = and({ sql: key.map((k) => `t.${q(k)}=?`).join(" AND "), params: key.map((k) => toMysql(t.columns.find((x) => x.name === k)!, row[k])) }, rowRule(w, ch.table, "select", "t")); ok = (await this.ask(`SELECT 1 FROM ${q(ch.table)} t WHERE ${rule.sql} LIMIT 1`, rule.params)).length > 0; }
        may.set(one, ok);
      }
      if (!may.get(one)) continue;
      const cols = t.columns.filter((x) => readable(w, ch.table, x)), shown = (r: Row) => Object.fromEntries(cols.map((x) => [x.name, r[x.name] ?? null]));
      this.push(c, "postgres_changes", { ids, data: { schema: "public", table: ch.table, commit_timestamp: at, type, columns: cols.map((x) => ({ name: x.name, type: "text" })), ...(ch.next ? { record: shown(ch.next) } : {}), ...(type === "INSERT" ? {} : { old_record: keys(ch.prev ?? row) }), errors: null } });
    }
  }
}

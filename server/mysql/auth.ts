/** Sign-ins, answering the same web requests as Supabase's login service, with the same stored passwords. */
import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import type { Who } from "./rules.js";
import { stamp, transact, type Row, type Shop, type Tx } from "./store.js";

export type Claims = { sub: string; email: string | null; role: string; session_id: string; exp: number; iat: number; app_metadata?: any; user_metadata?: any };
export type LoginMail = { to: string; kind: "magiclink" | "invite"; link: string };
export type AuthSettings = { secret: string; /** Where links in emails point. */ origin: string; mail(m: LoginMail): Promise<void>; life?: number; again?: number; quick?: boolean };
export const SERVER: Who = { role: "service_role", uid: null, email: null, isOwner: false, memberId: null, siteAdmin: false, contactId: null, contactRole: "viewer", clientIds: [] };

class AuthError extends Error { constructor(public status: number, public code: string, message: string) { super(message); } }
const b64 = (v: any) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
const print = (s: string) => createHash("sha256").update(s).digest("hex");
const clean = (e: any) => String(e ?? "").trim().toLowerCase();
const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
const DAY = 864e5, LINK_LIFE = 3600e3;

export class Auth {
  private signKey: Buffer; private turnKey: Buffer; private tries = new Map<string, number[]>(); private decoy: Promise<string>;
  constructor(private shop: Shop, private s: AuthSettings) {
    if (s.secret.length < 32) throw new Error("The server's sign-in secret is missing or too short.");
    const part = (name: string) => Buffer.from(hkdfSync("sha256", s.secret, "studio-os", name, 32));
    this.signKey = part("sign-in"); this.turnKey = part("stay signed in");
    this.decoy = bcrypt.hash(randomBytes(12).toString("hex"), s.quick ? 4 : 10);
  }
  private hash = (password: string) => bcrypt.hash(password, this.s.quick ? 4 : 10);

  /* ---------- tokens ---------- */
  private token(u: Row, session: string): { text: string; exp: number } {
    const iat = Math.floor(Date.now() / 1000), exp = iat + (this.s.life ?? 3600);
    const body = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ iss: `${this.s.origin}/auth/v1`, sub: u.id, aud: "authenticated", exp, iat, email: u.email ?? "", phone: "", app_metadata: u.raw_app_meta_data ?? {}, user_metadata: u.raw_user_meta_data ?? {}, role: "authenticated", aal: "aal1", session_id: session, is_anonymous: false })}`;
    return { text: `${body}.${createHmac("sha256", this.signKey).update(body).digest("base64url")}`, exp };
  }
  /** Who a sign-in belongs to: null if it is not ours, "old" if its hour is over. */
  read(token: string): Claims | "old" | null {
    const [h, p, sig, more] = token.split(".");
    if (!sig || more !== undefined || !same(createHmac("sha256", this.signKey).update(`${h}.${p}`).digest("base64url"), sig)) return null;
    try {
      if (JSON.parse(Buffer.from(h, "base64url").toString()).alg !== "HS256") return null;
      const c = JSON.parse(Buffer.from(p, "base64url").toString()) as Claims;
      return c.exp * 1000 <= Date.now() ? "old" : c;
    } catch { return null; }
  }
  private stay = (id: string, turn: number) => `${id}.${turn}.${createHmac("sha256", this.turnKey).update(`${id}.${turn}`).digest("base64url")}`;

  private user(u: Row): Row {
    return { id: u.id, aud: "authenticated", role: "authenticated", email: u.email ?? "", email_confirmed_at: u.email_confirmed_at ?? undefined, phone: "", confirmed_at: u.email_confirmed_at ?? undefined, last_sign_in_at: u.last_sign_in_at ?? undefined, app_metadata: u.raw_app_meta_data ?? {}, user_metadata: u.raw_user_meta_data ?? {}, identities: [], created_at: u.created_at, updated_at: u.updated_at, is_anonymous: false };
  }
  private answer(u: Row, session: string, turn: number): Row {
    const t = this.token(u, session);
    return { access_token: t.text, token_type: "bearer", expires_in: this.s.life ?? 3600, expires_at: t.exp, refresh_token: this.stay(session, turn), user: this.user(u) };
  }
  private async start(tx: Tx, u: Row): Promise<Row> {
    const s = await tx.insert("auth_sessions", { id: crypto.randomUUID(), user_id: u.id });
    return this.answer(await tx.change("auth_users", u, { last_sign_in_at: tx.now, updated_at: tx.now }), s.id, 0);
  }
  private run = <T,>(work: (tx: Tx) => Promise<T>) => transact(this.shop, SERVER, work);
  private find = (tx: Tx, email: string) => tx.row("auth_users", "WHERE LOWER(t.email)=? LIMIT 1", email);

  /** Slows down guessing: at most `most` tries in `ms`. */
  private limit(key: string, most: number, ms: number) {
    const now = Date.now(), list = (this.tries.get(key) || []).filter((t) => now - t < ms);
    if (list.length >= most) throw new AuthError(429, "over_request_rate_limit", "Request rate limit reached");
    list.push(now); this.tries.set(key, list);
    if (this.tries.size > 5000) for (const [k, v] of this.tries) if (now - v[v.length - 1] > DAY / 24) this.tries.delete(k);
  }
  private strong(p: any): string {
    if (typeof p !== "string" || p.length < 6) throw new AuthError(422, "weak_password", "Password should be at least 6 characters.");
    if (Buffer.byteLength(p) > 72) throw new AuthError(400, "validation_failed", "Password cannot be longer than 72 characters");
    return p;
  }

  /* ---------- links by email ---------- */
  private async link(tx: Tx, u: Row, kind: LoginMail["kind"], to: string): Promise<LoginMail> {
    const token = randomBytes(32).toString("base64url");
    await tx.ask("DELETE FROM auth_links WHERE user_id=?", u.id);
    await tx.insert("auth_links", { id: crypto.randomUUID(), fingerprint: print(token), user_id: u.id, kind, expires_at: new Date(Date.now() + LINK_LIFE).toISOString() });
    return { to: u.email, kind, link: `${this.s.origin}/auth/v1/verify?token=${token}&type=${kind}&redirect_to=${encodeURIComponent(this.back(to))}` };
  }
  /** After a link, people only ever land on our own site. */
  private back(to: any): string {
    try { const a = new URL(String(to || "/"), this.s.origin), b = new URL(this.s.origin), bare = (u: URL) => u.host.replace(/^www\./, ""); if (a.protocol === b.protocol && bare(a) === bare(b)) return a.href; } catch { /* not an address */ }
    return this.s.origin;
  }
  private async use(token: any, kinds?: string[]): Promise<Row> {
    const done = await this.run(async (tx) => {
      const l = await tx.row("auth_links", "WHERE t.fingerprint=? FOR UPDATE", print(String(token ?? "")));
      if (!l || Date.parse(l.expires_at) < Date.now() || (kinds && !kinds.includes(l.kind))) return null;
      await tx.remove("auth_links", [l]);
      const u = await tx.get("auth_users", l.user_id);
      return u && this.start(tx, u.email_confirmed_at ? u : await tx.change("auth_users", u, { email_confirmed_at: tx.now }));
    });
    if (!done) throw new AuthError(403, "otp_expired", "Email link is invalid or has expired");
    return done;
  }

  /* ---------- the requests ---------- */
  async handle(req: Request, server: boolean, ip = ""): Promise<Response> {
    const url = new URL(req.url), path = url.pathname.replace(/^.*\/auth\/v1/, "").replace(/\/+$/, ""), at = `${req.method} ${path}`;
    const json = (status: number, body: any) => (body === null ? new Response(null, { status }) : Response.json(body, { status }));
    try {
      const text = ["GET", "HEAD"].includes(req.method) ? "" : await req.text();
      let body: Row = {};
      try { body = text ? JSON.parse(text) ?? {} : {}; } catch { throw new AuthError(400, "bad_json", "Could not parse request body as JSON"); }
      const back = url.searchParams.get("redirect_to") || body.redirect_to;
      if (at === "GET /health") return json(200, { name: "Studio sign-in" });
      if (at === "GET /settings") return json(200, { external: { email: true }, disable_signup: true, mailer_autoconfirm: false });
      if (at === "POST /token" && url.searchParams.get("grant_type") === "password") return json(200, await this.password(body, server ? "" : ip));
      if (at === "POST /token" && url.searchParams.get("grant_type") === "refresh_token") return json(200, await this.renew(String(body.refresh_token ?? "")));
      if (at === "GET /verify") {
        const to = this.back(back);
        try {
          const s = await this.use(url.searchParams.get("token"));
          return new Response(null, { status: 303, headers: { "cache-control": "no-store", location: `${to.split("#")[0]}#${new URLSearchParams({ access_token: s.access_token, expires_at: String(s.expires_at), expires_in: String(s.expires_in), refresh_token: s.refresh_token, token_type: "bearer", type: url.searchParams.get("type") === "invite" ? "invite" : "magiclink" })}` } });
        } catch (e) {
          if (!(e instanceof AuthError)) throw e;
          return new Response(null, { status: 303, headers: { location: `${to.split("#")[0]}#${new URLSearchParams({ error: "access_denied", error_code: e.code, error_description: e.message })}` } });
        }
      }
      if (at === "POST /verify") return json(200, await this.use(body.token_hash ?? body.token));
      if (at === "POST /otp" || at === "POST /magiclink") return json(200, await this.otp(clean(body.email), body.create_user !== false && server, back, server ? "" : ip));
      if (at === "POST /signup") throw new AuthError(422, "signup_disabled", "Signups not allowed for this instance");
      if (path === "/invite" || path.startsWith("/admin/")) {
        if (!server) throw new AuthError(403, "not_admin", "User not allowed");
        return json(200, await this.admin(req.method, path, body, back, url));
      }
      return await this.own(at, req, body, url, json);
    } catch (e: any) {
      if (e instanceof AuthError) return json(e.status, { code: e.status, error_code: e.code, msg: e.message });
      console.error("sign-in failed", e?.code || e?.message);
      return json(500, { code: 500, error_code: "unexpected_failure", msg: "Sign-in is not available right now. Please try again." });
    }
  }
  private async password(body: Row, ip: string): Promise<Row> {
    const email = clean(body.email), wrong = () => new AuthError(400, "invalid_credentials", "Invalid login credentials");
    if (ip) this.limit(`ip ${ip}`, 30, 5 * 60e3);
    this.limit(`who ${email}`, 15, 5 * 60e3);
    const u = await this.run((tx) => this.find(tx, email));
    const ok = await bcrypt.compare(String(body.password ?? ""), u?.encrypted_password || (await this.decoy));
    if (!u?.encrypted_password || !ok) throw wrong();
    if (!u.email_confirmed_at) throw new AuthError(400, "email_not_confirmed", "Email not confirmed");
    this.tries.delete(`who ${email}`);
    return this.run(async (tx) => { const now = await tx.get("auth_users", u.id); if (!now) throw wrong(); return this.start(tx, now); });
  }
  private async renew(token: string): Promise<Row> {
    const [id, turn, mark] = token.split("."), n = Number(turn), none = new AuthError(400, "refresh_token_not_found", "Invalid Refresh Token: Refresh Token Not Found");
    if (!mark || !Number.isInteger(n) || !same(this.stay(id, n), token)) throw none;
    const done = await this.run(async (tx) => {
      const s = await tx.row("auth_sessions", "WHERE t.id=? FOR UPDATE", id), u = s && (await tx.get("auth_users", s.user_id));
      if (!s || !u) return null;
      if (n === s.turn) { await tx.change("auth_sessions", s, { turn: n + 1, turned_at: stamp() }); return this.answer(u, id, n + 1); }
      // Two tabs, or an answer lost on the way: the same step may be repeated for a short time.
      if (n === s.turn - 1 && Date.now() - Date.parse(s.turned_at) < (this.s.again ?? 60e3)) return this.answer(u, id, s.turn);
      await tx.remove("auth_sessions", [s]);
      return "used" as const;
    });
    if (done === "used") throw new AuthError(400, "refresh_token_already_used", "Invalid Refresh Token: Already Used");
    if (!done) throw none;
    return done;
  }
  private async otp(email: string, create: boolean, back: any, ip: string): Promise<Row> {
    if (!EMAIL.test(email)) throw new AuthError(400, "validation_failed", "Unable to validate email address: invalid format");
    if (ip) this.limit(`mail ${ip}`, 10, 15 * 60e3);
    const m = await this.run(async (tx) => {
      let u = await this.find(tx, email);
      if (!u && !create) throw new AuthError(422, "otp_disabled", "Signups not allowed for otp");
      u ??= await tx.insert("auth_users", { id: crypto.randomUUID(), email, raw_app_meta_data: { provider: "email", providers: ["email"] }, raw_user_meta_data: {} });
      const last = await tx.row("auth_links", "WHERE t.user_id=? LIMIT 1", u.id), wait = last ? 60 - Math.floor((Date.now() - Date.parse(last.created_at)) / 1000) : 0;
      if (wait > 0) throw new AuthError(429, "over_email_send_rate_limit", `For security purposes, you can only request this after ${wait} seconds.`);
      return this.link(tx, u, "magiclink", back);
    });
    await this.send(m);
    return {};
  }
  private async send(m: LoginMail) {
    try { await this.s.mail(m); } catch (e: any) {
      await this.run((tx) => tx.ask("DELETE l FROM auth_links l JOIN auth_users u ON u.id=l.user_id WHERE LOWER(u.email)=?", m.to.toLowerCase()));
      console.error("sign-in email failed", e?.message);
      throw new AuthError(500, "unexpected_failure", "Error sending magic link email");
    }
  }
  /** What a person may do with their own sign-in. */
  private async own(at: string, req: Request, body: Row, url: URL, json: (s: number, b: any) => Response): Promise<Response> {
    if (!["GET /user", "PUT /user", "POST /logout"].includes(at)) throw new AuthError(404, "not_found", "Not found");
    const c = this.read((req.headers.get("authorization") || "").replace(/^Bearer\s+/i, ""));
    if (!c || c === "old") throw new AuthError(403, "bad_jwt", c === "old" ? "invalid JWT: unable to parse or verify signature, token has invalid claims: token is expired" : "invalid JWT: unable to parse or verify signature");
    return this.run(async (tx) => {
      const s = await tx.get("auth_sessions", c.session_id), u = s && (await tx.get("auth_users", c.sub));
      if (at === "POST /logout") {
        const scope = url.searchParams.get("scope") || "global";
        await tx.ask(scope === "local" ? "DELETE FROM auth_sessions WHERE user_id=? AND id=?" : scope === "others" ? "DELETE FROM auth_sessions WHERE user_id=? AND id<>?" : "DELETE FROM auth_sessions WHERE user_id=?", c.sub, ...(scope === "global" ? [] : [c.session_id]));
        return json(204, null);
      }
      if (!u) throw new AuthError(403, "session_not_found", "Session from session_id claim in JWT does not exist");
      if (at === "GET /user") return json(200, this.user(u));
      if (body.email !== undefined && clean(body.email) !== clean(u.email)) throw new AuthError(422, "validation_failed", "Ask the studio to change the email address.");
      const patch: Row = { updated_at: tx.now };
      if (body.password !== undefined) {
        const p = this.strong(body.password);
        if (u.encrypted_password && (await bcrypt.compare(p, u.encrypted_password))) throw new AuthError(422, "same_password", "New password should be different from the old password.");
        patch.encrypted_password = await this.hash(p);
        await tx.ask("DELETE FROM auth_sessions WHERE user_id=? AND id<>?", u.id, c.session_id);
      }
      if (body.data) patch.raw_user_meta_data = { ...u.raw_user_meta_data, ...body.data };
      return json(200, this.user(await tx.change("auth_users", u, patch)));
    });
  }
  private async admin(method: string, path: string, b: Row, back: any, url: URL): Promise<Row> {
    const taken = () => new AuthError(422, "email_exists", "A user with this email address has already been registered");
    const good = (e: any) => { const x = clean(e); if (!EMAIL.test(x)) throw new AuthError(400, "validation_failed", "Unable to validate email address: invalid format"); return x; };
    if (path === "/invite" && method === "POST") {
      const email = good(b.email), made: { m?: LoginMail; u?: Row } = {};
      await this.run(async (tx) => {
        let u = await this.find(tx, email);
        if (u?.email_confirmed_at) throw taken();
        u = u ? await tx.change("auth_users", u, { raw_user_meta_data: { ...u.raw_user_meta_data, ...b.data } }) : await tx.insert("auth_users", { id: crypto.randomUUID(), email, raw_app_meta_data: { provider: "email", providers: ["email"] }, raw_user_meta_data: b.data ?? {} });
        made.u = u; made.m = await this.link(tx, u, "invite", back);
      });
      await this.send(made.m!);
      return this.user(made.u!);
    }
    const hash = b.password ? await this.hash(this.strong(b.password)) : undefined;
    if (path === "/admin/users" && method === "POST") return this.run(async (tx) => {
      const email = good(b.email);
      if (await this.find(tx, email)) throw taken();
      return this.user(await tx.insert("auth_users", { id: b.id ?? crypto.randomUUID(), email, encrypted_password: hash ?? null, email_confirmed_at: b.email_confirm ? tx.now : null, raw_app_meta_data: { provider: "email", providers: ["email"], ...b.app_metadata }, raw_user_meta_data: { ...b.user_metadata } }));
    });
    if (path === "/admin/users" && method === "GET") return this.run(async (tx) => {
      const size = Math.min(1000, Number(url.searchParams.get("per_page")) || 50), page = Math.max(1, Number(url.searchParams.get("page")) || 1);
      return { aud: "authenticated", users: (await tx.rows("auth_users", "ORDER BY t.created_at DESC, t.id LIMIT ? OFFSET ?", size, (page - 1) * size)).map((u) => this.user(u)) };
    });
    const id = /^\/admin\/users\/([0-9a-f-]{36})$/i.exec(path)?.[1]?.toLowerCase();
    if (!id) throw new AuthError(404, "not_found", "Not found");
    return this.run(async (tx) => {
      const u = await tx.get("auth_users", id);
      if (!u) throw new AuthError(404, "user_not_found", "User not found");
      if (method === "GET") return this.user(u);
      if (method === "DELETE") {
        await tx.ask("DELETE FROM auth_links WHERE user_id=?", id); await tx.ask("DELETE FROM auth_sessions WHERE user_id=?", id);
        await tx.remove("auth_users", [u]);
        return {};
      }
      if (method !== "PUT") throw new AuthError(405, "not_found", "Not found");
      const patch: Row = { updated_at: tx.now };
      if (b.email !== undefined) { const e = good(b.email), other = await this.find(tx, e); if (other && other.id !== id) throw taken(); patch.email = e; }
      if (b.email_confirm) patch.email_confirmed_at = u.email_confirmed_at ?? tx.now;
      if (b.user_metadata) patch.raw_user_meta_data = Object.fromEntries(Object.entries({ ...u.raw_user_meta_data, ...b.user_metadata }).filter(([, v]) => v !== null));
      if (b.app_metadata) patch.raw_app_meta_data = Object.fromEntries(Object.entries({ ...u.raw_app_meta_data, ...b.app_metadata }).filter(([, v]) => v !== null));
      if (hash) { patch.encrypted_password = hash; await tx.ask("DELETE FROM auth_sessions WHERE user_id=?", id); }
      return this.user(await tx.change("auth_users", u, patch));
    });
  }
  /** Links and sign-ins nobody can use any more. */
  tidy = () => this.run(async (tx) => { await tx.ask("DELETE FROM auth_links WHERE expires_at < UTC_TIMESTAMP(6)"); });
}

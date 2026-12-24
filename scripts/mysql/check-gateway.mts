/** Local proof of sign-ins, live updates, timed jobs and stored keys, with the app's own Supabase client and two server processes on one new, empty MySQL database (MYSQL_TEST_URL). */
import fs from "node:fs";
import { createHmac } from "node:crypto";
import express from "express";
import bcrypt from "bcryptjs";
import mysql from "mysql2/promise";
import { createClient } from "@supabase/supabase-js";
import { CONNECTION, prepare } from "../../server/mysql/copy.js";
import { createAll } from "../../server/mysql/ddl.js";
import { SERVER } from "../../server/mysql/auth.js";
import { call } from "../../server/mysql/functions/index.js";
import { Gateway } from "../../server/mysql/gateway.js";
import { matches } from "../../server/mysql/live.js";
import { transact } from "../../server/mysql/store.js";

const url = process.env.MYSQL_TEST_URL || "";
if (!/@127\.0\.0\.1:/.test(url)) throw new Error("Only local test databases are allowed.");
const load = (f: string) => JSON.parse(fs.readFileSync(new URL(`../../server/mysql/${f}`, import.meta.url), "utf8")), schema = load("schema.json");
const db = await mysql.createConnection({ uri: url, ...CONNECTION }); await prepare(db);
if (Number((await db.query<any[]>("SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=DATABASE()"))[0][0].n)) throw new Error("The MySQL test database must be new and empty.");
for (const s of createAll(schema)) await db.query(s);
let good = 0; const bad: string[] = [];
const is = (what: string, a: any, b: any = true) => { if (JSON.stringify(a) === JSON.stringify(b)) good++; else { bad.push(what); console.log(`WRONG ${what}\n  got    ${JSON.stringify(a)?.slice(0, 400)}\n  wanted ${JSON.stringify(b)?.slice(0, 400)}`); } };
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const until = async (f: () => any, ms = 5000) => { const end = Date.now() + ms; while (!f() && Date.now() < end) await wait(25); return Boolean(f()); };

const mails: any[] = [], jobs: string[] = [], PUBLIC = "public-test-key", SERVERKEY = "server-test-key", secret = "s".repeat(40);
const make = async (port: number) => {
  const pool = mysql.createPool({ uri: url, ...CONNECTION, connectionLimit: 6 });
  pool.on("connection", (c: any) => { c.query("SET time_zone='+00:00', sql_mode='STRICT_ALL_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_ZERO_DATE,NO_ZERO_IN_DATE,NO_ENGINE_SUBSTITUTION'"); });
  const g = new Gateway({ pool, schema, views: load("views.json"), publicKey: PUBLIC, serverKey: SERVERKEY, secret, origin: `http://127.0.0.1:${port}`, mail: async (m) => { mails.push(m); }, callJob: async (p, t) => { jobs.push(`${p} ${await call(g.engine, SERVER, "studio_os_cron_secret_matches", { p_token: t })}`); }, quick: true, pollEvery: 150 });
  const app = express(); g.mount(app); const server = app.listen(port, "127.0.0.1"); g.attach(server); g.jobs.stop(); await new Promise((ok) => server.once("listening", ok));
  return { g, server, pool, at: `http://127.0.0.1:${port}` };
};
const A = await make(4711), B = await make(4712);
await A.g.setOwners({ studio: ["owner@x.test"], site: [] });
const client = (at: string, key = PUBLIC) => createClient(at, key, { auth: { persistSession: false, autoRefreshToken: false } });
const admin = client(A.at, SERVERKEY), engine = A.g.engine;

/* sign-ins, with a password stored by Supabase's own kind of lock ($2a$) */
const ids: Record<string, string> = {}, old = (await bcrypt.hash("right-pass", 6)).replace("$2b$", "$2a$");
await transact(engine, SERVER, async (tx) => { for (const n of ["owner", "client1", "client2", "member"]) ids[n] = (await tx.insert("auth_users", { id: crypto.randomUUID(), email: `${n}@x.test`, encrypted_password: old, email_confirmed_at: tx.now, raw_app_meta_data: { provider: "email" }, raw_user_meta_data: { name: n } })).id; });
const owner = client(A.at), c1 = client(A.at), c2 = client(B.at), visitor = client(A.at);
is("wrong password", (await owner.auth.signInWithPassword({ email: "owner@x.test", password: "nope" })).error?.message, "Invalid login credentials");
is("unknown person gets the same answer", (await owner.auth.signInWithPassword({ email: "nobody@x.test", password: "nope" })).error?.message, "Invalid login credentials");
const first = (await owner.auth.signInWithPassword({ email: " Owner@X.test", password: "right-pass" })).data;
is("sign in", first.user?.id, ids.owner);
await c1.auth.signInWithPassword({ email: "client1@x.test", password: "right-pass" }); await c2.auth.signInWithPassword({ email: "client2@x.test", password: "right-pass" });
is("who am I", (await admin.auth.getUser(first.session!.access_token)).data.user?.email, "owner@x.test");
is("owner rule", (await owner.rpc("studio_os_is_owner")).data, true); is("client is not owner", (await c1.rpc("studio_os_is_owner")).data, false);
const [h, p, s] = first.session!.access_token.split("."), b64 = (o: any) => Buffer.from(JSON.stringify(o)).toString("base64url");
const forged = [`${h}.${b64({ ...JSON.parse(Buffer.from(p, "base64url").toString()), email: "x@x.test" })}.${s}`, `${b64({ alg: "none" })}.${p}.`, `${b64({ alg: "HS256" })}.${p}.${createHmac("sha256", secret).update(`${b64({ alg: "HS256" })}.${p}`).digest("base64url")}`, "a.b.c", `${h}.${p}.${s}.x`];
for (const f of forged) is("forged sign-in refused", (await fetch(`${A.at}/rest/v1/studio_projects`, { headers: { apikey: PUBLIC, authorization: `Bearer ${f}` } })).status, 401);
is("no key", (await fetch(`${A.at}/rest/v1/site_settings`)).status, 401); is("wrong key", (await fetch(`${A.at}/rest/v1/site_settings`, { headers: { apikey: "x" } })).status, 401);
is("visitor reads the website", (await visitor.from("site_settings").select("*")).error, null); is("visitor cannot read studio", (await visitor.from("studio_projects").select("*")).data, null);
is("private tables have no address", await Promise.all(["auth_users", "studio_keys", "auth_sessions", "auth_links", "studio_live", "studio_jobs"].map(async (t) => (await admin.from(t).select("*")).status)), Array(6).fill(404));
is("visitor is not admin", (await visitor.auth.admin.listUsers()).error?.message, "User not allowed"); is("owner is not admin either", (await fetch(`${A.at}/auth/v1/admin/users`, { headers: { apikey: PUBLIC, authorization: `Bearer ${first.session!.access_token}` } })).status, 403);
is("nobody can sign up", (await visitor.auth.signUp({ email: "new@x.test", password: "123456" })).error?.message, "Signups not allowed for this instance");

/* staying signed in: two tabs on two processes at once, then an old step */
const r0 = first.session!.refresh_token, both = await Promise.all([A, B, A, B].map((x) => client(x.at).auth.refreshSession({ refresh_token: r0 })));
is("tabs renew together", new Set(both.map((x) => x.data.session?.refresh_token ?? x.error?.message)).size, 1);
await db.query("UPDATE auth_sessions SET turned_at=UTC_TIMESTAMP(6) - INTERVAL 5 MINUTE");
is("a stolen old step ends the session", (await client(A.at).auth.refreshSession({ refresh_token: r0 })).error?.message, "Invalid Refresh Token: Already Used");
is("and the newest one too", (await client(A.at).auth.refreshSession({ refresh_token: both[0].data.session!.refresh_token })).error?.message, "Invalid Refresh Token: Refresh Token Not Found");
is("made-up step", (await client(A.at).auth.refreshSession({ refresh_token: r0.replace(/.$/, (x) => (x === "A" ? "B" : "A")).replace(".0.", ".1.") })).error?.code, "refresh_token_not_found");
is("an ended session is nobody", (await admin.auth.getUser(first.session!.access_token)).error?.name, "AuthSessionMissingError");
await owner.auth.signInWithPassword({ email: "owner@x.test", password: "right-pass" });

/* people management */
const made = await admin.auth.admin.createUser({ email: "New@x.test", password: "first-pass", email_confirm: true, user_metadata: { name: "N" }, app_metadata: { role: "portal" } });
is("new login", [made.data.user?.email, made.data.user?.app_metadata, made.data.user?.user_metadata], ["new@x.test", { provider: "email", providers: ["email"], role: "portal" }, { name: "N" }]);
is("same address twice", (await admin.auth.admin.createUser({ email: "new@x.test", password: "first-pass" })).error?.code, "email_exists");
const n1 = client(A.at), n2 = client(B.at); await n1.auth.signInWithPassword({ email: "new@x.test", password: "first-pass" }); await n2.auth.signInWithPassword({ email: "new@x.test", password: "first-pass" });
is("short password", (await n1.auth.updateUser({ password: "123" })).error?.code, "weak_password"); is("same password", (await n1.auth.updateUser({ password: "first-pass" })).error?.code, "same_password");
is("change password", (await n1.auth.updateUser({ password: "second-pass" })).error, null); is("other devices are signed out", (await n2.auth.getUser()).error?.name, "AuthSessionMissingError"); is("this one stays", (await n1.auth.getUser()).data.user?.email, "new@x.test");
is("nobody changes their own address", Boolean((await n1.auth.updateUser({ email: "owner2@x.test" })).error));
await admin.auth.admin.updateUserById(made.data.user!.id, { password: "third-pass" }); is("reset by the studio signs out", (await n1.auth.getUser()).error?.name, "AuthSessionMissingError");
is("new password works", (await n1.auth.signInWithPassword({ email: "new@x.test", password: "third-pass" })).error, null);
is("sign out", (await n1.auth.signOut()).error, null); is("address in use", (await admin.auth.admin.updateUserById(made.data.user!.id, { email: "owner@x.test" })).error?.code, "email_exists");
is("remove login", (await admin.auth.admin.deleteUser(made.data.user!.id)).error, null); is("gone", (await admin.auth.admin.getUserById(made.data.user!.id)).error?.code, "user_not_found");

/* links by email */
const hop = async (l: string) => new URLSearchParams(new URL((await fetch(l, { redirect: "manual" })).headers.get("location")!).hash.slice(1));
is("link for a stranger, asked by a visitor", (await visitor.auth.signInWithOtp({ email: "who@x.test" })).error?.code, "otp_disabled");
is("link asked", (await visitor.auth.signInWithOtp({ email: "client1@x.test", options: { emailRedirectTo: "https://evil.example/x", shouldCreateUser: false } })).error, null);
is("links only lead home", new URL(mails[0].link).searchParams.get("redirect_to"), A.at); is("not twice in a minute", (await visitor.auth.signInWithOtp({ email: "client1@x.test", options: { shouldCreateUser: false } })).error?.status, 429);
const l1 = await hop(mails[0].link); is("link signs in", (await admin.auth.getUser(l1.get("access_token")!)).data.user?.email, "client1@x.test"); is("link works once", (await hop(mails[0].link)).get("error_code"), "otp_expired");
const inv = await admin.auth.admin.inviteUserByEmail("member2@x.test", { redirectTo: `${A.at}/studio-os`, data: { studio_role: "editor" } }); is("invite", [inv.data.user?.email, mails[1].kind, new URL(mails[1].link).searchParams.get("redirect_to")], ["member2@x.test", "invite", `${A.at}/studio-os`]);
const l2 = await hop(mails[1].link); is("invite signs in", [l2.get("type"), Boolean(l2.get("access_token"))], ["invite", true]); is("invite a known person", (await admin.auth.admin.inviteUserByEmail("member2@x.test")).error?.code, "email_exists");

/* live updates: the owner on process B, clients on both, changes on A */
const [k1, k2] = await transact(engine, SERVER, async (tx) => { const out: string[] = []; for (const n of [1, 2]) { const c = await tx.insert("studio_clients", { name: `Client ${n}`, organisation: "" }); await tx.insert("studio_client_contacts", { client_id: c.id, name: `P${n}`, email: `client${n}@x.test`, is_portal_user: true, auth_user_id: ids[`client${n}`], portal_role: "admin" }); out.push(c.id); } return out; });
const ownerB = client(B.at); await ownerB.auth.signInWithPassword({ email: "owner@x.test", password: "right-pass" });
const heard: Record<string, any[]> = { owner: [], c1: [], c2: [], visitor: [], filter: [], site: [] };
const follow = (c: any, list: any[], name: string, f: any) => new Promise<string>((ok) => { c.channel(name).on("postgres_changes", { event: "*", schema: "public", ...f }, (m: any) => list.push(m)).subscribe((x: string) => x !== "CLOSED" && ok(x)); });
is("followers join", await Promise.all([follow(ownerB, heard.owner, "o", { table: "studio_portal_notifications" }), follow(c1, heard.c1, "a", { table: "studio_portal_notifications" }), follow(c2, heard.c2, "b", { table: "studio_portal_notifications" }), follow(visitor, heard.visitor, "v", { table: "studio_portal_notifications" }), follow(ownerB, heard.filter, "f", { table: "studio_portal_notifications", filter: `client_id=eq.${k2}` }), follow(visitor, heard.site, "s", { table: "site_settings" })]), Array(6).fill("SUBSCRIBED"));
const t0 = Date.now(), note = (await admin.from("studio_portal_notifications").insert({ client_id: k1, kind: "message", title: "नमस्ते" }).select().single()).data;
is("owner hears on the other process", await until(() => heard.owner.length)); console.log(`  heard after ${Date.now() - t0} ms on the other process`);
is("client 1 hears", await until(() => heard.c1.length)); is("the row is whole", heard.c1[0]?.new, note);
await admin.from("studio_portal_notifications").update({ read_at: new Date().toISOString() }).eq("id", note.id); await until(() => heard.owner.length > 1); await admin.from("studio_portal_notifications").delete().eq("id", note.id); await admin.from("site_settings").insert({ key: "k", value: "v" });
await until(() => heard.owner.length > 2 && heard.site.length); await wait(400);
is("three kinds, once each", heard.owner.map((m) => m.eventType), ["INSERT", "UPDATE", "DELETE"]); is("the removed row shows only its id", heard.owner[2]?.old, { id: note.id });
is("client 2 hears nothing of client 1", heard.c2.filter((m) => m.eventType !== "DELETE").length, 0); is("visitor hears nothing private", heard.visitor.length, 0); is("filter", heard.filter.filter((m) => m.eventType !== "DELETE").length, 0); is("visitor hears the website", heard.site[0]?.new.value, "v");
is("filters", [matches("a=in.(x,y)", { a: "y" }), matches("a=gt.9", { a: 10 }), matches("a=eq.null", { a: null }), matches("bad", { a: 1 }), matches(undefined, {})], [true, true, false, false, true]);

/* private channels and who is online */
const room = (c: any, topic: string, more: any = {}) => new Promise<any>((ok) => { const ch = c.channel(topic, { config: { private: true, ...more } }); ch.got = []; ch.on("broadcast", { event: "*" }, (m: any) => ch.got.push(m)).on("presence", { event: "sync" }, () => {}).subscribe((x: string, e: any) => ok(Object.assign(ch, { result: x, why: e?.message }))); });
const chat = await room(c1, `portal-chat:${k1}`), ownerChat = await room(ownerB, `portal-chat:${k1}`), nosy = await room(c2, `portal-chat:${k1}`), nosy2 = await room(visitor, `presence:client:${k1}`);
is("own chat opens", [chat.result, ownerChat.result], ["SUBSCRIBED", "SUBSCRIBED"]); is("someone else's does not", [nosy.result, nosy2.result], ["CHANNEL_ERROR", "CHANNEL_ERROR"]);
const twin = visitor.channel(`portal-chat:${k1}`); const twinGot: any[] = []; await new Promise((ok) => twin.on("broadcast", { event: "*" }, (m) => twinGot.push(m)).subscribe(ok));
is("typing is sent", (await owner.rpc("portal_chat_typing", { p_client: k1, p_thread: null, p_active: true })).error, null);
is("chat hears it on both processes", await until(() => chat.got.length && ownerChat.got.length)); await wait(300); is("an open channel with the same name does not", twinGot.length, 0);
await chat.send({ type: "broadcast", event: "fake", payload: {} }); await wait(400); is("a client cannot speak as the studio", ownerChat.got.filter((m: any) => m.event === "fake").length, 0);
const on1 = await room(c1, `presence:client:${k1}`, { presence: { key: "c-1" } }), onO = await room(ownerB, `presence:client:${k1}`, { presence: { key: "studio-1" } });
is("shown online", await on1.track({ page: "home" }), "ok"); is("online shows", await until(() => onO.presenceState()["c-1"]?.[0]?.page === "home"));
await on1.track({ page: "files" }); is("moves on, still one", await until(() => onO.presenceState()["c-1"]?.length === 1 && onO.presenceState()["c-1"][0].page === "files"));
const late = await room(owner, `presence:client:${k1}`, { presence: { key: "studio-2" } }); is("a late page sees who is there", await until(() => late.presenceState()["c-1"]?.length === 1));
await c1.realtime.disconnect(); is("leaving shows", await until(() => !onO.presenceState()["c-1"]));
const o1 = visitor.channel("analytics-channel"), o2 = client(B.at).channel("analytics-channel"), hits: any[] = []; await new Promise((ok) => o2.on("broadcast", { event: "new-interaction" }, (m) => hits.push(m.payload)).subscribe(ok)); await new Promise((ok) => o1.subscribe(ok));
await o1.send({ type: "broadcast", event: "new-interaction", payload: { a: "é" } }); await client(A.at).channel("analytics-channel").send({ type: "broadcast", event: "new-interaction", payload: { b: 1 } }); is("open messages", await until(() => hits.length === 2)); is("their words", hits, [{ a: "é" }, { b: 1 }]);

/* timed jobs */
const base = Date.parse("2030-01-05T10:07:00Z"); await A.g.jobs.tick(base); is("a new database starts calm", jobs.length, 0);
await Promise.all([A.g.jobs.tick(base + 15 * 60e3), B.g.jobs.tick(base + 15 * 60e3)]); is("due once, on one process, with the right word", jobs, ["/api/cron/gmail-sync true"]);
jobs.length = 0; await A.g.jobs.tick(base + 864e5); is("the daily ones too, once after a sleep", jobs.map((j) => j.split(" ")[0]).sort(), ["/api/cron/backup", "/api/cron/brief", "/api/cron/forecast", "/api/cron/gmail-sync"]);
await transact(engine, SERVER, async (tx) => { await tx.insert("studio_members", { name: "O", email: "owner@x.test", role: "owner", user_id: ids.owner }); for (const k of ["T-1", "T-2"]) await tx.insert("studio_tasks", { key: k, title: "Send cut", type: "promise", status: "todo", promised_to_name: k === "T-1" ? "Asha" : "", due_date: new Date(Date.now() + 36e5).toISOString() }); });
for (const i of [2, 3]) await A.g.jobs.tick(base + i * 864e5); is("promises are told once", (await admin.from("studio_notifications").select("body").eq("kind", "promise_due_3h").order("body")).data?.map((x) => x.body), ["T-1 (Asha): Send cut", "T-2 (Client): Send cut"]);
is("tick answers", (await fetch(`${A.at}/api/cron/tick`)).status, 200);

/* stored keys */
const acc = (await admin.rpc("studio_gmail_save_token", { p_email: "G@x.test", p_label: "G", p_token: "very-secret", p_is_personal: false })).data;
is("a stored key comes back", (await admin.rpc("studio_gmail_get_token", { p_account_id: acc })).data, "very-secret"); is("not for the owner's page", (await owner.rpc("studio_gmail_get_token", { p_account_id: acc })).error?.code, "42501");
is("only locked in the database", ((await db.query<any[]>("SELECT GROUP_CONCAT(secret) s FROM studio_keys"))[0][0].s as string).includes("very-secret"), false);
await admin.rpc("studio_gmail_save_token", { p_email: "g@x.test", p_label: null, p_token: "newer", p_is_personal: false }); is("renewed", (await admin.rpc("studio_gmail_get_token", { p_account_id: acc })).data, "newer");
await admin.rpc("studio_gmail_forget_token", { p_account_id: acc }); is("forgotten", (await admin.rpc("studio_gmail_get_token", { p_account_id: acc })).data, null);

const guess = await Promise.all(Array.from({ length: 20 }, () => client(A.at).auth.signInWithPassword({ email: "client2@x.test", password: "x" }))); is("guessing is slowed", guess.some((x) => x.error?.status === 429));
console.log(`\n${good} right, ${bad.length} wrong`); process.exit(bad.length ? 1 : 0);

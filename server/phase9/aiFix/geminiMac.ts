/**
 * Gemini on the owner's Mac, through Google's Antigravity.
 *
 * The owner pastes one line in Terminal. It connects Antigravity to Studio OS and installs a small caller, which holds a line
 * open to Studio OS and starts Gemini when the owner calls. Studio OS sends only a kind and an id: what Gemini is told, and what it
 * may run, is fixed in the files on the Mac. Nothing here can send a command to the Mac.
 */
import crypto from "node:crypto";
import express, { type Express, type Request, type Response } from "express";
import type { SupabaseClient } from "@supabase/supabase-js";
import * as nova from "../../editSuite/nova.js";
import { ACCESS_SCOPES, mcpAccessOrigin } from "../mcpAccess.js";
import { extractBearerToken, getServiceSupabase, logErrorSafe, verifyOwnerJwt } from "./deps.js";
import { GEMINI_KEY, MAC, MAC_CLIENT, TARGETS } from "./geminiLink.js";
import { endedTurn, nextTurn } from "./chat.js";
import { nextMail, endedMail } from "./mail.js";
import { MAC_SCRIPT } from "./geminiScript.js";

const CLIENTS = "studio_mcp_access_clients", TOKENS = "studio_mcp_access_tokens", REQ = "studio_ai_fix_requests";
const KEY = /^[A-Za-z0-9_-]{43}$/, UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const CODE_MS = 15 * 60_000, KEEP_MS = 90 * 864e5, HOLD_MS = 20_000;
const sha = (v: string) => crypto.createHash("sha256").update(v).digest("hex");
const random = () => crypto.randomBytes(32).toString("base64url");
const iso = (ms = 0) => new Date(Date.now() + ms).toISOString();
const nap = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/** A code for one use, good for 15 minutes. It is worth nothing after that, so it may stand in the Terminal's history. */
export const setupMark = (code: string, now = Date.now()) => `${now + CODE_MS}:${sha(code)}`;
export const setupFits = (mark: unknown, code: string, now = Date.now()) => {
  const [until, hash] = String(mark || "").split(":");
  return KEY.test(code) && Number(until) > now && hash === sha(code);
};
/** Why Gemini came back without an answer, from the caller's short word. */
export const endedWhy = (code: string) => code === "signin" ? "Gemini needs a sign-in on your Mac. Open Terminal, type agy, sign in, then call again."
  : code === "missing" ? "Antigravity's agy command is not on your Mac any more. Connect Gemini again in Settings."
  : code === "0" ? "Gemini ran on your Mac but stopped before it answered. Call it again."
  : "Gemini could not run on your Mac. Open Terminal, type agy to see why, then call again.";

/** The Mac behind this request, only while its connection stands. */
async function macOf(sb: SupabaseClient, req: Request) {
  const key = extractBearerToken(req);
  if (!KEY.test(key)) return null;
  const { data } = await sb.from(TOKENS).select("access_hash,grant_id,expires_at,studio_mcp_access_clients!inner(id,name,grant_id,revoked_at)").eq("access_hash", sha(key)).gt("expires_at", iso()).is("studio_mcp_access_clients.revoked_at", null).maybeSingle();
  const t = data as any, c = t?.studio_mcp_access_clients;
  return c && c.name === MAC_CLIENT && c.grant_id === t.grant_id ? { hash: t.access_hash as string, expires_at: t.expires_at as string } : null;
}
/** The next call for Gemini: a kind, an id, and which call it is. `had` are calls this Mac already took. */
async function nextText(sb: SupabaseClient, had: Set<string>): Promise<string> {
  const { data: t } = await sb.from(TARGETS).select("enabled,fire_token").eq("ai_key", GEMINI_KEY).maybeSingle();
  if (!t || (t as any).enabled === false) return "";
  const test = /^test:([0-9a-f-]{36})$/.exec((t as any).fire_token || "");
  if (test) { await sb.from(TARGETS).update({ fire_token: null }).eq("ai_key", GEMINI_KEY); return `test ${test[1]} 1`; }
  // Someone waiting in Copilot comes first. It goes as "mail", a word every installed caller knows: Gemini follows the task it is given.
  for (const r of await nextTurn(GEMINI_KEY)) { const line = `mail ${r.id} ${r.call_attempts}.1`; if (!had.has(line.replace(/ /g, "/"))) return line; }
  // "reading" too: a Test call asks without an id and may have opened a request that was meant for the real call. X-Had keeps a call from running twice.
  const { data } = await sb.from(REQ).select("id,call_attempts,round").eq("ai_key", GEMINI_KEY).in("status", ["called", "reading"]).order("called_at", { ascending: true }).limit(10);
  for (const r of (data || []) as any[]) { const line = `fix ${r.id} ${r.call_attempts}.${r.round}`; if (!had.has(line.replace(/ /g, "/"))) return line; }
  for (const r of await nextMail(GEMINI_KEY)) { const line = `mail ${r.id} ${r.call_attempts}.${r.round}`; if (!had.has(line.replace(/ /g, "/"))) return line; }
  return "";
}

export function registerGeminiMacRoutes(app: Express, callFix: (sb: SupabaseClient, id: string) => Promise<unknown>) {
  const safe = (fn: (sb: SupabaseClient, req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");
    const sb = getServiceSupabase();
    if (!sb) return void res.status(503).end();
    try { await fn(sb, req, res); } catch (e) { logErrorSafe("gemini-mac", e); if (!res.headersSent) res.status(500).end(); }
  };
  /** The owner's button: the one line to paste. */
  app.post("/api/studio-os/gemini-mac", safe(async (sb, req, res) => {
    const who = await verifyOwnerJwt(extractBearerToken(req));
    if (!who.ok) return res.status(401).json({ error: "Only the owner can do this. Sign in again." });
    const code = random(), { error } = await sb.from(TARGETS).upsert({ ai_key: GEMINI_KEY, enabled: true, fire_token: `${setupMark(code)}:${who.email}`, updated_at: iso() }, { onConflict: "ai_key" });
    if (error) return res.status(503).json({ error: "Studio OS storage is unavailable. Try again." });
    return res.json({ command: `curl -fsSL ${mcpAccessOrigin()}/api/gemini-mac/setup/${code} | bash`, until: iso(CODE_MS) });
  }));
  /** Terminal fetches this once. Only now is the connection made, and its key travels inside the script. */
  app.get("/api/gemini-mac/setup/:code", safe(async (sb, req, res) => {
    res.type("text/plain");
    const code = String(req.params.code || ""), { data: t } = await sb.from(TARGETS).select("fire_token").eq("ai_key", GEMINI_KEY).maybeSingle(), mark = (t as any)?.fire_token;
    const old = 'echo "This line has ended. Press Connect Gemini in Studio OS again for a new one."\nexit 1\n';
    if (!setupFits(mark, code)) return res.send(old);
    const { data: mine } = await sb.from(TARGETS).update({ fire_token: null }).eq("ai_key", GEMINI_KEY).eq("fire_token", mark).select("ai_key");
    if (!mine?.length) return res.send(old);
    const id = random(), key = random(), grant_id = crypto.randomUUID(), origin = mcpAccessOrigin();
    const made = await sb.from(CLIENTS).insert({ id, name: MAC_CLIENT, provider: "gemini", redirect_uri: origin, redirect_uris: [], auth_method: "none", scopes: [...ACCESS_SCOPES], approved_by: String(mark).split(":").slice(2).join(":"), grant_id, connected_at: iso(), owner_created: true });
    const kept = made.error ? made : await sb.from(TOKENS).insert({ access_hash: sha(key), refresh_hash: sha(random()), client_id: id, grant_id, resource: origin + "/api/mcp", expires_at: iso(KEEP_MS), refresh_expires_at: iso() });
    if (kept.error) { logErrorSafe("gemini-mac setup", kept.error); return res.send('echo "Studio OS could not make the connection. Try again."\nexit 1\n'); }
    // One Mac at a time: the line before this one ends here.
    await sb.from(CLIENTS).update({ revoked_at: iso(), scopes: [], grant_id: null }).eq("provider", "gemini").eq("name", MAC_CLIENT).is("revoked_at", null).neq("id", id);
    await sb.from(TARGETS).update({ fire_url: MAC, bell_hash: null, last_check_at: null, last_error: null, last_error_at: null, updated_at: iso() }).eq("ai_key", GEMINI_KEY);
    return res.send(MAC_SCRIPT(origin, key));
  }));
  /** The caller waits here. Answers at once when the owner calls, else with nothing after a while. */
  app.get("/api/gemini-mac/next", safe(async (sb, req, res) => {
    res.type("text/plain");
    const mac = await macOf(sb, req);
    if (!mac) return res.status(401).end();
    await sb.from(TARGETS).update({ last_check_at: iso() }).eq("ai_key", GEMINI_KEY);
    if (Date.parse(mac.expires_at) < Date.now() + KEEP_MS - 864e5) await sb.from(TOKENS).update({ expires_at: iso(KEEP_MS) }).eq("access_hash", mac.hash);
    const had = new Set(String(req.get("x-had") || "").slice(0, 4000).split(",")), edits = req.query.for === "edit", until = Date.now() + HOLD_MS;
    let gone = false; res.on("close", () => { gone = true; });
    while (!gone) {
      const line = edits ? await nova.nextForMac() : await nextText(sb, had);
      if (gone) return; // nobody took it: a text call stands as it was, an edit shows as silent and can be sent again
      if (line) return res.send(line);
      if (Date.now() + 1500 > until) return res.send("");
      await nap(1500);
    }
  }));
  /** Gemini has stopped. When it left something unanswered, say so instead of letting the owner wait. */
  app.post("/api/gemini-mac/ended", express.urlencoded({ extended: false, limit: "200kb" }), safe(async (sb, req, res) => {
    if (!(await macOf(sb, req))) return res.status(401).end();
    const { kind, id, stamp, code } = req.body || {}, why = endedWhy(String(code || ""));
    if (!UUID.test(String(id))) return res.status(400).end();
    if (kind === "edit") await nova.endedOnMac(id, why);
    else if (kind === "mail") { await endedMail(id, String(stamp), why); await endedTurn(id, String(stamp), why, /^\d+$/.test(String(code || "")), String(code) === "0" ? String(req.body.text || "") : ""); }
    else if (kind === "fix") {
      const { data: r } = await sb.from(REQ).select("status,call_attempts,round").eq("id", id).maybeSingle(), x = r as any;
      if (x && `${x.call_attempts}.${x.round}` === stamp && ["called", "reading"].includes(x.status))
        await sb.from(REQ).update({ status: "failed", error: why, updated_at: iso() }).eq("id", id).eq("status", x.status).eq("round", x.round).eq("call_attempts", x.call_attempts);
      else if (x?.status === "redirected") await callFix(sb, id);
    }
    if (code === "signin" || code === "missing") await sb.from(TARGETS).update({ last_error: why, last_error_at: iso() }).eq("ai_key", GEMINI_KEY);
    return res.status(204).end();
  }));
}

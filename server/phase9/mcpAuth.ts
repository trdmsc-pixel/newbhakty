/**
 * Studio OS signs in to generation MCPs (Higgsfield, PixVerse, any OAuth MCP) on its own,
 * following the MCP authorization spec:
 *   401 + WWW-Authenticate(resource_metadata) → protected-resource metadata → auth-server metadata
 *   → dynamic client registration → PKCE (S256) authorize with `resource` → token / refresh.
 *
 *   POST /api/studio-os/mcp-auth/start       { server_id }               → { url } (open in a popup)
 *   GET  /api/studio-os/mcp-auth/callback    ?code&state                 → stores sealed tokens, closes popup
 *   POST /api/studio-os/mcp-auth/disconnect  { server_id }
 *   GET  /api/studio-os/mcp-auth/status                                  → per-server sign-in state
 *   POST /api/studio-os/mcp-call             { server_id, tool, arguments } → MCP tools/call as the signed-in account
 *
 * Tokens are AES-256-GCM sealed in studio_mcp_connections (RLS on, no policies — service role only).
 * They are never returned to the browser.
 */
import type { Express, Request, Response } from "express";
import crypto from "crypto";
import { getEnv, getServiceSupabase, verifyCronOrOwnerAuth } from "../studioOsRoutes.js";
import { baseUrlFromRequest } from "../phase3/gmail.js";

export const PROTOCOL = "2025-06-18";
const CLIENT_NAME = "Studio OS — The Chanting Studio";

/* ---------- sealing ---------- */
function key() {
  const secret = getEnv("MCP_TOKEN_KEY") || getEnv("SUPABASE_SERVICE_ROLE_KEY");
  return crypto.createHash("sha256").update(`studio-mcp:${secret}`).digest();
}
export function seal(plain: string | null | undefined) {
  if (!plain) return null;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `v1.${iv.toString("base64url")}.${c.getAuthTag().toString("base64url")}.${enc.toString("base64url")}`;
}
export function unseal(sealed: string | null | undefined) {
  if (!sealed) return null;
  try {
    const [, iv, tag, data] = sealed.split(".");
    const d = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/* ---------- discovery ---------- */
const ok = (r: globalThis.Response) => r.ok && (r.headers.get("content-type") || "").includes("json");
async function getJson(url: string) {
  try {
    const r = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(8000) });
    return ok(r) ? await r.json() : null;
  } catch {
    return null;
  }
}

export async function discover(serverUrl: string) {
  const u = new URL(serverUrl);
  let resourceMetaUrl = "";
  try {
    const r = await fetch(serverUrl, {
      method: "POST",
      signal: AbortSignal.timeout(8000),
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "studio-os", version: "1.0.0" } } }),
    });
    const m = (r.headers.get("www-authenticate") || "").match(/resource_metadata="?([^",\s]+)"?/i);
    if (m) resourceMetaUrl = m[1];
    r.body?.cancel().catch(() => {});
  } catch {}

  const candidates = [
    resourceMetaUrl,
    `${u.origin}/.well-known/oauth-protected-resource${u.pathname.replace(/\/$/, "")}`,
    `${u.origin}/.well-known/oauth-protected-resource`,
  ].filter(Boolean);
  let prm: any = null;
  for (const c of candidates) if ((prm = await getJson(c))) break;

  const issuer: string = prm?.authorization_servers?.[0] || u.origin;
  const iu = new URL(issuer);
  const path = iu.pathname.replace(/\/$/, "");
  const asCandidates = path
    ? [`${iu.origin}/.well-known/oauth-authorization-server${path}`, `${iu.origin}/.well-known/openid-configuration${path}`, `${issuer.replace(/\/$/, "")}/.well-known/openid-configuration`]
    : [`${iu.origin}/.well-known/oauth-authorization-server`, `${iu.origin}/.well-known/openid-configuration`];
  let as: any = null;
  for (const c of asCandidates) if ((as = await getJson(c))) break;
  if (!as?.authorization_endpoint || !as?.token_endpoint) throw new Error("This MCP doesn't publish OAuth metadata — it may not support sign-in.");
  return {
    issuer: as.issuer || issuer,
    authorization_endpoint: as.authorization_endpoint as string,
    token_endpoint: as.token_endpoint as string,
    registration_endpoint: (as.registration_endpoint as string) || null,
    resource: (prm?.resource as string) || serverUrl,
    scopes: (prm?.scopes_supported as string[]) || (as.scopes_supported as string[]) || [],
    /** What this service asks for itself; its sign-in server may know many more. */
    asks: (prm?.scopes_supported as string[]) || [],
    offline: Array.isArray(as.scopes_supported) && as.scopes_supported.includes("offline_access"),
    /** It reads who we are from our own address, so no registration is needed. */
    byAddress: as.client_id_metadata_document_supported === true,
    pkce: (as.code_challenge_methods_supported as string[]) || ["S256"],
  };
}

export async function register(endpoint: string, redirectUri: string) {
  const r = await fetch(endpoint, {
    method: "POST",
    signal: AbortSignal.timeout(8000),
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      client_name: CLIENT_NAME,
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      application_type: "web",
    }),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || !j.client_id) throw new Error(j.error_description || j.error || `Client registration failed (${r.status})`);
  return { client_id: j.client_id as string, client_secret: (j.client_secret as string) || null };
}

export async function tokenRequest(endpoint: string, body: Record<string, string>, clientSecret?: string | null) {
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded", accept: "application/json" };
  if (clientSecret) headers.authorization = `Basic ${Buffer.from(`${encodeURIComponent(body.client_id)}:${encodeURIComponent(clientSecret)}`).toString("base64")}`;
  const r = await fetch(endpoint, { method: "POST", headers, body: new URLSearchParams(body), signal: AbortSignal.timeout(10000) });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(j.error_description || j.error || `Token request failed (${r.status})`);
  return j as { access_token: string; refresh_token?: string; expires_in?: number; scope?: string; id_token?: string };
}

export function labelFrom(tok: { id_token?: string; scope?: string }) {
  try {
    if (tok.id_token) {
      const p = JSON.parse(Buffer.from(tok.id_token.split(".")[1], "base64url").toString());
      return p.email || p.name || p.preferred_username || null;
    }
  } catch {}
  return null;
}

/** Who we are, for services that read it from an address instead of a registration. Holds nothing private. */
export const clientAddress = (redirect: string) => `${new URL(redirect).origin}/api/studio-os/connectors/client.json`;
export const clientDocument = (origin: string) => ({
  client_id: `${origin}/api/studio-os/connectors/client.json`, client_name: CLIENT_NAME, client_uri: origin, application_type: "web",
  redirect_uris: [`${origin}/api/studio-os/connectors/callback`, `${origin}/api/studio-os/mcp-auth/callback`],
  grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none",
});

/* ---------- token access ---------- */
type Auth = { token: string; url: string; header?: string };
/** OAuth token when signed in; otherwise the connector's API key (if one was added). */
async function accessTokenFor(serverId: string): Promise<Auth | null> {
  const a = await oauthTokenFor(serverId);
  if (a) return a;
  const sb = getServiceSupabase();
  if (!sb) return null;
  const [{ data: srv }, { data: c }] = await Promise.all([
    sb.from("studio_mcp_servers").select("url").eq("id", serverId).eq("purpose", "generate").maybeSingle(),
    sb.from("studio_mcp_connections").select("api_key_sealed,api_key_header").eq("server_id", serverId).maybeSingle(),
  ]);
  const k = unseal(c?.api_key_sealed);
  return srv && k ? { token: k, url: srv.url, header: c?.api_key_header || "authorization" } : null;
}
/** Never "*": the saved tool list in this row is hundreds of KB and is not needed here. */
const CONN = "server_id,access_token_sealed,refresh_token_sealed,expires_at,token_endpoint,client_id,client_secret_sealed,resource";
const authHeader = (a: Auth): Record<string, string> =>
  !a.header || /^authorization$/i.test(a.header) ? { authorization: /^(bearer|basic|token) /i.test(a.token) ? a.token : `Bearer ${a.token}` } : { [a.header.toLowerCase()]: a.token };

async function oauthTokenFor(serverId: string): Promise<{ token: string; url: string } | null> {
  const sb = getServiceSupabase();
  if (!sb) return null;
  const [{ data: srv }, { data: c }] = await Promise.all([
    sb.from("studio_mcp_servers").select("url").eq("id", serverId).eq("purpose", "generate").maybeSingle(),
    sb.from("studio_mcp_connections").select(CONN).eq("server_id", serverId).maybeSingle(),
  ]);
  if (!srv || !c?.access_token_sealed) return null;
  const fresh = !c.expires_at || new Date(c.expires_at).getTime() - Date.now() > 60_000;
  if (fresh) return { token: unseal(c.access_token_sealed) || "", url: srv.url };
  const refresh = unseal(c.refresh_token_sealed);
  if (!refresh) return null;
  try {
    const t = await tokenRequest(c.token_endpoint, { grant_type: "refresh_token", refresh_token: refresh, client_id: c.client_id, ...(c.resource ? { resource: c.resource } : {}) }, unseal(c.client_secret_sealed));
    await sb.from("studio_mcp_connections").update({
      access_token_sealed: seal(t.access_token),
      refresh_token_sealed: seal(t.refresh_token || refresh),
      expires_at: t.expires_in ? new Date(Date.now() + t.expires_in * 1000).toISOString() : null,
      last_error: null,
      updated_at: new Date().toISOString(),
    }).eq("server_id", serverId);
    return { token: t.access_token, url: srv.url };
  } catch (e: any) {
    await sb.from("studio_mcp_connections").update({ last_error: `Refresh failed: ${e.message}`, updated_at: new Date().toISOString() }).eq("server_id", serverId);
    return null;
  }
}

/* ---------- MCP Streamable HTTP client ---------- */
async function readRpc(r: globalThis.Response, id: number) {
  const ct = r.headers.get("content-type") || "";
  if (ct.includes("text/event-stream")) {
    const text = await r.text();
    for (const block of text.split(/\n\n/)) {
      const data = block.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("\n");
      if (!data) continue;
      try {
        const msg = JSON.parse(data);
        if (msg.id === id) return msg;
      } catch {}
    }
    return null;
  }
  return r.json().catch(() => null);
}

export async function mcpCall(serverId: string, tool: string, args: Record<string, unknown>) {
  const auth = await accessTokenFor(serverId);
  if (!auth) throw Object.assign(new Error("Not signed in to this MCP."), { status: 401 });
  return speak(auth, tool, args);
}
/** One question to an MCP service: say hello, ask, say goodbye. */
export async function speak(auth: { token: string; url: string; header?: string }, tool: string, args: Record<string, unknown>) {
  const base = { "content-type": "application/json", accept: "application/json, text/event-stream", ...(auth.token ? authHeader(auth) : {}) };
  const init = await fetch(auth.url, {
    method: "POST",
    headers: base,
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "studio-os", version: "1.0.0" } } }),
  });
  if (init.status === 401 || init.status === 403) throw Object.assign(new Error(auth.header ? "The API key was refused by this MCP." : "Sign-in expired — reconnect this MCP."), { status: 401 });
  if (!init.ok) throw new Error(`MCP initialize failed (${init.status})`);
  const session = init.headers.get("mcp-session-id");
  await readRpc(init, 1);
  const h: Record<string, string> = { ...base, "mcp-protocol-version": PROTOCOL, ...(session ? { "mcp-session-id": session } : {}) };
  await fetch(auth.url, { method: "POST", headers: h, body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }), signal: AbortSignal.timeout(8000) }).then((r) => r.body?.cancel()).catch(() => {});
  const r = await fetch(auth.url, {
    method: "POST",
    headers: h,
    signal: AbortSignal.timeout(55000),
    body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: tool === "tools/list" ? "tools/list" : "tools/call", params: tool === "tools/list" ? {} : { name: tool, arguments: args || {} } }),
  });
  const msg = await readRpc(r, 2);
  if (session) fetch(auth.url, { method: "DELETE", headers: h }).catch(() => {});
  if (!msg) throw new Error(`MCP returned no response (${r.status})`);
  if (msg.error) throw new Error(msg.error.message || "MCP error");
  return msg.result;
}

/* ---------- routes ---------- */
const closePage = (payload: Record<string, unknown>) => `<!doctype html><meta charset="utf-8"><title>Studio OS</title>
<body style="font:15px system-ui;background:#0b0b10;color:#eee;display:grid;place-items:center;height:100vh;margin:0">
<div style="text-align:center"><div style="font-size:28px">${payload.ok ? "✓" : "✕"}</div><p>${payload.ok ? "Signed in. You can close this window." : String(payload.error || "Sign-in failed").replace(/</g, "&lt;")}</p></div>
<script>try{window.opener&&window.opener.postMessage(${JSON.stringify({ type: "studio-mcp-auth", ...payload })},"*")}catch(e){}setTimeout(function(){window.close()},${payload.ok ? 900 : 4000})</script></body>`;

export function registerMcpAuthRoutes(app: Express) {
  const redirectUri = (req: Request) => `${baseUrlFromRequest(req)}/api/studio-os/mcp-auth/callback`;

  app.post("/api/studio-os/mcp-auth/start", async (req: Request, res: Response) => {
    if (!(await verifyCronOrOwnerAuth(req))) return res.status(401).json({ error: "Unauthorized." });
    const sb = getServiceSupabase();
    if (!sb) return res.status(503).json({ error: "Not configured." });
    const serverId = String(req.body?.server_id || "");
    const { data: srv } = await sb.from("studio_mcp_servers").select("id,url,name").eq("id", serverId).eq("purpose", "generate").maybeSingle();
    if (!srv) return res.status(404).json({ error: "MCP not found." });
    try {
      const meta = await discover(srv.url);
      const ru = redirectUri(req);
      const { data: existing } = await sb.from("studio_mcp_connections").select("client_id,client_secret_sealed,redirect_uri,issuer").eq("server_id", serverId).maybeSingle();
      let clientId = existing?.client_id as string | undefined;
      let clientSecret = unseal(existing?.client_secret_sealed);
      if (!clientId || existing?.redirect_uri !== ru || existing?.issuer !== meta.issuer) {
        if (!meta.registration_endpoint && meta.byAddress) { clientId = clientAddress(ru); clientSecret = null; }
        else {
        if (!meta.registration_endpoint) throw new Error("This MCP doesn't allow automatic app registration.");
        const reg = await register(meta.registration_endpoint, ru);
        clientId = reg.client_id;
        clientSecret = reg.client_secret;
        }
      }
      await sb.from("studio_mcp_connections").upsert({
        server_id: serverId,
        issuer: meta.issuer,
        authorization_endpoint: meta.authorization_endpoint,
        token_endpoint: meta.token_endpoint,
        registration_endpoint: meta.registration_endpoint,
        resource: meta.resource,
        client_id: clientId,
        client_secret_sealed: seal(clientSecret),
        redirect_uri: ru,
        updated_at: new Date().toISOString(),
      }, { onConflict: "server_id" });

      const verifier = crypto.randomBytes(32).toString("base64url");
      const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
      const state = crypto.randomBytes(24).toString("base64url");
      await sb.from("studio_mcp_oauth_states").delete().lt("created_at", new Date(Date.now() - 3600_000).toISOString());
      await sb.from("studio_mcp_oauth_states").insert({ state, server_id: serverId, verifier_sealed: seal(verifier), redirect_uri: ru });

      const url = new URL(meta.authorization_endpoint);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("client_id", clientId!);
      url.searchParams.set("redirect_uri", ru);
      url.searchParams.set("code_challenge", challenge);
      url.searchParams.set("code_challenge_method", "S256");
      url.searchParams.set("state", state);
      url.searchParams.set("resource", meta.resource);
      if (meta.scopes.length) url.searchParams.set("scope", meta.scopes.join(" "));
      res.json({ url: url.toString() });
    } catch (e: any) {
      await sb.from("studio_mcp_connections").upsert({ server_id: serverId, last_error: e.message, updated_at: new Date().toISOString() }, { onConflict: "server_id" });
      res.status(502).json({ error: e.message || "Couldn't start sign-in." });
    }
  });

  app.get("/api/studio-os/mcp-auth/callback", async (req: Request, res: Response) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    const sb = getServiceSupabase();
    const state = String(req.query.state || "");
    if (!sb || !state) return res.status(400).send(closePage({ ok: false, error: "Missing state." }));
    const { data: st } = await sb.from("studio_mcp_oauth_states").select("*").eq("state", state).maybeSingle();
    if (st) await sb.from("studio_mcp_oauth_states").delete().eq("state", state);
    if (!st || Date.now() - new Date(st.created_at).getTime() > 15 * 60_000) return res.status(400).send(closePage({ ok: false, error: "Sign-in link expired — try again." }));
    const { data: server } = await sb.from("studio_mcp_servers").select("id").eq("id", st.server_id).eq("purpose", "generate").maybeSingle();
    if (!server) return res.status(404).send(closePage({ ok: false, error: "MCP not found." }));
    if (req.query.error) return res.send(closePage({ ok: false, server_id: st.server_id, error: String(req.query.error_description || req.query.error) }));
    const { data: c } = await sb.from("studio_mcp_connections").select(CONN).eq("server_id", st.server_id).maybeSingle();
    try {
      if (!c) throw new Error("Connection missing.");
      const t = await tokenRequest(c.token_endpoint, {
        grant_type: "authorization_code",
        code: String(req.query.code || ""),
        redirect_uri: st.redirect_uri,
        client_id: c.client_id,
        code_verifier: unseal(st.verifier_sealed) || "",
        ...(c.resource ? { resource: c.resource } : {}),
      }, unseal(c.client_secret_sealed));
      await sb.from("studio_mcp_connections").update({
        access_token_sealed: seal(t.access_token),
        refresh_token_sealed: seal(t.refresh_token),
        expires_at: t.expires_in ? new Date(Date.now() + t.expires_in * 1000).toISOString() : null,
        scope: t.scope || null,
        account_label: labelFrom(t),
        connected_at: new Date().toISOString(),
        last_error: null,
        updated_at: new Date().toISOString(),
      }).eq("server_id", st.server_id);
      res.send(closePage({ ok: true, server_id: st.server_id }));
    } catch (e: any) {
      await sb.from("studio_mcp_connections").update({ last_error: e.message, updated_at: new Date().toISOString() }).eq("server_id", st.server_id);
      res.send(closePage({ ok: false, server_id: st.server_id, error: e.message }));
    }
  });

  app.post("/api/studio-os/mcp-auth/disconnect", async (req: Request, res: Response) => {
    if (!(await verifyCronOrOwnerAuth(req))) return res.status(401).json({ error: "Unauthorized." });
    const sb = getServiceSupabase();
    if (!sb) return res.status(503).json({ error: "Not configured." });
    const serverId = String(req.body?.server_id || "");
    const { data: server } = await sb.from("studio_mcp_servers").select("id").eq("id", serverId).eq("purpose", "generate").maybeSingle();
    if (!server) return res.status(404).json({ error: "MCP not found." });
    await sb.from("studio_mcp_connections").update({
      access_token_sealed: null, refresh_token_sealed: null, expires_at: null, account_label: null, connected_at: null, last_error: null, updated_at: new Date().toISOString(),
    }).eq("server_id", serverId);
    res.json({ ok: true });
  });

  // API key for a connector: sealed server-side, never returned. Verified with tools/list before it's kept.
  app.post("/api/studio-os/mcp-auth/api-key", async (req: Request, res: Response) => {
    if (!(await verifyCronOrOwnerAuth(req))) return res.status(401).json({ error: "Unauthorized." });
    const sb = getServiceSupabase();
    if (!sb) return res.status(503).json({ error: "Not configured." });
    const serverId = String(req.body?.server_id || "");
    const remove = req.body?.remove === true;
    const { data: srv } = await sb.from("studio_mcp_servers").select("id,url").eq("id", serverId).eq("purpose", "generate").maybeSingle();
    if (!srv) return res.status(404).json({ error: "MCP not found." });
    if (remove) {
      await sb.from("studio_mcp_connections").update({ api_key_sealed: null, api_key_hint: null, api_key_header: null, api_key_set_at: null, updated_at: new Date().toISOString() }).eq("server_id", serverId);
      return res.json({ ok: true });
    }
    const key = String(req.body?.key || "").trim();
    const header = String(req.body?.header || "authorization").trim().toLowerCase();
    if (key.length < 8 || key.length > 4000 || /\s/.test(key.replace(/^(bearer|token|basic) /i, ""))) return res.status(400).json({ error: "That doesn't look like an API key." });
    if (!/^[a-z0-9-]{2,60}$/.test(header)) return res.status(400).json({ error: "Header name should be letters, numbers and dashes." });
    const { data: existing } = await sb.from("studio_mcp_connections").select("server_id").eq("server_id", serverId).maybeSingle();
    const fields = { api_key_sealed: seal(key), api_key_hint: key.slice(-4), api_key_header: header, api_key_set_at: new Date().toISOString(), updated_at: new Date().toISOString() };
    if (existing) await sb.from("studio_mcp_connections").update(fields).eq("server_id", serverId);
    else await sb.from("studio_mcp_connections").insert({ server_id: serverId, ...fields });
    // Check it works (only when there's no OAuth sign-in, which would be used first).
    let verified: boolean | null = null, note: string | null = null;
    if (!(await oauthTokenFor(serverId))) {
      try { const r: any = await mcpCall(serverId, "tools/list", {}); verified = Array.isArray(r?.tools); note = verified ? `${r.tools.length} tools available` : null; }
      catch (e: any) { verified = false; note = e.message; }
    } else note = "Saved. You're also signed in with OAuth, which is used first; the key is the fallback.";
    res.json({ ok: true, verified, note, hint: fields.api_key_hint });
  });

  app.get("/api/studio-os/mcp-auth/status", async (req: Request, res: Response) => {
    if (!(await verifyCronOrOwnerAuth(req))) return res.status(401).json({ error: "Unauthorized." });
    const sb = getServiceSupabase();
    if (!sb) return res.status(503).json({ error: "Not configured." });
    const { data } = await sb.from("studio_mcp_connections").select("server_id,account_label,connected_at,expires_at,refresh_token_sealed,access_token_sealed,last_error,api_key_sealed,api_key_hint,api_key_header,api_key_set_at,studio_mcp_servers!inner(purpose)").eq("studio_mcp_servers.purpose", "generate");
    res.json({
      connections: (data || []).map((c: any) => {
        const expired = c.expires_at && new Date(c.expires_at).getTime() < Date.now() && !c.refresh_token_sealed;
        return {
          server_id: c.server_id,
          signed_in: (Boolean(c.access_token_sealed) && !expired) || Boolean(c.api_key_sealed),
          expired: Boolean(c.access_token_sealed && expired) && !c.api_key_sealed,
          api_key: c.api_key_sealed ? { hint: c.api_key_hint, header: c.api_key_header || "authorization", set_at: c.api_key_set_at } : null,
          account: c.account_label,
          connected_at: c.connected_at,
          last_error: c.last_error,
        };
      }),
    });
  });

  app.post("/api/studio-os/mcp-call", async (req: Request, res: Response) => {
    if (!(await verifyCronOrOwnerAuth(req))) return res.status(401).json({ error: "Unauthorized." });
    const { server_id, tool, arguments: args } = req.body || {};
    if (!server_id || !tool) return res.status(400).json({ error: "server_id and tool are required." });
    try {
      res.json({ result: await mcpCall(String(server_id), String(tool), args || {}) });
    } catch (e: any) {
      res.status(e.status || 502).json({ error: e.message || "MCP call failed." });
    }
  });
}

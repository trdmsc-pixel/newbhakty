import assert from "node:assert/strict";
import test from "node:test";
import { mcpAccessRedirect, normalizeMcpScopes, ACCESS_SCOPES } from "../mcpAccess.js";
import { scopedMcpTools } from "../claudeMcp.js";

test("trusted remote callbacks and local Gemini loopback work; lookalikes, injection and arbitrary web hosts do not", () => {
  assert.deepEqual(mcpAccessRedirect("https://chatgpt.com/connector_platform_oauth_redirect", "Some app", ""), { provider: "chatgpt", host: "chatgpt.com" });
  assert.deepEqual(mcpAccessRedirect("https://claude.ai/api/mcp/auth_callback", "Some app", ""), { provider: "claude", host: "claude.ai" });
  assert.deepEqual(mcpAccessRedirect("http://localhost:43219/oauth/callback", "Gemini CLI", ""), { provider: "gemini", host: "localhost:43219" });
  for (const relay of ["r", "a"]) assert.equal(mcpAccessRedirect("https://oauth-redirect.googleusercontent.com/" + relay + "/app_123-abc", "Custom app", "")?.provider, "gemini");
  assert.equal(mcpAccessRedirect("https://app.example.org/oauth/complete", "Other", "https://app.example.org/oauth/complete")?.provider, "other");
  for (const bad of [
    "https://chatgpt.com/connector_platform_oauth_redirect?target=evil",
    "https://chatgpt.com.evil.example/connector_platform_oauth_redirect",
    "https://chatgpt.com/connector_platform_oauth_redirect#fragment",
    "https://chatgpt.com@evil.example/connector_platform_oauth_redirect",
    "http://127.0.0.1.evil.example:9555/oauth/callback",
    "http://localhost.evil.example:9555/oauth/callback",
    "http://localhost:43219/oauth/callback?redirect_uri=https://evil.example",
    "http://localhost:43219/../oauth/callback",
    "https://app.example.org/oauth/complete",
    "https://oauth-redirect.googleusercontent.com.evil.example/r/test",
    "https://oauth-redirect-sandbox.googleusercontent.com/r/test",
    "https://oauth-redirect.googleusercontent.com:8080/a/test",
    "https://oauth-redirect.googleusercontent.com/r/a%2Fb",
    "https://oauth-redirect.googleusercontent.com/r/next?destination=evil",
  ]) assert.equal(mcpAccessRedirect(bad, "Gemini CLI", ""), null, bad);
});

test("scope normalization rejects unknown, nonlist, and object scopes", () => {
  assert.equal(normalizeMcpScopes("workspace.read"), null);
  assert.equal(normalizeMcpScopes(["workspace.read", "workspace.admin"]), null);
  assert.equal(normalizeMcpScopes([{}]), null);
  assert.deepEqual(normalizeMcpScopes(["workspace.read", "workspace.read", "finance.write"]), ["finance.write", "workspace.read"]);
});

test("tools are segregated; mutable tools never appear in read profiles", () => {
  const names = (scopes: readonly string[]) => scopedMcpTools(scopes).map((t) => t.name);
  assert.deepEqual(names([]), []);
  assert.ok(names(["workspace.read"]).includes("get_studio_overview"));
  assert.equal(names(["workspace.read"]).includes("update_project"), false);
  assert.equal(names(["workspace.read"]).includes("studio_list_invoices"), false);
  assert.ok(names(["finance.read"]).includes("studio_list_expenses"));
  assert.equal(names(["finance.read"]).includes("studio_update_expense"), false);
  assert.ok(names(["finance.write"]).includes("studio_update_draft_invoice_notes"));
  assert.equal(names(["workspace.write"]).includes("studio_add_expense"), false);
  assert.equal(names(ACCESS_SCOPES).includes("send_note_to_client"), false);
  assert.equal(names(ACCESS_SCOPES).includes("money_unallocate"), false);
  assert.ok(scopedMcpTools(["finance.read"]).every((t) => t.annotations.readOnlyHint === true && t.securitySchemes[0].scopes[0] === "finance.read"));
});

test("HTTP integration returns Gemini DCR, preserves exact callback binding, and rejects reused redirect substitutions", async () => {
  const { default: express } = await import("express");
  const { createHash } = await import("node:crypto");
  const { registerMcpAccessRoutes } = await import("../mcpAccess.js");
  const stub = express();
  stub.use(express.json());
  let client: any;
  let authRequest: any;
  const scopes = ["workspace.read"];
  const sha = (v: string) => createHash("sha256").update(v).digest("hex");
  stub.post("/rest/v1/studio_mcp_access_clients", (req, res) => {
    client = req.body;
    res.status(201).end();
  });
  stub.get("/rest/v1/studio_mcp_access_clients", (_req, res) => res.json([client]));
  stub.post("/rest/v1/studio_mcp_access_requests", (req, res) => {
    authRequest = req.body;
    res.status(201).end();
  });
  stub.post("/rest/v1/rpc/studio_mcp_access_exchange", (req, res) => {
    res.json(req.body.p_challenge === authRequest.challenge && req.body.p_code === sha("K".repeat(43)) ? scopes : null);
  });
  const sb = stub.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => { sb.once("listening", resolve); sb.once("error", reject); });
  const app = express();
  app.use(express.json());
  registerMcpAccessRoutes(app);
  const ap = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => { ap.once("listening", resolve); ap.once("error", reject); });
  const origin = "http://127.0.0.1:" + (ap.address() as any).port;
  const env = {
    SUPABASE_URL: "http://127.0.0.1:" + (sb.address() as any).port,
    SUPABASE_SERVICE_ROLE_KEY: "synthetic-key-for-local-test",
    STUDIO_MCP_ORIGIN: origin,
  };
  const original = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  try {
    const doFetch = (url: string, options?: RequestInit) => fetch(origin + url, { redirect: "manual", signal: AbortSignal.timeout(3000), ...options });
    const primary = "https://oauth-redirect.googleusercontent.com/r/app-1";
    const alternate = "https://oauth-redirect.googleusercontent.com/a/app-1";
    const registered = await doFetch("/api/mcp-oauth/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "Gemini", redirect_uris: [primary, alternate], token_endpoint_auth_method: "none" }) });
    assert.equal(registered.status, 201);
    const dcr = await registered.json();
    assert.deepEqual(dcr.redirect_uris, [primary, alternate]);
    assert.equal(client.secret_hash, null);
    const verifier = "V".repeat(43);
    const params = new URLSearchParams({
      client_id: dcr.client_id, redirect_uri: alternate, response_type: "code", state: "state-value",
      code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      resource: origin + "/api/mcp",
    });
    const started = await doFetch("/api/mcp-oauth/authorize?" + params);
    assert.equal(started.status, 303);
    assert.match(started.headers.get("location")!, /\/studio-os\/settings\?mcp_consent=/);
    assert.equal(authRequest.redirect_uri, alternate);
    const den = new URLSearchParams(params);
    den.set("code_challenge_method", "plain");
    const rejected = await doFetch("/api/mcp-oauth/authorize?" + den);
    const response = new URL(rejected.headers.get("location")!);
    assert.equal(response.searchParams.get("iss"), origin);
    assert.equal(response.searchParams.get("error"), "invalid_request");
    assert.equal(response.searchParams.get("state"), "state-value");
    const tokenRequest = (uri: string) => doFetch("/api/mcp-oauth/token", {
      method: "POST",
      body: new URLSearchParams({ client_id: dcr.client_id, grant_type: "authorization_code", redirect_uri: uri, code: "K".repeat(43), code_verifier: verifier }),
    });
    const mismatch = await tokenRequest(primary);
    assert.equal(mismatch.status, 400);
    assert.equal((await mismatch.json()).error, "invalid_grant");
    const token = await tokenRequest(alternate);
    assert.equal(token.status, 200);
    const issued = await token.json();
    assert.equal(issued.scope, "workspace.read");
    assert.equal(issued.token_type, "Bearer");
    assert.equal(issued.access_token.length, 43);
  } finally {
    ap.closeAllConnections();
    sb.closeAllConnections();
    ap.close();
    sb.close();
    for (const [name, v] of Object.entries(original)) if (v === undefined) delete process.env[name]; else process.env[name] = v;
  }
});

test("owner-pasted redirect URIs: https only, no credentials, fragments or local hosts", async () => {
  const { ownerRedirect } = await import("../mcpAccess");
  assert.equal(ownerRedirect("https://gemini.google.com/mcp/oauth/callback", "gemini")?.provider, "gemini");
  assert.equal(ownerRedirect("https://oauth-redirect.googleusercontent.com/r/abc?x=1", "gemini")?.host, "oauth-redirect.googleusercontent.com");
  assert.equal(ownerRedirect("https://example.com/cb", "evil")?.provider, "other");
  for (const bad of ["http://gemini.google.com/cb", "https://user:pw@gemini.google.com/cb", "https://gemini.google.com/cb#x", "https://localhost/cb", "https://127.0.0.1/cb", "javascript:alert(1)", "https://" + "a".repeat(600) + ".com"]) {
    assert.equal(ownerRedirect(bad, "gemini"), null, bad);
  }
});

test("resource matching tolerates trailing slash and apex host only", async () => {
  const { resourceOK } = await import("../mcpAccess");
  const r = "https://www.thechantingstudio.in/api/mcp";
  for (const ok of [r, r + "/", "https://thechantingstudio.in/api/mcp", "https://www.thechantingstudio.in"]) assert.ok(resourceOK(ok, r), ok);
  for (const bad of ["https://evil.example/api/mcp", "https://www.thechantingstudio.in/api/other", "http://www.thechantingstudio.in/api/mcp"]) assert.ok(!resourceOK(bad, r), bad);
});

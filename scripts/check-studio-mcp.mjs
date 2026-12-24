// Safe smoke test; it never signs in, registers a client, or accesses studio data.
import assert from 'node:assert/strict';

const origin = new URL(process.argv[2] || 'http://localhost:3000').origin;
const request = (path, options = {}) => fetch(`${origin}${path}`, {
  ...options,
  redirect: 'manual',
  signal: AbortSignal.timeout(15000),
});
const endpoint = '/api/mcp';
const discovery = '/.well-known/oauth-protected-resource/api/mcp';
const meta = await request(discovery);
assert.equal(meta.status, 200, 'MCP discovery must reach the JSON endpoint, not the SPA');
assert.match(meta.headers.get('content-type') || '', /^application\/json\b/i);
const resource = await meta.json();
const issuer = resource.authorization_servers?.[0];
assert.ok(issuer && resource.resource === `${issuer}${endpoint}`);
const rootMeta = await request('/.well-known/oauth-protected-resource');
assert.equal(rootMeta.status, 200);
assert.deepEqual(await rootMeta.json(), resource);
const server = await request('/.well-known/oauth-authorization-server');
assert.equal(server.status, 200);
const metadata = await server.json();
assert.equal(metadata.issuer, issuer);
assert.ok(metadata.code_challenge_methods_supported?.includes('S256'));
assert.equal(metadata.authorization_response_iss_parameter_supported, true);
for (const scope of ['finance.read', 'finance.write', 'invoices.read', 'invoices.write', 'invoices.issue', 'invoices.send', 'invoices.config.read', 'invoices.config.write']) {
  assert.ok(metadata.scopes_supported?.includes(scope), `Missing ${scope} from OAuth discovery`);
}
for (const name of ['authorization_endpoint', 'token_endpoint', 'registration_endpoint']) {
  assert.equal(new URL(metadata[name]).origin, new URL(issuer).origin);
}
const card = await request('/.well-known/mcp/server-card.json');
assert.equal(card.status, 200, 'The MCP Server Card must be published');
assert.match(card.headers.get('content-type') || '', /^application\/json\b/i);
assert.equal(card.headers.get('access-control-allow-origin'), '*');
const cardBody = await card.json();
assert.ok(cardBody.serverInfo?.name && cardBody.serverInfo?.version && cardBody.capabilities?.tools);
assert.equal(cardBody.transport?.endpoint, resource.resource);
const sendRpc = (method, token, pathname = endpoint) => request(pathname, {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method }),
});
const unauth = await sendRpc('initialize');
assert.equal(unauth.status, 401);
assert.match(unauth.headers.get('www-authenticate') || '', /Bearer\b.*resource_metadata=/i);
const invalid = await sendRpc('tools/list', 'invalid-studio-os-smoke-test-token');
assert.equal(invalid.status, 401);
const badRegistration = await request('/api/mcp-oauth/register', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ client_name: 'Test', redirect_uris: ['https://example.invalid/callback'] }),
});
assert.equal(badRegistration.status, 400);
assert.equal((await badRegistration.json()).error, 'invalid_redirect_uri');
assert.equal((await request('/api/studio-os/mcp-access')).status, 401);
assert.equal((await request('/api/studio-os/mcp-invoice-approval/40a35173-2756-4fc0-9c97-51f1c948fb57')).status, 401);
const legacy = await request('/api/mcp/sos_invalid_smoke_test_token');
assert.equal(legacy.status, 405, 'The legacy Claude route should still be mounted');
console.log('Studio MCP discovery, anonymous protections, settings auth and legacy route passed');

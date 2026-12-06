import assert from "node:assert/strict";
import { test } from "node:test";
import { getMcpConsentId, verifyMcpConsentCallback } from "../src/studio-os/mcpConsent";

test("consent accepts only one correctly shaped request ID", () => {
  const id = "Abcd_0123-".repeat(4) + "xyz";
  assert.equal(getMcpConsentId(`?mcp_consent=${id}`), id);
  assert.equal(getMcpConsentId("?mcp_consent=short"), null);
  assert.equal(getMcpConsentId(`?mcp_consent=${id}&mcp_consent=${id}`), null);
});

test("callback permits HTTPS expected destination and exact loopback port", () => {
  const remote = "https://client.example/callback?code=1";
  assert.equal(verifyMcpConsentCallback(remote, "client.example"), remote);
  const desktop = "http://127.0.0.1:3212/callback?code=1";
  assert.equal(verifyMcpConsentCallback(desktop, "127.0.0.1:3212"), desktop);
  assert.throws(() => verifyMcpConsentCallback(desktop, "127.0.0.1"));
});

test("callback rejects untrusted redirects and credentials", () => {
  assert.throws(() => verifyMcpConsentCallback("https://untrusted.example/callback", "client.example"));
  assert.throws(() => verifyMcpConsentCallback("http://client.example/callback", "client.example"));
  assert.throws(() => verifyMcpConsentCallback("https://secret@client.example/callback", "client.example"));
  assert.throws(() => verifyMcpConsentCallback("javascript:alert(1)", "client.example"));
});

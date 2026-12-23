import test from "node:test";
import assert from "node:assert/strict";
import { aiKeyOf, lostReferences, MCP_FIX_TOOLS, textHash } from "../aiFix/tools.js";
import { CLAUDE_FIRE_URL, claudeError, wakeClaude } from "../aiFix/wakeClaude.js";
import { callbackUrl, privateIp } from "../aiFix/wakeEvents.js";
import { scopedMcpTools } from "../claudeMcp.js";
import { aiAllowed } from "../../../src/studio-os/aiControl.js";

const URL_OK = "https://api.anthropic.com/v1/claude_code/routines/trig_madeup123/fire", KEY = "sk-ant-" + "x".repeat(30);

test("a missing @reference is caught unless it was explained", () => {
  assert.deepEqual(lostReferences("@image1 walks past @image2", "@image1 walks", ""), ["@image2"]);
  assert.deepEqual(lostReferences("@image1 walks past @image2", "@image1 walks", "Removed @image2: not in this scene"), []);
});
test("text fingerprint treats empty and missing negative alike", () => {
  assert.equal(textHash("a", null), textHash("a", ""));
  assert.notEqual(textHash("a", "b"), textHash("ab", ""));
});
test("only Claude's own fire address is accepted", async () => {
  assert.ok(CLAUDE_FIRE_URL.test(URL_OK));
  for (const bad of ["https://api.anthropic.com.evil.test/v1/claude_code/routines/trig_madeup123/fire", URL_OK + "?x=1", URL_OK.replace("https", "http")]) assert.ok(!CLAUDE_FIRE_URL.test(bad));
  let called = 0;
  await wakeClaude("https://example.test/fire", KEY, "x", (async () => { called++; return new Response("{}"); }) as any);
  assert.equal(called, 0);
});
test("one press is one call, and a refusal is told plainly", async () => {
  let n = 0;
  const out = await wakeClaude(URL_OK, KEY, "hi", (async () => { n++; return new Response("", { status: 401 }); }) as any);
  assert.equal(n, 1);
  assert.equal(out.ok, false);
  assert.ok(!JSON.stringify(out).includes(KEY));
  assert.match(claudeError(429), /limit/);
});
test("event callbacks may not point inside a private network", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.0.1", "169.254.169.254", "::1"]) assert.ok(privateIp(ip), ip);
  assert.ok(!privateIp("8.8.8.8"));
  assert.throws(() => { if (!callbackUrl("http://example.com/x")) throw new Error("refused"); });
});
test("the four tools are listed by permission, and can be switched off per AI", () => {
  const read = scopedMcpTools(["workspace.read"]).map((t: any) => t.name);
  assert.ok(read.includes("get_fix_request") && !read.includes("propose_prompt_fix"));
  const all = scopedMcpTools(["workspace.read", "workspace.write"]) as any[];
  for (const t of MCP_FIX_TOOLS) assert.equal(all.find((x) => x.name === t.name).annotations.destructiveHint, false);
  assert.equal(aiAllowed({ "ws.callai": { chatgpt: false } } as any, "ChatGPT", "propose_prompt_fix").ok, false);
});
test("ai keys", () => { assert.equal(aiKeyOf("claude", "x"), "claude"); assert.equal(aiKeyOf("other", "x"), "other:x"); });

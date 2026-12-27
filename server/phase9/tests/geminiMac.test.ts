import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { endedWhy, setupFits, setupMark } from "../aiFix/geminiMac.js";
import { holding } from "../aiFix/geminiLink.js";
import { MAC_SCRIPT, MERGE } from "../aiFix/geminiScript.js";
import { mcpAccessRedirect } from "../mcpAccess.js";
import { scopedMcpTools } from "../claudeMcp.js";
import { rules } from "../../editSuite/nova.js";

const code = "a".repeat(43), key = "b".repeat(43);
test("a set-up code fits once made, not when changed or old", () => {
  const mark = setupMark(code, 1000) + ":owner";
  assert.ok(setupFits(mark, code, 2000)); assert.ok(!setupFits(mark, key, 2000)); assert.ok(!setupFits(mark, code, 1000 + 16 * 60_000)); assert.ok(!setupFits(null, code)); assert.ok(!setupFits("test:x", code));
  assert.ok(!mark.includes(code));
});
test("the Mac counts as there only while its caller asks", () => {
  const now = Date.now();
  assert.ok(holding({ last_check_at: new Date(now - 30_000).toISOString() }, now)); assert.ok(!holding({ last_check_at: new Date(now - 120_000).toISOString() }, now)); assert.ok(!holding(null));
  for (const c of ["signin", "missing", "0", "1"]) assert.match(endedWhy(c), /Gemini|Antigravity/);
});
test("the script is whole, and runs only what it should", () => {
  const s = MAC_SCRIPT("https://studio.test", key);
  execFileSync("bash", ["-n"], { input: s });
  for (const m of s.matchAll(/<<'STUDIO_OS_END'\n(#!\/bin\/bash[\s\S]*?)STUDIO_OS_END/g)) execFileSync("bash", ["-n"], { input: m[1] });
  assert.ok(!s.includes("dangerously")); assert.ok(!/mcp\(studio-os\/\*\)|mcp\(\*\)|command\(\*\)|generate_prompt|studio_prepare/.test(s));
});
test("settings that are there already stay, and a second run adds nothing", () => {
  const merge = new Function(MERGE + "; return merge")() as (t: string, a: unknown) => string;
  const one = JSON.parse(merge('{"mcpServers":{"other":{"serverUrl":"x"}},"theme":"dark"}', { server: { serverUrl: "y" } }));
  assert.deepEqual(one, { mcpServers: { other: { serverUrl: "x" }, "studio-os": { serverUrl: "y" } }, theme: "dark" });
  const allow = ["mcp(studio-os/get_fix_request)", "command(ffmpeg)"], first = merge('{"permissions":{"deny":["command(rm)"],"allow":["command(git)","mcp(studio-os/old)"]}}', { allow });
  assert.deepEqual(JSON.parse(first).permissions, { deny: ["command(rm)"], allow: ["command(git)", ...allow] }); assert.equal(merge(first, { allow }), first);
  assert.throws(() => merge("// not json", { allow }));
});
test("Antigravity signs in as Gemini and Gemini gets the edit tools", () => {
  assert.equal(mcpAccessRedirect("https://antigravity.google/oauth-callback", "x", "")?.provider, "gemini"); assert.equal(mcpAccessRedirect("https://antigravity.google.evil.com/oauth-callback", "x", ""), null);
  const has = (ai: string) => scopedMcpTools(["workspace.read", "workspace.write"], ai).some((t) => t.name === "get_edit_order");
  assert.deepEqual([has("gemini"), has("chatgpt"), has("claude")], [true, true, false]);
  assert.match(rules("mac", "1", "gemini").join(" "), /Antigravity.*Gemini Edits/); assert.match(rules("mac", "1").join(" "), /ChatGPT app.*Nova Edits/);
});

import assert from "node:assert/strict";
import test from "node:test";
import { aiClientOf, describeCall, withActivity } from "../aiActivity.js";

test("client labels map to stored sources", () => {
  assert.equal(aiClientOf("ChatGPT"), "chatgpt");
  assert.equal(aiClientOf("Claude"), "claude");
  assert.equal(aiClientOf("Gemini"), "gemini");
  assert.equal(aiClientOf("MCP client"), "mcp");
});

test("calls are described by tool and target, never by their content", () => {
  const d = describeCall("revise_prompt", { prompt_code: "jos-p12", prompt: "secret text" });
  assert.deepEqual(d, { target_type: "prompt", target_key: "JOS-P12", summary: "Revising prompt JOS-P12", kind: "write" });
  assert.equal(describeCall("list_prompts", { project_code: "JOS" }).kind, "read");
  assert.equal(describeCall("update_workspace_settings", { defaults_for: "image" }).target_type, "settings");
  assert.ok(!JSON.stringify(d).includes("secret"));
});

test("withActivity records start and finish, and never breaks the call", async () => {
  const writes: any[] = [];
  const q: any = {
    insert: (v: any) => { writes.push(["insert", v]); return q; }, select: () => q, single: async () => ({ data: { id: "a1" } }),
    update: (v: any) => { writes.push(["update", v]); return q; }, eq: () => q, delete: () => q, lt: () => q,
    then: (r: any) => r({ data: null, error: null }),
  };
  const sb: any = { from: () => q };
  assert.equal(await withActivity(sb, "ChatGPT", "revise_prompt", { prompt_code: "X-P1" }, async () => 42), 42);
  assert.equal(writes[0][1].client, "chatgpt");
  assert.equal(writes.find((w) => w[0] === "update")[1].status, "done");
  await assert.rejects(withActivity(sb, "Claude", "update_prompt", {}, async () => { throw new Error("nope"); }), /nope/);
  assert.equal(writes.filter((w) => w[0] === "update").pop()[1].status, "failed");
});

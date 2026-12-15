import assert from "node:assert/strict";
import test from "node:test";
import { callMcpDeck, MCP_DECK_TOOLS } from "../mcpDeck.js";
import { scopedMcpTools } from "../claudeMcp.js";
import { normalizeDeckPrefs } from "../../../src/studio-os/workspacePrefs.js";

/** Tiny chainable Supabase stub: records updates, returns canned rows per table. */
function stub(tables: Record<string, any>) {
  const updates: any[] = [];
  const q = (table: string): any => {
    let op: any = null;
    const self: any = {
      select: () => self, is: () => self, eq: () => self, order: () => self, limit: () => self,
      update: (v: any) => { op = v; updates.push({ table, v }); return self; },
      maybeSingle: async () => ({ data: op ? null : tables[table], error: null }),
      then: (r: any) => r({ data: Array.isArray(tables[table]) ? tables[table] : null, error: null }),
    };
    return self;
  };
  return { sb: { from: q } as any, updates };
}

test("old flat prefs migrate into the selected kind", () => {
  const p = normalizeDeckPrefs({ kind: "image", engine: "e1", model: "m", aspect: "1:1", resolution: "2k" });
  assert.equal(p.image.engine, "e1");
  assert.equal(p.image.aspect, "1:1");
  assert.equal(p.video.engine, "");
});

test("update_workspace_settings edits only the chosen kind", async () => {
  const { sb, updates } = stub({ studio_settings: { id: "s1", workspace_prefs: {} }, studio_mcp_servers: [{ id: "srv", name: "Higgsfield", url: "https://x", enabled: true, position: 0 }] });
  const out: any = await callMcpDeck(sb, "update_workspace_settings", { defaults_for: "image", engine: "higgs", aspect: "1:1" });
  assert.equal(out.settings.image.engine, "srv");
  assert.equal(out.settings.image.aspect, "1:1");
  assert.equal(out.settings.video.aspect, "16:9");
  assert.equal(updates.length, 1);
});

test("deck tools are scoped to workspace read/write", () => {
  const read = scopedMcpTools(["workspace.read"]).map((t) => t.name);
  assert.ok(read.includes("get_workspace_settings"));
  assert.ok(!read.includes("update_workspace_settings"));
  const write = scopedMcpTools(["workspace.read", "workspace.write"]).map((t) => t.name);
  for (const t of MCP_DECK_TOOLS) assert.ok(write.includes(t.name), t.name);
});

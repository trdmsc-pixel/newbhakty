/** One label for every revision surface: ACTOR REVISION Vn, fallback CHANTING STUDIO. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { actorName, revisionLabel } from "../../../src/studio-os/prompts/revisionLabel.ts";

test("known AI clients", () => {
  assert.equal(revisionLabel("chatgpt", 9), "CHATGPT REVISION V9");   // CAFF-P3
  assert.equal(revisionLabel("gemini", 6), "GEMINI REVISION V6");     // COM4-P5
  assert.equal(revisionLabel("claude", 1), "CLAUDE REVISION V1");     // GAU3 pushed by Claude
});
test("other MCP clients keep their own name", () => {
  assert.equal(revisionLabel("muse", 3), "MUSE REVISION V3");
  assert.equal(actorName("nova"), "Nova");
});
test("manual edits and unknowns fall back to the studio", () => {
  for (const s of ["studio", "original", "", null, undefined, "mcp"]) assert.equal(revisionLabel(s as any, 3), "CHANTING STUDIO REVISION V3");
});

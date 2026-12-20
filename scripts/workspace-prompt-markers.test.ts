import test from "node:test";
import assert from "node:assert/strict";
import { nextGeneratedIndex } from "../src/studio-os/prompts/promptMarkers";
const hasGenerated = (s: string) => s === "generated";
test("prompt counter skips non-generated prompts and wraps in the active order", () => {
  const rows = ["draft", "generated", "ready", "approved", "generated"];
  assert.equal(nextGeneratedIndex(rows, 0, hasGenerated), 1);
  assert.equal(nextGeneratedIndex(rows, 1, hasGenerated), 4);
  assert.equal(nextGeneratedIndex(rows, 4, hasGenerated), 1);
});
test("prompt counter does not jump to itself or to another status", () => {
  assert.equal(nextGeneratedIndex(["generated", "draft"], 0, hasGenerated), -1);
  assert.equal(nextGeneratedIndex([], 0, hasGenerated), -1);
});

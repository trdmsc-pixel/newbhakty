import test from "node:test";
import assert from "node:assert/strict";
import { followable } from "../../../src/studio-os/prompts/genRuns.ts";

const now = Date.parse("2026-01-02T12:00:00Z"), ago = (min: number) => new Date(now - min * 60_000).toISOString();
test("a run still being sent shows before the engine gives it a job number", () => {
  assert.equal(followable({ job_ids: [], started_at: ago(6) }, now), true);
  assert.equal(followable({ started_at: ago(0) }, now), true);
});
test("a send that never got an answer goes after half an hour, a real job after a day", () => {
  assert.equal(followable({ job_ids: [], started_at: ago(31) }, now), false);
  assert.equal(followable({ job_ids: ["a"], started_at: ago(31) }, now), true);
  assert.equal(followable({ job_ids: ["a"], started_at: ago(1500) }, now), false);
  assert.equal(followable(null, now), false);
});

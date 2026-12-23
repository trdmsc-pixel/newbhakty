import test from "node:test";
import assert from "node:assert/strict";
import { genRuns, runFace, runThumb, shortCodes, type GenRun } from "../../../src/studio-os/prompts/genRuns.js";

const at = Date.parse("2026-12-23T10:00:00Z");
const run = (gen: any, o: Partial<GenRun> = {}): GenRun => ({ id: "a", code: "JOS-P4", title: "T", projectId: "p", kind: "video", typical: 100, gen: { started_at: new Date(at).toISOString(), ...gen }, ...o });

test("a real percentage is used as sent, otherwise an estimate is marked as one", () => {
  const real = runFace(run({ status: "processing", percent: 47, percent_live: true }), at + 5000);
  assert.deepEqual([real.pct, real.estimate], [47, false]);
  const guess = runFace(run({ status: "processing" }), at + 50_000);
  assert.ok(guess.pct > 40 && guess.pct < 90 && guess.estimate);
});
test("only a saved file is 100 percent", () => {
  assert.equal(runFace(run({ status: "processing", percent: 100, percent_live: true }), at).pct, 99);
  assert.equal(runFace(run({ status: "finalizing" }), at).pct, 98);
  assert.deepEqual(runFace(run({ status: "completed" }), at).state, "done");
  assert.deepEqual(runFace(run({ status: "failed" }), at).state, "failed");
});
test("runs keep their place, and clearing leaves the running ones", () => {
  genRuns.reset();
  genRuns.put(run({ status: "queued" })); genRuns.put(run({ status: "queued" }, { id: "b" }));
  genRuns.put(run({ status: "completed" }, { endedAt: at }));
  assert.deepEqual(genRuns.get().map((r) => r.id), ["a", "b"]);
  genRuns.clearEnded();
  assert.deepEqual(genRuns.get().map((r) => r.id), ["b"]);
  genRuns.reset();
});
test("codes shorten only when every run shares the project", () => {
  assert.deepEqual(shortCodes([{ code: "JOS-P4" }, { code: "JOS-K1" }]), ["P4", "K1"]);
  assert.deepEqual(shortCodes([{ code: "JOS-P4" }, { code: "KRS-P4" }]), ["JOS-P4", "KRS-P4"]);
  assert.deepEqual(shortCodes([{ code: "JOS-P4" }]), ["JOS-P4"]);
});
test("a video is only pictured by its poster", () => {
  assert.equal(runThumb([{ url: "x.mp4", kind: "video" }], "video"), null);
  assert.equal(runThumb([{ url: "a.png" }, { url: "b.png" }], "image"), "b.png");
});

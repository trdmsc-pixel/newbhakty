import test from "node:test";
import assert from "node:assert/strict";
import { binResult, restoreBinnedResult, undoBinnedResult, type BinPrompt } from "../src/studio-os/prompts/resultBin";
import { readDisplayCache, writeDisplayCache } from "../src/studio-os/components/scopedDisplayCache";

test("deleting the last result is reversible without losing its original approval or run", () => {
  const previous: BinPrompt = { status: "approved", generation: { status: "completed", previews: ["a"], params: { duration: "20s" } }, results: [{ url: "a", label: "Primary" }] };
  const moved = binResult(previous, 0, "a", "t1")!;
  assert.equal(moved.status, "ready");
  assert.equal(moved.generation, null);
  const restored = undoBinnedResult({ ...previous, ...moved }, { url: "a", binned_at: "t1" }, previous, true)!;
  assert.deepEqual(restored.results, previous.results);
  assert.deepEqual(restored.generation, previous.generation);
  assert.equal(restored.status, "approved");
  assert.deepEqual(restored.results_bin, []);
});

test("stable Undo does not restore a different item if the Bin was reordered or the original was emptied", () => {
  const row: BinPrompt = { status: "ready", results_bin: [{ url: "a", binned_at: "old", from_index: 0 }, { url: "b", binned_at: "new", from_index: 0 }] };
  const restored = restoreBinnedResult(row, { url: "b", binned_at: "new" })!;
  assert.equal(restored.results[0].url, "b");
  assert.equal(restored.results_bin[0].url, "a");
  assert.equal(restoreBinnedResult(row, { url: "b", binned_at: "another" }), null);
});

test("Undo after another writer's change brings back the file only and does not overwrite a newer run", () => {
  const previous: BinPrompt = { status: "approved", results: [{ url: "a" }], generation: { status: "completed", previews: ["a"] } };
  const current: BinPrompt = { status: "generating", results: [{ url: "b" }], generation: { status: "queued", previews: [] }, results_bin: [{ url: "a", binned_at: "t1", from_index: 0 }] };
  const change = undoBinnedResult(current, { url: "a", binned_at: "t1" }, previous, false)!;
  assert.deepEqual(change.results.map((r) => r.url), ["a", "b"]);
  assert.equal(change.status, undefined);
  assert.equal(change.generation, undefined);
  assert.equal(binResult({ ...current, results: [{ url: "b" }] }, 0, "b", "t2")?.status, "generating");
});

test("display SWR snapshots expire and never cross accounts", () => {
  const orig = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const m = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { setItem: (k: string, v: string) => m.set(k, v), getItem: (k: string) => m.get(k) } });
  try {
    writeDisplayCache("balance", "owner", { value: 0 }, 100);
    assert.deepEqual(readDisplayCache("balance", "owner", 60, 150), { value: 0 });
    assert.equal(readDisplayCache("balance", "other", 60, 150), undefined);
    assert.equal(readDisplayCache("balance", null, 60, 150), undefined);
    assert.equal(readDisplayCache("balance", "owner", 60, 160), undefined);
  } finally {
    if (orig) Object.defineProperty(globalThis, "localStorage", orig);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

/** Workspace Bin: deleting results, the prompt status that follows, restoring, and what emptying may delete. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { binResult, restoreResult, binItems, storageObject } from "../../../src/studio-os/prompts/resultBin.ts";

const A = { url: "https://x.supabase.co/storage/v1/object/public/images/a.png", at: "1" };
const B = { url: "https://cdn.example.com/b.mp4", at: "2", kind: "video", hub_asset_id: "as1" };
const done = { status: "completed", previews: [A.url, B.url], credits_used: 12 };

test("deleting one of several results keeps the prompt generated and drops it from the run's previews", () => {
  const c = binResult({ status: "generated", results: [A, B], generation: done }, 1, B.url, "T1")!;
  assert.deepEqual(c.results, [A]);
  assert.equal(c.results_bin.length, 1);
  assert.equal(c.results_bin[0].from_index, 1);
  assert.equal(c.results_bin[0].binned_at, "T1");
  assert.equal(c.results_bin[0].hub_asset_id, "as1", "its Hub link travels with it");
  assert.equal(c.status, undefined, "status unchanged");
  assert.deepEqual(c.generation!.previews, [A.url]);
});

test("deleting the only result resets the prompt to no generation", () => {
  const c = binResult({ status: "generated", results: [A], generation: done }, 0, A.url)!;
  assert.deepEqual(c.results, []);
  assert.equal(c.status, "ready");
  assert.equal(c.generation, null, "finished run's record cleared (no Generated chip, credits or engine)");
  const approved = binResult({ status: "approved", results: [A], generation: done }, 0, A.url)!;
  assert.equal(approved.status, "ready", "an approval without a result doesn't stand");
});

test("a run still in progress is kept when its last result is deleted", () => {
  const c = binResult({ status: "generating", results: [A], generation: { status: "processing", previews: [A.url] } }, 0, A.url)!;
  assert.equal(c.generation!.status, "processing");
  assert.deepEqual(c.generation!.previews, []);
});

test("a stale index never bins the wrong file", () => {
  const c = binResult({ status: "generated", results: [A, B] }, 0, B.url)!;
  assert.deepEqual(c.results, [A]);
  assert.equal(binResult({ status: "generated", results: [A] }, 0, "https://nope"), null);
});

test("restore puts it back in place and brings the status back", () => {
  const binned = binResult({ status: "generated", results: [A] }, 0, A.url)!;
  const r = restoreResult({ status: binned.status!, results: binned.results, results_bin: binned.results_bin }, 0)!;
  assert.deepEqual(r.results, [{ url: A.url, at: "1" }]);
  assert.deepEqual(r.results_bin, []);
  assert.equal(r.status, "generated");
  const two = binResult({ status: "generated", results: [A, B] }, 0, A.url)!;
  const back = restoreResult({ status: "generated", results: two.results, results_bin: two.results_bin }, 0)!;
  assert.deepEqual(back.results.map((x) => x.url), [A.url, B.url], "original order");
  assert.equal(back.status, undefined);
});

test("the bin lists newest first across prompts", () => {
  const rows = binItems([
    { id: "p1", status: "ready", results_bin: [{ url: "u1", binned_at: "2026-12-20T10:00:00Z", from_index: 0 }] },
    { id: "p2", status: "ready", results_bin: [{ url: "u2", binned_at: "2026-12-20T11:00:00Z", from_index: 0 }] },
  ]);
  assert.deepEqual(rows.map((r) => r.item.url), ["u2", "u1"]);
});

test("only our own storage files can be deleted when emptying", () => {
  assert.deepEqual(storageObject(A.url, "https://x.supabase.co"), { bucket: "images", path: "a.png" });
  assert.deepEqual(storageObject("https://x.supabase.co/storage/v1/object/public/videos/studio-results/p/a%20b.mp4?t=1", "https://x.supabase.co/"), { bucket: "videos", path: "studio-results/p/a b.mp4" });
  assert.equal(storageObject(B.url, "https://x.supabase.co"), null, "provider-hosted files are left alone");
});

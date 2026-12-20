import test from "node:test";
import assert from "node:assert/strict";
import { readWorkspaceInParallel, readWorkspacePromptCache, writeWorkspacePromptCache, workspaceCountRollups } from "../src/studio-os/prompts/workspaceCountCache";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

test("cold reads start together and selected counts may paint before the workspace finishes", async () => {
  const all = deferred<number[]>();
  const selected = deferred<number[]>();
  const started: string[] = [];
  const renders: string[] = [];
  const run = readWorkspaceInParallel(
    () => { started.push("all"); return all.promise; },
    () => { started.push("selected"); return selected.promise; },
    (rows) => renders.push(`all:${rows.length}`),
    (rows) => renders.push(`selected:${rows.length}`),
  );
  assert.deepEqual(started.sort(), ["all", "selected"]);
  selected.resolve([]);
  await Promise.resolve();
  assert.deepEqual(renders, ["selected:0"], "a real zero is known, not a loading state");
  all.resolve([1, 2, 3]);
  assert.equal(await run, true);
  assert.deepEqual(renders, ["selected:0", "all:3"]);
});

test("late selected data cannot overwrite the full response; a failed full response still permits the selected project", async () => {
  for (const full of [null, [1, 2]]) {
    const selected = deferred<number[]>();
    const calls: string[] = [];
    const run = readWorkspaceInParallel(() => Promise.resolve(full), () => selected.promise, () => calls.push("full"), () => calls.push("selected"));
    await Promise.resolve();
    selected.resolve([1]);
    assert.equal(await run, full != null);
    assert.deepEqual(calls, full ? ["full"] : ["selected"]);
  }
});

test("cache does not cross account boundaries or retain expired counts", () => {
  writeWorkspacePromptCache("test-account-a", [{ id: 7 }], 100);
  assert.deepEqual(readWorkspacePromptCache("test-account-a", 101), [{ id: 7 }]);
  assert.equal(readWorkspacePromptCache(null, 101), null);
  assert.equal(readWorkspacePromptCache("test-account-b", 101), null);
  assert.equal(readWorkspacePromptCache("test-account-a", 86_400_100), null);
});

test("compact cached counts preserve episode/type/category, results and known zero tasks", () => {
  const rows = [
    { project_id: "p1", episode: 2, kind: "video" as const, status: "generated", results: ["a", "b"] },
    { project_id: "p1", kind: "image" as const, status: "draft", results: [] },
  ];
  const result = workspaceCountRollups(rows, (p) => p.kind === "video" ? ["video", "location"] : ["location"], { p1: 0, p2: 2 });
  assert.equal(result.p1.maxEpisode, 2);
  assert.equal(result.p1.tasks, 0);
  assert.equal(result.p1.episodes[2].media, 2);
  assert.equal(result.p1.episodes[0].image, 1);
  assert.equal(result.p1.all.done, 1);
  assert.equal(result.p1.all.categories.all.location, 2);
  assert.equal(result.p1.all.categories.video.location, 1);
  assert.equal(result.p2.all.all, 0);
  assert.equal(result.p2.tasks, 2);
});

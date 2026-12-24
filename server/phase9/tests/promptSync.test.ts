import test from "node:test";
import assert from "node:assert/strict";
import { copyMark, noteLive, serverCopy, serverMark, setServerCopy, syncPrompts } from "../../../src/studio-os/prompts/promptSync.js";

type R = { id: string; updated_at: string; position: number; created_at: string; prompt: string };
const row = (id: string, t = 1, position = 0, prompt = id): R => ({ id, updated_at: `2026-01-01T00:00:0${t}+00:00`, position, created_at: "2026-01-01T00:00:00+00:00", prompt });
const io = (server: R[]) => {
  const log: string[] = [];
  return { log, marks: async () => { log.push("marks"); return server.map((r) => ({ id: r.id, updated_at: r.updated_at })); },
    some: async (ids: string[]) => { log.push(`some:${ids}`); return server.filter((r) => ids.includes(r.id)); }, all: async () => { log.push("all"); return server; } };
};

test("the first visit downloads everything, later ones only what changed", async () => {
  const a = io([row("a"), row("b", 1, 1)]);
  await syncPrompts("u1", a); assert.deepEqual(a.log, ["all"]);
  await syncPrompts("u1", a); assert.deepEqual(a.log, ["all", "marks"]);
  const b = io([row("b", 2, 0, "new"), row("c", 1, 1), row("a", 1, 2)]);
  setServerCopy("u1", [row("a", 1, 2), row("b", 1, 1), row("gone")]);
  const rows = await syncPrompts<R>("u1", b);
  assert.deepEqual(b.log, ["marks", "some:b,c"]);
  assert.deepEqual(rows!.map((r) => r.id), ["b", "c", "a"]); assert.equal(rows![0].prompt, "new");
});
test("a failed request changes nothing", async () => {
  setServerCopy("u2", [row("a")]);
  assert.equal(await syncPrompts("u2", { ...io([row("a", 2)]), some: async () => null }), null);
  assert.equal(serverCopy<R>("u2")!.get("a")!.updated_at, row("a").updated_at);
});
test("a large change is downloaded in one go", async () => {
  setServerCopy("u3", [row("a")]);
  const a = io(Array.from({ length: 70 }, (_, i) => row(`n${i}`)));
  await syncPrompts("u3", a); assert.deepEqual(a.log, ["marks", "all"]);
});
test("live changes keep the mark equal to the server's", () => {
  setServerCopy("u4", [row("a"), row("b")]);
  assert.equal(copyMark("u4"), serverMark(2, "2026-01-01T00:00:01Z"));
  noteLive("u4", "a", row("a", 3), true); assert.equal(copyMark("u4"), serverMark(2, "2026-01-01T00:00:03Z"));
  noteLive("u4", "b", null, true); assert.equal(copyMark("u4"), serverMark(1, "2026-01-01T00:00:03Z"));
  noteLive("u4", "a", row("a", 5), false); assert.equal(copyMark("u4"), serverMark(1, "2026-01-01T00:00:03Z"));
});
test("two screens opening together share one download", async () => {
  const a = io([row("a")]);
  await Promise.all([syncPrompts("u5", a), syncPrompts("u5", a)]); assert.deepEqual(a.log, ["all"]);
});

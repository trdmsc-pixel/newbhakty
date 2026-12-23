import test from "node:test";
import assert from "node:assert/strict";
import { emptyState, planRenderPush } from "../renderPushPlan.js";
import { forDevice } from "../renderPush.js";
import { isPushEndpoint, outboxMessages } from "../../pushOutbox.js";
import type { GenRun } from "../../../src/studio-os/prompts/genRuns.js";

const T0 = Date.parse("2026-12-23T12:00:00Z"); // 5:30 pm in India
const min = 60_000;
const run = (n: number, ageMin: number, now = T0, gen: any = {}): GenRun => ({ id: `id${n}`, code: `JOS-P${n}`, title: `Shot ${n}`, projectId: "pr", kind: "video", typical: 600, gen: { status: "processing", started_at: new Date(now - ageMin * min).toISOString(), ...gen } });

test("a short run stays quiet until it is worth telling", () => {
  const p = planRenderPush(emptyState(), [run(1, 0.3)], [], T0);
  assert.deepEqual([p.apple, p.chrome, p.state.runs.length], [null, null, 0]);
});
test("one run: percentage in Chrome, a clock time on Apple", () => {
  const p = planRenderPush(emptyState(), [run(1, 3)], [], T0);
  assert.equal(p.chrome!.title, "JOS-P1 is rendering");
  assert.match(p.chrome!.body, /^Shot 1\n▰+▱+ \d+% · About 7 min left$/);
  assert.equal(p.apple!.body, "Shot 1\nReady about 5:37 pm");
  assert.ok(p.chrome!.silent && p.chrome!.progress);
});
const APPLE = "https://web.push.apple.com/abc", CHROME = "https://fcm.googleapis.com/fcm/send/abc";
const iso = (ms: number) => new Date(ms).toISOString();
test("Apple is told once per run that joins, Chrome is refreshed", () => {
  const a = planRenderPush(emptyState(), [run(1, 3)], [], T0);
  assert.ok(forDevice({ endpoint: APPLE }, a, T0, false));
  const b = planRenderPush(a.state, [run(1, 3)], [], T0 + min);
  assert.equal(forDevice({ endpoint: APPLE, render_key: a.key }, b, T0 + min, false), null);
  assert.ok(forDevice({ endpoint: CHROME, render_key: a.key }, b, T0 + min, false));
  const c = planRenderPush(b.state, [run(1, 3), run(2, 1)], [], T0 + 2 * min);
  assert.ok(forDevice({ endpoint: APPLE, render_key: a.key }, c, T0 + 2 * min, false));
});
test("nothing while Studio OS is open there; once it closes, it shows", () => {
  const p = planRenderPush(emptyState(), [run(1, 3)], [], T0);
  assert.equal(forDevice({ endpoint: APPLE, open_at: iso(T0 - 40_000) }, p, T0, false), null);
  assert.ok(forDevice({ endpoint: APPLE, open_at: null, render_key: null }, p, T0, false));
  assert.equal(forDevice({ endpoint: APPLE, render_updates: false }, p, T0, false), null);
  assert.equal(forDevice({ endpoint: CHROME, render_muted_at: iso(T0 + 1000) }, p, T0 + 2000, false), null);
});
test("at night only a device used lately is told", () => {
  const p = planRenderPush(emptyState(), [run(1, 3)], [], T0);
  assert.equal(forDevice({ endpoint: APPLE, used_at: iso(T0 - 5 * 60 * min) }, p, T0, true), null);
  assert.ok(forDevice({ endpoint: APPLE, used_at: iso(T0 - 20 * min) }, p, T0, true));
});
test("waiting alerts: one by one, or as one summary, and confidential projects stay unnamed", () => {
  const n = (i: number, x: any = {}) => ({ id: `n${i}`, kind: "portal_comment", title: `ABC — Client commented on ${i}`, body: "text", url: "/studio-os?project=p", ...x });
  assert.equal(outboxMessages([n(1), n(2)], new Set()).length, 2);
  const many = outboxMessages([n(1), n(2), n(3), n(4), n(5)], new Set());
  assert.equal(many.length, 1);
  assert.equal(many[0].title, "5 updates in Studio OS");
  assert.ok(many[0].body.endsWith("+2 more"));
  const [c] = outboxMessages([n(1, { body: "secret" })], new Set(["ABC"]));
  assert.ok(!/ABC|secret|commented on 1/.test(c.title + c.body));
});
test("only real push services are accepted", () => {
  assert.ok(isPushEndpoint(APPLE) && isPushEndpoint(CHROME));
  for (const u of ["https://evil.example/x", "http://web.push.apple.com/x", "https://web.push.apple.com.evil.io/x", "nope"]) assert.equal(isPushEndpoint(u), false);
});
test("four runs: the two that finish first, then a count", () => {
  const p = planRenderPush(emptyState(), [run(1, 2), run(2, 8), run(3, 5), run(4, 1)], [], T0);
  const l = p.chrome!.body.split("\n");
  assert.equal(p.chrome!.title, "4 prompts are rendering");
  assert.ok(l[0].startsWith("JOS-P2") && l[1].startsWith("JOS-P3"));
  assert.equal(l[2], "+2 more");
});
test("an ending is announced with what is left, then the whole batch", () => {
  const one = run(1, 5), two = run(2, 3);
  const a = planRenderPush(emptyState(), [one, two], [], T0);
  const end = (r: GenRun, status = "completed") => ({ id: r.id, started: String(r.gen.started_at), status, image: "https://x/y.png" });
  const b = planRenderPush(a.state, [two], [end(one)], T0 + min);
  assert.equal(b.apple!.title, "JOS-P1 is ready");
  assert.match(b.apple!.body, /^1 still rendering\nJOS-P2 · ready about/);
  assert.ok(!b.apple!.silent && !b.apple!.progress && b.apple!.url.endsWith("prompt=id1") && b.chrome!.image);
  const c = planRenderPush(b.state, [], [end(two, "failed")], T0 + 2 * min);
  assert.equal(c.apple!.title, "JOS-P2 didn't finish");
  assert.equal(c.apple!.body, "1 of 2 renders are ready");
  assert.deepEqual(c.state, emptyState());
});
test("a cancelled or restarted run is not called ready", () => {
  const a = planRenderPush(emptyState(), [run(1, 5)], [], T0);
  assert.equal(planRenderPush(a.state, [], [{ id: "id1", started: "other", status: "completed" }], T0).chrome, null);
  assert.equal(planRenderPush(a.state, [], [], T0).apple, null);
});

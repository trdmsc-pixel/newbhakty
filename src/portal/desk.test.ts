import assert from "node:assert/strict";
import { test } from "node:test";
import { changesOf, deskItems, type DFeedback } from "./desk.js";

const P = "p1", T = (m: number) => `2026-01-01T10:${String(m).padStart(2, "0")}:00.000Z`;
const asset = (id: string, status: string) => ({ id, project_id: P, kind: "character", name: id, status, current_version_id: `${id}v1`, updated_at: T(0), episodes: [2] });
const version = (asset_id: string, n: number, m: number) => ({ id: `${asset_id}v${n}`, asset_id, version: n, url: "https://x.test/a.png", created_at: T(m) });
const gate = (id: string, status: string, sent: string | null = null) => ({ id, project_id: P, name: `Ep 1 · ${id}`, status, order_index: 1, sent_for_approval_at: sent, approved_at: null, needs_client_approval: true, episode: 1 });
const fb = (o: Partial<DFeedback>): DFeedback => ({ feedback_id: "x", source_id: "x", kind: "asset_comment", project_id: P, author_name: "A", title: "t", body: "b", created_at: T(5), decision: null, target_kind: null, target_id: null, version_id: null, timecode: null, episode: null, state: "new", seen: false, ...o });
const none = { feedback: [], revisions: [], gates: [], assets: [], versions: [], files: [] };

test("work is grouped by who has to act, and a stage's cut is not listed twice", () => {
  const items = deskItems({
    assets: [asset("a", "in_review"), asset("b", "changes_requested"), asset("c", "locked")], versions: [version("a", 1, 9), version("b", 1, 1), version("c", 1, 1)],
    gates: [gate("g", "waiting_on_client", T(2))], tasks: [{ id: "t", project_id: P, title: "Send logo", status: "todo", due_date: null, responsibility: "client" }, { id: "s", project_id: P, title: "Studio", status: "todo", due_date: null, responsibility: "studio" }],
    files: [{ id: "f", project_id: P, gate_id: "g", title: "cut", url: "https://x.test/f.mp4", version: "v1", created_at: T(2), is_final: false }, { id: "z", project_id: P, gate_id: null, title: "master", url: "https://x.test/z.mp4", version: null, created_at: T(3), is_final: true }],
    scope: [{ id: "q", title: "Extra cut", status: "rejected", created_at: T(1) }], kindLabel: () => "Character",
  });
  assert.deepEqual(items.filter((i) => i.group === "you").map((i) => i.id), ["gate:g", "task:t", "asset:a"]);
  assert.deepEqual(items.filter((i) => i.group !== "you").map((i) => `${i.group} ${i.id}`).sort(), ["approved asset:c", "final file:z", "studio asset:b"]);
});

test("a change moves from sent to done", () => {
  const step = (f: Partial<DFeedback>, more = {}) => changesOf({ ...none, assets: [asset("a", "changes_requested")], ...more, feedback: [fb({ target_id: "a", ...f })] })[0].step;
  assert.equal(step({}), "sent");
  assert.equal(step({ seen: true }), "seen");
  assert.equal(step({ state: "in_progress" }), "working");
  assert.equal(step({ state: "resolved" }), "done");
  assert.equal(step({ state: "in_progress" }, { assets: [asset("a", "in_review")], versions: [version("a", 2, 9)] }), "ready");
  assert.equal(step({}, { assets: [asset("a", "in_review")], versions: [version("a", 1, 1)] }), "sent");
});

test("a later approval settles earlier notes, not later ones", () => {
  const list = changesOf({ ...none, assets: [asset("a", "approved")], feedback: [fb({ feedback_id: "1", target_id: "a", created_at: T(1) }), fb({ feedback_id: "2", target_id: "a", created_at: T(9) }), fb({ feedback_id: "3", kind: "approval", decision: "approved", target_id: "a", created_at: T(5) })] });
  assert.deepEqual(list.map((c) => `${c.id} ${c.step}`), ["2 sent", "1 done"]);
});

test("a stage's notes are counted line by line and take the state set in Client feedback", () => {
  const rev = (id: string, status: string) => ({ id, project_id: P, gate_id: "g", title: id, round: 1, status, created_at: T(5) });
  const ask = fb({ feedback_id: "ap", kind: "approval", decision: "changes_requested", target_id: "g", state: "reviewing" });
  const run = (g: ReturnType<typeof gate>) => changesOf({ ...none, gates: [g], revisions: [rev("one", "todo"), rev("two", "done")], feedback: [ask] }).map((c) => `${c.id} ${c.step}`).sort();
  assert.deepEqual(run(gate("g", "revising")), ["line:one seen", "line:two done"]);
  assert.deepEqual(run(gate("g", "waiting_on_client", T(9))), ["line:one ready", "line:two ready"]);
  assert.deepEqual(run(gate("g", "approved")), ["line:one done", "line:two done"]);
});

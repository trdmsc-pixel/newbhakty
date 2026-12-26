import assert from "node:assert/strict";
import test from "node:test";
import { episodeIn, groupFeedback, isQuietApproval, momentsIn, placeFeedback, sectionOfFile, type FeedbackCatalog } from "../src/studio-os/lib/feedbackPlacement";

const cat: FeedbackCatalog = {
  projects: [{ id: "series", client_id: "c1" }, { id: "trailer", client_id: "c1" }, { id: "ad", client_id: "c2" }],
  stages: [
    { id: "g1", project_id: "series", name: "Ep 1 · First draft", episode: 1 },
    { id: "g3e", project_id: "series", name: "Ep 3 · Edit + audio sync", episode: 3 },
    { id: "g3d", project_id: "series", name: "Ep 3 · First draft", episode: 3 },
    { id: "g2s", project_id: "series", name: "Ep 2 · Script", episode: 2 },
  ],
  files: [
    { id: "f1", project_id: "series", gate_id: "g1", title: "Opening", url: "https://x/1", version: "v1", created_at: "2026-12-01T00:00:00Z" },
    { id: "f1b", project_id: "series", gate_id: "g1", title: "Opening", url: "https://x/1b", version: "v2", created_at: "2026-12-10T00:00:00Z" },
    { id: "f3", project_id: "series", gate_id: "g3e", title: "Ep-3 First draft", url: "https://x/3", version: "v1", created_at: "2026-12-24T00:00:00Z" },
    { id: "t", project_id: "trailer", gate_id: null, title: "Trailer", url: "https://x/t", version: "v1", is_final: true, created_at: "2026-12-01T00:00:00Z" },
  ],
  assets: [{ id: "a1", project_id: "series", name: "Hero", kind: "character", status: "in_review", url: "storage://studio-review/a.png" }],
};
const item = (x: any) => ({ id: "approval:1", kind: "approval", title: "", body: null, createdAt: "2026-12-26T00:00:00Z", projectId: "series", clientId: "c1", target: null, ...x });
const gate = (id: string) => ({ kind: "gate", id, versionId: null, commentId: null, timecode: null, episode: null, assetKind: null, tab: "approvals" });

test("a note on a stage lands on that stage's video, even when the video sits on a neighbour stage of the episode", () => {
  assert.equal(placeFeedback(item({ target: gate("g1") }), cat).id, "f1b");
  assert.equal(placeFeedback(item({ target: gate("g1"), createdAt: "2026-12-04T00:00:00Z" }), cat).id, "f1", "the version that existed when they wrote");
  const p = placeFeedback(item({ target: gate("g3d") }), cat);
  assert.deepEqual([p.id, p.how, p.section, p.episode], ["f3", "stage", "draft", 3]);
  const script = placeFeedback(item({ target: gate("g2s") }), cat);
  assert.deepEqual([script.kind, script.section], ["stage", "working"], "a script note never jumps to a video");
});
test("a chat message that names one episode is placed on its video; others stay messages", () => {
  const msg = (title: string, body: string, more = {}) => placeFeedback(item({ id: "message:1", kind: "message", projectId: null, title, body, createdAt: "2026-12-09T00:00:00Z", ...more }), cat);
  assert.deepEqual([msg("Re: EPISODE 1", "Hi").id, msg("Re: EPISODE 1", "Hi").projectId], ["f1", "series"]);
  assert.equal(msg("Client message", "In episode one the date is wrong").id, "f1");
  assert.equal(msg("Client message", "Episode 1 and episode 3 are fine").kind, "talk");
  assert.equal(msg("Client message", "Thank you").kind, "talk");
  assert.equal(msg("Episode 1", "Hi", { clientId: "c2" }).kind, "talk", "never another client's video");
});
test("sections: final, drafts, creative and working files stay apart", () => {
  assert.equal(sectionOfFile({ is_final: true }, "First draft"), "final");
  assert.equal(sectionOfFile({ category: "review_video" }, "Storyboard"), "draft");
  assert.equal(sectionOfFile({}, "Storyboard / key frames"), "creative");
  assert.equal(sectionOfFile({}, "Brief / Script locked"), "working");
  assert.equal(sectionOfFile({}, null), "draft");
});
test("moments in the text are found, clock times and dates are not", () => {
  assert.deepEqual(momentsIn("[4:04 AM, 11/19/2026] at 1:04 the card, then 2:56.").map((m) => m.seconds), [64, 176]);
  assert.deepEqual(momentsIn("see 1:02:03").map((m) => m.seconds), [3723]);
  assert.equal(episodeIn("Ep-02 cut"), 2); assert.equal(episodeIn("keep it"), null); assert.equal(episodeIn("each episode"), null);
});
test("groups by project, then section, then item", () => {
  const list = [item({ id: "approval:9", target: gate("g3d") }), item({ id: "asset_comment:2", kind: "asset_comment", target: { ...gate("a1"), kind: "bible" } }), item({ id: "message:3", kind: "message", projectId: null, title: "x", body: "hello" })];
  const g = groupFeedback(list.map((entry) => ({ entry, place: placeFeedback(entry, cat) })));
  assert.deepEqual(g.map((p) => p.key), ["series", "client:c1"]);
  assert.deepEqual(g[0].sections.map((s) => s.section), ["draft", "creative"]);
  assert.equal(isQuietApproval({ decision: "approved", body: " " }), true); assert.equal(isQuietApproval({ decision: "approved", body: "but" }), false);
});

import assert from "node:assert/strict";
import test from "node:test";
import type { ClientFeedbackItem } from "../../src/studio-os/lib/clientFeedback";
import { collectFeedbackMatches, feedbackCounts, feedbackPage, feedbackServerQuery, mergeFeedbackSelection, feedbackTimecode, filterFeedback } from "../../src/studio-os/screens/clientFeedbackPresentation";

const a = {
  id: "review_comment:1", kind: "review_comment", projectId: "ratgr", projectTitle: "The Rescue", projectCode: "RATGR",
  title: "Replace title card", body: "Keep the score under the end credit.", clientName: "Only Films", authorName: "Pierre",
  createdAt: "2026-12-07T10:00:00Z", status: "new", readAt: null,
} as ClientFeedbackItem;
const b = {
  ...a, id: "asset_comment:2", kind: "asset_comment", projectId: "other", projectTitle: "Release", projectCode: "RLS",
  title: "Choose another still", createdAt: "2026-12-07T11:00:00Z", status: "in_progress", readAt: "2026-12-07T11:30:00Z",
} as ClientFeedbackItem;
const c = {
  ...a, id: "message:3", kind: "message", status: "resolved", title: "Previous message", createdAt: "2026-12-05T10:00:00Z",
} as ClientFeedbackItem;
const defaultFilter = { view: "all" as const, query: "", project: "", section: "", status: "" };

test("newest first across sections, independent read and status", () => {
  const list = [a, c, b];
  assert.deepEqual(feedbackCounts(list), { all: 3, action: 2, unread: 2, resolved: 1 });
  assert.deepEqual(filterFeedback(list, defaultFilter).map((entry) => entry.id), [b.id, a.id, c.id]);
  assert.deepEqual(filterFeedback(list, { ...defaultFilter, view: "unread" }).map((v) => v.id), [a.id, c.id]);
  assert.deepEqual(filterFeedback(list, { ...defaultFilter, view: "action" }).map((v) => v.id), [b.id, a.id]);
});

test("combined project, section, status and multiword case insensitive search preserves the source", () => {
  const rows = filterFeedback([a, b, c], {
    ...defaultFilter, query: "  ratgr  SCORE Pierre  ", project: "ratgr", section: "review_comment", status: "new",
  });
  assert.deepEqual(rows, [a]);
  assert.equal(rows[0].body, "Keep the score under the end credit.");
  assert.equal(filterFeedback([a, b, c], { ...defaultFilter, query: "unmatched term" }).length, 0);
});

test("timestamp links never drop zero and display elapsed hours without wrapping", () => {
  assert.equal(feedbackTimecode(0), "0:00");
  assert.equal(feedbackTimecode(3664.99), "1:01:04");
  assert.equal(feedbackTimecode(-0.01), null);
  assert.equal(feedbackTimecode(Infinity), null);
});

test("whole-feed query pushes project, client, section and unread constraints to the backend", () => {
  assert.deepEqual(feedbackServerQuery({
    ...defaultFilter, query: "  SCORE Pierre  ", project: "unassigned", client: "a-client", section: "message", view: "unread",
  }, 50), {
    projectId: null, noProject: true, clientId: "a-client", kind: "message", status: null,
    unreadOnly: true, excludeResolved: false, search: "SCORE Pierre", limit: 50,
  });
  assert.equal(feedbackServerQuery({ ...defaultFilter, view: "action" }, 50).excludeResolved, true);
  assert.equal(feedbackServerQuery({ ...defaultFilter, view: "resolved" }, 50).status, "resolved");
  assert.equal(feedbackServerQuery({ ...defaultFilter, project: "the-project" }, 50).projectId, "the-project");
  assert.equal(feedbackServerQuery({ ...defaultFilter, query: "x".repeat(200) }, 50).search?.length, 120);
});

test("feedback is paginated seven per page; a cursor enables Next without claiming more pages", () => {
  const values = Array.from({ length: 18 }, (_, i) => i + 1);
  assert.deepEqual(feedbackPage(values, 2, false), { items: [8,9,10,11,12,13,14], current: 2, first: 8, last: 14, canNext: true, lastLoaded: 3 });
  const last = feedbackPage(values, 4, false);
  assert.deepEqual(last.items, [15,16,17,18]);
  assert.equal(last.current, 3);
  assert.equal(last.canNext, false);
  assert.equal(feedbackPage(values, 3, true).canNext, true);
  assert.equal(feedbackPage([], 1, true).first, 0);
});

test("page selection accumulates across pages, deselect removes only this page, and exceeding cap is atomic", () => {
  const one = { id: "one" }, two = { id: "two" }, three = { id: "three" };
  const selection = mergeFeedbackSelection(new Map([[one.id, one]]), [two], true)!;
  assert.deepEqual([...selection.keys()], ["one", "two"]);
  assert.deepEqual([...mergeFeedbackSelection(selection, [one], false)!.keys()], ["two"]);
  assert.equal(mergeFeedbackSelection(selection, [three], true, 2), null);
  assert.deepEqual([...selection.keys()], ["one", "two"]);
});

test("select all traverses the cursor, deduplicates, and never returns a partial batch on limit or filter reset", async () => {
  const source = async (cursor: string | null) => cursor === null
    ? {items: [{id:"one"}, {id:"two"}], nextCursor:"next"}
    : {items: [{id:"two"}, {id:"three"}], nextCursor:null};
  assert.deepEqual(await collectFeedbackMatches(source, () => true, 3), {outcome: "complete", items:[{id:"one"}, {id:"two"}, {id:"three"}]});
  assert.deepEqual(await collectFeedbackMatches(source, () => true, 2), {outcome: "limit"});
  let checks = 0;
  assert.deepEqual(await collectFeedbackMatches(source, () => ++checks < 2, 3), {outcome: "cancelled"});
});

import assert from "node:assert/strict";
import test from "node:test";
import { canEmailPortalNotification } from "../server/phase9/portalEmailPolicy";

test("ordinary portal messages cannot send emails, including stale queued alerts", () => {
  assert.equal(canEmailPortalNotification({ kind: "message", title: "New message from the studio" }), false);
  assert.equal(canEmailPortalNotification({ kind: "message", title: "Note from the studio on Review", ref_id: "synthetic" }), false);
  assert.equal(canEmailPortalNotification({ kind: "message", title: "Proposal ready: forged chat", ref_id: "synthetic" }), false);
});

test("change proposals, review, new version and final delivery still use existing email preferences", () => {
  assert.equal(canEmailPortalNotification({ kind: "message", title: "Proposal ready: Additional revision", ref_id: null }), true);
  for (const kind of ["review_ready", "new_version", "final_delivery"]) assert.equal(canEmailPortalNotification({ kind }), true);
  assert.equal(canEmailPortalNotification({ kind: "stage_done" }), false);
});

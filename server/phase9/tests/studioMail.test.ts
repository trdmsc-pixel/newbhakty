import assert from "node:assert/strict";
import { test } from "node:test";
import { GmailAuthError } from "../../phase3/gmail.js";
import { firstWorking } from "../../studioMail.js";
import { emailLines, stillValid } from "../portalNotify.js";

const db = (rows: Record<string, any>) => ({ from: (t: string) => { const q: any = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: rows[t] ?? null }) }; return q; } }) as any;
const ready = { kind: "review_ready", gate_id: "g", ref_id: "a" };

test("an image sent for review is emailed even when its stage has not started", async () => {
  const gate = { status: "not_started", portal_visible: true };
  assert.equal(await stillValid(db({ studio_gates: gate, studio_assets: { status: "in_review", portal_visible: true } }), ready), true);
  assert.equal(await stillValid(db({ studio_gates: gate, studio_assets: { status: "draft", portal_visible: true } }), ready), false);
  assert.equal(await stillValid(db({ studio_gates: gate, studio_assets: { status: "in_review", portal_visible: false } }), ready), false);
});
test("a whole stage still follows the stage", async () => {
  assert.equal(await stillValid(db({ studio_gates: { status: "waiting_on_client", portal_visible: true } }), { ...ready, ref_id: null }), true);
  assert.equal(await stillValid(db({ studio_gates: { status: "revising", portal_visible: true } }), ready), false);
});
test("the backup sends only when Gmail's sign-in has ended, never after another fault", async () => {
  let n = 0; const backup = async () => { n++; };
  assert.equal(await firstWorking(async () => {}, backup), "gmail"); assert.equal(n, 0);
  assert.equal(await firstWorking(async () => { throw new GmailAuthError("ended"); }, backup), "backup"); assert.equal(n, 1);
  await assert.rejects(firstWorking(async () => { throw new Error("timed out"); }, backup)); assert.equal(n, 1);
  assert.equal(await firstWorking(null, backup), "backup");
  await assert.rejects(firstWorking(null, null));
});
test("two images on one stage are both named; a stage and its new version share a line", () => {
  const n = (kind: string, ref_id: string | null) => ({ kind, gate_id: "g", ref_id });
  assert.equal(emailLines([n("review_ready", "a"), n("review_ready", "b")]).length, 2);
  assert.equal(emailLines([n("new_version", "v"), n("review_ready", null)]).length, 1);
});

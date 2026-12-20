import { test } from "node:test";
import assert from "node:assert/strict";
import { adminHref, readAdminLocation } from "../src/admin/adminRoutes";
import { draftConflicts, editPatch, emptyDraft, invertVersion, overlaySettings, parseSavedDraft, patchEntries, redoDraft, serializeDraft, undoDraft } from "../src/admin/adminDraft";

test("admin deep links restore the selected work and safely encode ids", () => {
  const link = adminHref("portfolio", { workId: "film & 2" });
  assert.equal(link, "/admin/work?work=film+%26+2");
  assert.deepEqual(readAdminLocation(...link.split("?") as [string,string]), { tab: "portfolio", workId: "film & 2", pageField: "" });
  assert.equal(readAdminLocation("/admin/design").tab, "pages");
  assert.equal(readAdminLocation("/admin/unknown").tab, "pages");
});
test("draft retains absent versus empty base values, undo/redo and rollback", () => {
  const draft = editPatch(editPatch(emptyDraft(), "headline", "First", {}), "headline", "Second", {});
  assert.deepEqual(patchEntries(draft.patch), [{ key:"headline", before:null, value:"Second" }]);
  assert.equal(overlaySettings({}, {}, undoDraft(draft).patch).headline,"First");
  assert.equal(redoDraft(undoDraft(draft)).patch.headline.value,"Second");
  assert.deepEqual(invertVersion({id:"v",at:"",changes:patchEntries(draft.patch)}), {headline:{before:"Second",value:null}});
  assert.deepEqual(parseSavedDraft(serializeDraft(draft)).patch,draft.patch);
  assert.deepEqual(draftConflicts(draft.patch,{headline:""}),["headline"]);
  assert.deepEqual(draftConflicts(draft.patch,{}),[]);
});

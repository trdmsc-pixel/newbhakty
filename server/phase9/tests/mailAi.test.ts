import test from "node:test";
import assert from "node:assert/strict";
import { shortPeople, splitQuote } from "../../../src/studio-os/screens/mailText.js";
import { callFixTool, isFixTool, MCP_FIX_TOOLS } from "../aiFix/tools.js";
import { draftMail, isOpenMail, type MailRequest } from "../aiFix/mail.js";
import { UNSAFE_CLICK } from "../../../src/studio-os/aiControl.js";

test("the quoted emails under an answer are set apart, whatever the mail app", () => {
  assert.deepEqual(splitQuote("Yes, Friday works.\n\nOn Mon, 3 Mar 2025 at 10:00, Ann <ann@mail.test> wrote:\n> Friday?\n"), { now: "Yes, Friday works.", older: "On Mon, 3 Mar 2025 at 10:00, Ann <ann@mail.test> wrote:\n> Friday?" });
  assert.equal(splitQuote("Fine.\n\nFrom: Ann <ann@mail.test>\nSent: Monday\nTo: Ben\nSubject: Plan\n\nOld words").now, "Fine.");
  assert.equal(splitQuote("Fine.\n\n> old\n> words\n").now, "Fine.");
});
test("nothing is hidden when it is not clearly an old email", () => {
  for (const t of ["Hello\nFrom: me to you", "---------- Forwarded message ----------\nFrom: Ann <a@mail.test>\nDate: Mon\n\nThe content", "On Mon, Ann wrote:\n> only a quote", "a > b\nand more"]) assert.equal(splitQuote(t).older, "");
});
test("long lists of people fit one line", () => {
  assert.equal(shortPeople('"Lee, Ann" <ann@mail.test>, ben@mail.test, Cy <cy@mail.test>'), "Lee, Ann and 2 others");
  assert.equal(shortPeople("Ann <ann@mail.test>"), "Ann");
});
test("a called AI can draft an email but has no tool that sends one", async () => {
  assert.ok(isFixTool("propose_mail_reply"));
  assert.ok(!MCP_FIX_TOOLS.some((t) => /send/i.test(t.name)));
  assert.ok(UNSAFE_CLICK.test("Approve and send"));
  await assert.rejects(callFixTool({} as any, "propose_mail_reply", { request_id: "11111111-1111-4111-8111-111111111111" }, { aiKey: "claude" }, async () => null), /no such email request/);
});
test("a closed request or an old round takes no draft", async () => {
  const r = { id: "x", status: "sent", round: 2, thread_id: "t" } as MailRequest;
  assert.equal(isOpenMail(r), false);
  await assert.rejects(draftMail(r, { round: 2, body: "Hi" }), /sent/);
  await assert.rejects(draftMail({ ...r, status: "reading" }, { round: 1, body: "Hi" }), /old round/);
  await assert.rejects(draftMail({ ...r, status: "reading" }, { round: 2 }), /body/);
});

import test from "node:test";
import assert from "node:assert/strict";
import { carryOut, soonEnough, type Later } from "../server/phase6/mailLater.ts";
import { GmailAuthError } from "../server/phase3/gmail.ts";
import { createMissing } from "../server/mysql/ddl.ts";
import { laterText, laterTimes } from "../src/studio-os/components/mailLater.ts";

const now = Date.parse("2027-01-05T10:00:00Z");
const row = (x: Partial<Later> = {}): Later => ({ id: "1", kind: "send", account: "a@x.test", thread_id: "t", draft_id: "d", subject: "Notes", project_id: null, due_at: new Date(now - 30_000).toISOString(), status: "working", tries: 1, claimed_at: null, note: null, ...x });
const fail = (status?: number) => async () => { throw Object.assign(new Error("no"), status ? { status } : {}); };
const gmail = (x: any = {}) => ({ sendDraft: async () => ({ threadId: "t" }), getThreadSummary: async () => ({ messages: [{ labelIds: ["CATEGORY_UPDATES"] }] }), modifyThread: async () => ({}), ...x });
const run = (l: Later, g = gmail()) => { let sent = 0; return carryOut(l, g as any, async () => { sent++; }, now).then((o) => ({ ...o, sent })); };

test("a due email goes out once and is noted", async () => {
  const o = await run(row());
  assert.equal(o.status, "done"); assert.equal(o.sent, 1);
});
test("a lost answer is tried again, and a draft that is gone then means it was sent", async () => {
  const lost = await run(row(), gmail({ sendDraft: fail() }));
  assert.deepEqual([lost.status, lost.note, lost.sent], ["waiting", "unsure", 0]);
  const after = await run(row({ note: "unsure", tries: 2 }), gmail({ sendDraft: fail(404) }));
  assert.deepEqual([after.status, after.sent], ["done", 1]);
});
test("a draft deleted by hand is not reported as sent", async () => {
  const o = await run(row(), gmail({ sendDraft: fail(404) }));
  assert.equal(o.status, "failed"); assert.equal(o.sent, 0); assert.match(o.tell![1], /deleted/);
});
test("a refusal or a lost sign-in is told, a busy Gmail is tried again", async () => {
  assert.equal((await run(row(), gmail({ sendDraft: fail(403) }))).status, "failed");
  assert.equal((await run(row(), gmail({ sendDraft: async () => { throw new GmailAuthError("x"); } }))).status, "failed");
  const busy = await run(row(), gmail({ sendDraft: fail(429) }));
  assert.deepEqual([busy.status, busy.note], ["waiting", null]);
  assert.equal((await run(row({ tries: 10 }), gmail({ sendDraft: fail(429) }))).status, "failed");
});
test("an email more than a day late is not sent", async () => {
  let asked = 0; const o = await run(row({ due_at: new Date(now - 25 * 36e5).toISOString() }), gmail({ sendDraft: async () => { asked++; } }));
  assert.equal(o.status, "failed"); assert.equal(asked, 0);
});
test("a snoozed conversation comes back unread, unless it is in the trash or already back", async () => {
  const moves: any[] = [], g = (labels: string[]) => gmail({ getThreadSummary: async () => ({ messages: [{ labelIds: labels }] }), modifyThread: async (...a: any[]) => { moves.push(a); } });
  assert.equal((await run(row({ kind: "snooze" }), g([]))).status, "done");
  assert.deepEqual(moves, [["t", ["INBOX", "UNREAD"], []]]);
  assert.equal((await run(row({ kind: "snooze" }), g(["TRASH"]))).status, "cancelled");
  assert.equal((await run(row({ kind: "snooze" }), g(["INBOX"]))).status, "done");
  assert.equal(moves.length, 1);
});
test("only times from a minute to a year ahead are taken", () => {
  assert.equal(soonEnough(new Date(now + 60_000).toISOString(), now), true);
  for (const t of [undefined, "x", new Date(now - 1).toISOString(), new Date(now + 400 * 864e5).toISOString()]) assert.equal(soonEnough(t, now), false);
});
test("offered times are always ahead, in order and never twice", () => {
  for (let d = 3; d < 10; d++) for (const h of [0, 4, 9, 15, 17, 20, 23]) {
    const at = new Date(2027, 0, d, h, 30), list = laterTimes(at);
    assert.ok(list.length >= 2); assert.ok(list.every((t) => t.at > at));
    assert.equal(new Set(list.map((t) => +t.at)).size, list.length, `${d} ${h}`);
    assert.deepEqual(list.map((t) => +t.at), list.map((t) => +t.at).sort((a, b) => a - b));
    for (const t of list) if (t.label.startsWith("Monday")) assert.equal(t.at.getDay(), 1);
  }
  assert.equal(laterText(new Date(2027, 0, 6, 9), new Date(2027, 0, 5, 20)), "tomorrow, 9:00 am");
});
test("the new table is only ever added", () => { assert.match(createMissing("studio_mail_later"), /^CREATE TABLE IF NOT EXISTS `studio_mail_later`/); });

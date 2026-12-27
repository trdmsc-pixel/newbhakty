import test from "node:test";
import assert from "node:assert/strict";
import { GmailBusyError, LIMIT, Memory, cost, holdOff, isQuota, pause, pay } from "./gmailMemory.js";

const thread = (id: string, labels: string[]) => ({ id, messages: [{ id: `${id}-1`, threadId: id, labelIds: labels }] });
function google() {
  const g = { now: 100, history: [] as any[], asked: [] as string[], fail: 0, gets: 0,
    ask: async (path: string, p: any) => {
      g.asked.push(path);
      if (g.fail) throw Object.assign(new Error("no"), { status: g.fail });
      return path === "/profile" ? { historyId: String(g.now) } : { historyId: String(g.now), history: g.history.filter((h) => Number(h.id) > Number(p.startHistoryId)) };
    } };
  return g;
}
const look = async (m: Memory, g: any, id: string, labels = ["INBOX", "UNREAD"], whole = false) => { m.at = 0; await m.sync(g.ask); return m.keep(id, whole, async () => { g.gets++; return thread(id, labels); }); };

test("a conversation is asked for once, and a mark is changed without asking again", async () => {
  const g = google(), m = new Memory("a", false);
  await look(m, g, "t1"); await look(m, g, "t1");
  assert.equal(g.gets, 1);
  g.now = 105; g.history.push({ id: "105", labelsRemoved: [{ message: { id: "t1-1", threadId: "t1" }, labelIds: ["UNREAD"] }] });
  assert.deepEqual((await look(m, g, "t1")).messages[0].labelIds, ["INBOX"]);
  assert.equal(g.gets, 1);
});
test("a new email in a conversation is fetched, for the list and for the whole", async () => {
  const g = google(), m = new Memory("a", false);
  await look(m, g, "t1"); await look(m, g, "t1", [], true); assert.equal(g.gets, 2);
  g.now = 110; g.history.push({ id: "110", messagesAdded: [{ message: { id: "x", threadId: "t1" } }] });
  await look(m, g, "t1"); await look(m, g, "t1", [], true); assert.equal(g.gets, 4);
});
test("what is no longer sure is asked again, and still known while Google is silent", async () => {
  const g = google(), m = new Memory("a", false);
  await look(m, g, "t1");
  g.fail = 429; m.at = 0;
  await assert.rejects(m.sync(g.ask)); assert.ok(m.known("t1"));
  g.fail = 0; const ask = g.ask; let once = true;
  g.ask = async (p, x) => { if (p === "/history" && once) { once = false; throw Object.assign(new Error("gone"), { status: 404 }); } return ask(p, x); };
  m.at = 0; await m.sync(g.ask); assert.ok(m.known("t1"));
  await look(m, g, "t1"); assert.equal(g.gets, 2);
});
test("an answer that was on its way during a change is not kept", async () => {
  const g = google(), m = new Memory("a", false);
  await m.sync(g.ask);
  await m.keep("t1", false, async () => { m.touch("t1"); return thread("t1", []); });
  assert.equal(m.threads.size, 0);
});
test("background work stops earlier than the person, and time gives the units back", () => {
  const p = { spent: [{ at: 1_000, units: LIMIT.quiet }], until: 0 };
  assert.equal(pause(p, 40, false, 2_000), 0);
  assert.equal(pause(p, 40, true, 2_000), 59_000);
  assert.equal(pause(p, 40, true, 61_001), 0);
});
test("after Google says stop nobody asks", async () => {
  holdOff("b", 60_000);
  await assert.rejects(pay("b", 1, false), GmailBusyError);
  await pay("", 1, false);
});
test("only a used up limit counts as a limit", () => {
  assert.ok(isQuota(403, "Quota exceeded for quota metric 'Total Query Cost'"));
  assert.ok(isQuota(429, "Too many concurrent requests for user"));
  assert.ok(!isQuota(403, "Insufficient Permission"));
  assert.equal(cost("GET", "/threads/x", "full"), 120); assert.equal(cost("GET", "/threads/x", "metadata"), 40); assert.equal(cost("POST", "/messages/send"), 100);
});
test("a deleted conversation is asked for once", async () => {
  const g = google(), m = new Memory("a", false); let n = 0;
  await m.sync(g.ask);
  const gone = () => m.keep("t9", false, async () => { n++; throw Object.assign(new Error("gone"), { status: 404 }); });
  await assert.rejects(gone()); await assert.rejects(gone(), { status: 404 }); assert.equal(n, 1);
});

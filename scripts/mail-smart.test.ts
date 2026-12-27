import test from "node:test";
import assert from "node:assert/strict";
import { joinLink, moment, nextTime, readInvite, zoneName } from "../server/phase6/mailDates.ts";
import { fromInvite, fromLook, merge, pressing, upcoming, worthALook, type Smart } from "../server/phase6/mailSmart.ts";
import { inWords } from "../server/phase6/mailRemind.ts";
import { bucket } from "../server/phase6/mail.ts";
import { untilText } from "../src/studio-os/today/agenda.ts";

const ics = (body: string, method = "REQUEST") => ["BEGIN:VCALENDAR", `METHOD:${method}`, "BEGIN:VEVENT", ...body.split("\n"), "BEGIN:VALARM", "DESCRIPTION:not this", "END:VALARM", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
const IST = "Asia/Kolkata", now = Date.parse("2027-01-05T06:00:00Z");
const row = (x: Partial<Smart> = {}): Smart => ({ id: "1", account: "a@x.test", thread_id: "t", state: "booked", source: "ai", title: "Call", starts_at: "2027-01-06T10:00:00.000Z", ends_at: "2027-01-06T11:00:00.000Z", urgent: false, reply: false, seen_at: null, done_at: null, uid: null, seq: 0, message_at: "2027-01-05T05:00:00.000Z", ...x }) as Smart;

test("an invite is read in its own time zone, with its join link", () => {
  const i = readInvite(ics("UID:u1\nSEQUENCE:2\nSUMMARY:Review\\, episode 3\nDTSTART;TZID=Eastern Standard Time:20270106T093000\nDTEND;TZID=Eastern Standard Time:20270106T100000\nLOCATION:https://meet.google.com/abc-defg-hij"), IST)!;
  assert.deepEqual([i.title, i.starts_at, i.ends_at, i.link, i.place, i.seq], ["Review, episode 3", "2027-01-06T14:30:00.000Z", "2027-01-06T15:00:00.000Z", "https://meet.google.com/abc-defg-hij", null, 2]);
  assert.equal(readInvite(ics("DTSTART:20270106T100000Z\nDURATION:PT45M"), IST)!.ends_at, "2027-01-06T10:45:00.000Z");
  assert.equal(readInvite(ics("DTSTART;VALUE=DATE:20270106"), IST)!.all_day, true);
  assert.equal(readInvite("hello", IST), null);
});
test("a called off invite and an answer to an invite are not new meetings", () => {
  const off = fromInvite(readInvite(ics("UID:u1\nDTSTART:20270106T100000Z", "CANCEL"), IST)!)!;
  assert.equal(merge(row({ uid: "u1" }), off, IST, now)!.news, "cancelled");
  assert.equal(merge(null, off, IST, now), null);
  assert.equal(fromInvite(readInvite(ics("DTSTART:20270106T100000Z", "REPLY"), IST)!), null);
});
test("words become a time, and an unclear time zone is said", () => {
  const m = { title: "Call", date: "2027-01-06", time: "16:00", timezone: "", minutes: 30, place: "", status: "fixed" as const };
  const here = fromLook(m, "", IST, null); assert.deepEqual([here.state, here.starts_at], ["booked", "2027-01-06T10:30:00.000Z"]);
  const there = fromLook(m, "", IST, "America/New_York"); assert.equal(there.state, "asked"); assert.match(there.note!, /New York/);
  assert.equal(fromLook({ ...m, date: "", time: "" }, "", IST, null).state, "asked");
});
test("an agreed meeting is not moved by a request, and a meeting the owner removed stays away", () => {
  const ask = fromLook({ title: "Call", date: "2027-01-07", time: "11:00", timezone: "", minutes: 0, place: "", status: "asked" }, "", IST, null), m = merge(row(), ask, IST, now)!;
  assert.equal(m.news, "asks"); assert.equal(m.change.starts_at, undefined); assert.match(m.change.note!, /move it to/);
  assert.equal(merge(row({ state: "off", starts_at: ask.starts_at! }), ask, IST, now), null);
  assert.equal(merge(row({ uid: "u", seq: 3 }), { ...ask, state: "booked", source: "invite", uid: "u", seq: 1 }, IST, now), null);
  assert.equal(merge(row(), { ...ask, state: "booked" }, IST, now)!.news, "moved");
});
test("only links of meeting services become a Join button", () => {
  assert.equal(joinLink("see https://zoom.us.bad.test/j/1 now"), null);
  assert.equal(joinLink("Join https://us02web.zoom.us/j/123?pwd=x."), "https://us02web.zoom.us/j/123?pwd=x");
  assert.equal(joinLink("http://zoom.us/j/1"), null);
});
test("times follow the clock through a change to summer time", () => {
  assert.equal(moment("2027-03-28", "09:00", "Europe/London"), "2027-03-28T08:00:00.000Z"); assert.equal(zoneName("IST"), IST); assert.equal(zoneName("Moon/Base1"), null);
  assert.equal(nextTime("2027-03-22T09:00:00.000Z", "FREQ=WEEKLY;BYDAY=MO", "Europe/London", Date.parse("2027-03-22T10:00:00Z")), "2027-03-29T08:00:00.000Z");
  assert.equal(nextTime("2027-01-01T09:00:00.000Z", "FREQ=DAILY;COUNT=2", "UTC", Date.parse("2027-01-02T10:00:00Z")), null);
});
test("bulk mail is never looked at, a person's urgent mail is", () => {
  const m = (x: any) => ({ id: "1", threadId: "t", labelIds: ["INBOX"], subject: "", body: "", from: { name: "Asha", email: "asha@mail.test" }, to: [], headers: {}, internalDate: "", ...x }) as any;
  assert.equal(worthALook(m({ body: "Need this urgently today" }), ["me@x.test"], false), true);
  assert.equal(worthALook(m({ body: "Thanks, looks lovely" }), ["me@x.test"], false), false);
  assert.equal(worthALook(m({ body: "Last chance today", labelIds: ["CATEGORY_PROMOTIONS"] }), ["me@x.test"], false), false);
});
test("folders hold what belongs in them, and marks end", () => {
  const smart = [row({ thread_id: "meet" }), row({ thread_id: "now", state: null, starts_at: null, ends_at: null, urgent: true, reply: true, message_at: new Date().toISOString() })].map((r) => (r.thread_id === "meet" ? { ...r, starts_at: new Date(Date.now() + 36e5).toISOString(), ends_at: new Date(Date.now() + 72e5).toISOString() } : r));
  const b = bucket([{ gmail_account: "a@x.test", thread_id: "owed", needs_reply: true, last_from: "client" }], smart, new Map([["a@x.test:work", [{}]]]));
  assert.deepEqual([b.meetings("a@x.test"), b.urgent("a@x.test"), b.has_task("a@x.test"), b.needs_reply("a@x.test")], [["meet"], ["now"], ["work"], ["owed", "now"]]);
  assert.equal(b.any("a@x.test", "work"), true); assert.equal(b.any("b@x.test", "work"), false);
  assert.equal(pressing(row({ urgent: true, seen_at: "x" }), now), false); assert.equal(pressing(row({ urgent: true }), now), true);
  assert.equal(upcoming(row(), Date.parse("2027-01-06T10:30:00Z")), true); assert.equal(upcoming(row(), Date.parse("2027-01-06T11:30:00Z")), false);
});
test("the words of a reminder", () => {
  assert.deepEqual([inWords(10 * 6e4), inWords(36e5), inWords(3 * 36e5), inWords(24 * 36e5)], ["in 10 minutes", "in 1 hour", "in 3 hours", "tomorrow"]);
  assert.equal(untilText({ starts_at: "2027-01-05T06:25:00Z", ends_at: null, all_day: false }, now), "in 25 min");
});

import assert from "node:assert/strict";
import test from "node:test";
import { goodUrl } from "../connectors/store.js";
import { clashes, withGoogle } from "../../src/studio-os/today/calendar.js";
import { eventId, fitDay, inGoogle, lineOf, moment, movedHere, taskNews, wanted, type World } from "./plan.js";

const Z = "Asia/Kolkata", NOW = Date.parse("2030-03-04T06:00:00Z");
const task = (x: any = {}) => ({ id: "t1", key: "AA-1", title: "Mix the reel", status: "todo", project_id: "p1", do_date: "2030-03-05", due_date: null, ...x });
const world = (x: Partial<World> = {}): World => ({ tasks: [task()], projects: [{ id: "p1", code: "AA", title: "Pretend film", client_id: "c1", status: "production", hard_deadline: "2030-03-20", promised_date: "2030-03-20" }], clients: [{ id: "c1" }], gates: [], meetings: [], links: [], seen: [], zone: Z, settings: { tasks: true, dates: true, meetings: true, hide: true }, origin: "https://studio.test", now: NOW, ...x });

test("a task stands on its day, a date written twice only once", () => {
  const w = wanted(world());
  assert.deepEqual(w.map((x) => x.kind), ["task", "deadline"]);
  assert.deepEqual(w[0].body.start, { date: "2030-03-05" });
  assert.deepEqual(w[0].body.end, { date: "2030-03-06" });
  assert.ok(!JSON.stringify(w).includes("attendees"));
});
test("a confidential project shows only its code", () => {
  const said = JSON.stringify(wanted(world({ clients: [{ id: "c1", is_confidential: true }] })));
  assert.ok(!said.includes("Mix the reel") && !said.includes("Pretend film") && said.includes("AA-1"));
});
test("switched off means nothing is wanted", () => assert.equal(wanted(world({ settings: { tasks: false, dates: false, meetings: false, hide: true } })).length, 0));
test("a meeting already in the owner's calendar is not put in twice", () => {
  const m = { id: "m", state: "booked", title: "Review", starts_at: "2030-03-05T05:00:00Z", ends_at: "2030-03-05T05:30:00Z", uid: "u1" }, e: any = { uid: "u1", title: "Other", from: "2030-03-05T05:00:00.000Z", to: "2030-03-05T05:30:00.000Z", link: "" };
  assert.equal(inGoogle(m, [e]), true);
  assert.equal(inGoogle({ ...m, uid: null }, [e]), false);
  assert.equal(wanted(world({ tasks: [], projects: [], meetings: [m], seen: [e] })).length, 0);
});
test("moved, renamed and ticked in Google", () => {
  const before = lineOf({ summary: "Mix the reel", start: { date: "2030-03-05" }, end: { date: "2030-03-06" } });
  assert.equal(taskNews(task(), { summary: "Mix the reel", start: { date: "2030-03-05" }, end: { date: "2030-03-06" } }, before, Z, false), null);
  const n = taskNews(task(), { summary: "✓ Mix reel two", start: { dateTime: "2030-03-07T10:00:00+05:30" }, end: { dateTime: "2030-03-07T11:00:00+05:30" } }, before, Z, false)!;
  assert.deepEqual(n.patch, { do_date: "2030-03-07", title: "Mix reel two", status: "done" });
  assert.equal(n.slot?.from, "2030-03-07T04:30:00.000Z");
  assert.equal(movedHere(task(), before, Z, false), false);
  assert.equal(movedHere(task({ do_date: "2030-03-09" }), before, Z, false), true);
});
test("a day the client can see stays when the task is dragged", () => {
  const t = task({ do_date: null, due_date: "2030-03-05T12:00:00Z", portal_visible: true }), before = lineOf({ summary: t.title, start: { date: "2030-03-05" }, end: { date: "2030-03-06" } });
  assert.deepEqual(taskNews(t, { summary: t.title, start: { date: "2030-03-08" }, end: { date: "2030-03-09" } }, before, Z, false)!.patch, { do_date: "2030-03-08" });
});
test("tasks go around meetings", () => {
  const at = (c: string) => moment("2030-03-04", c, Z).getTime(), list = [{ id: "a", key: "A", title: "a", hours: 1 }, { id: "b", key: "B", title: "b", hours: 2 }];
  const { fits, left } = fitDay(list, [{ from: at("11:00"), to: at("12:00") }], at("10:00"), at("13:00"));
  assert.deepEqual([fits.length, left.length], [0, 2]);
  const more = fitDay(list, [{ from: at("11:00"), to: at("12:00") }], at("10:00"), at("16:00"));
  assert.deepEqual(more.fits.map((f) => [f.id, Date.parse(f.from)]), [["a", at("12:15")], ["b", at("13:15")]]);
});
test("event names suit Google", () => assert.match(eventId("task", "x"), /^[0-9a-v]{5,1024}$/));
test("one line for one meeting, and overlaps are seen", () => {
  const mail: any = { id: "m", title: "Review", state: "booked", all_day: false, starts_at: new Date(Date.now() + 36e5).toISOString(), ends_at: new Date(Date.now() + 72e5).toISOString(), link: null };
  const e: any = { id: "e", title: "review", from: mail.starts_at, to: mail.ends_at, all_day: false, link: "", place: "", url: "" }, f = { ...e, id: "f", title: "Dentist" };
  const l = withGoogle([mail], [e, f]);
  assert.equal(l.length, 2); assert.equal(clashes(l).length, 1);
});
test("only addresses out on the internet", () => {
  assert.equal(goodUrl("https://mcp.pretend.dev/mcp"), "https://mcp.pretend.dev/mcp");
  for (const bad of ["http://a.dev", "https://localhost/mcp", "https://10.0.0.1", "https://[::1]/", "https://a:b@c.dev", "https://x.internal/mcp"]) assert.throws(() => goodUrl(bad));
});

test("the switch that is opened belongs to the app's own project", async () => {
  const { turnOn } = await import("./google.js");
  assert.equal(turnOn("123456789012-abc.apps.example")?.url, "https://console.cloud.google.com/apis/library/calendar-json.googleapis.com?project=123456789012");
  assert.equal(turnOn("x"), null);
});

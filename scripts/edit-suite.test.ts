import assert from "node:assert/strict";
import test from "node:test";
import { No, STAGES, hindrance, needs, newCode, readPlan, readUsage, slugOf, stepsAfter } from "../server/editSuite/jobs";
import { freshOf, itemsOf, open, saying } from "../server/editSuite/media";
import { catsOf, GROUPS, groupOf, pathOf } from "../src/studio-os/editSuite/groups";
import { meant, ID, plain } from "../server/editSuite/folders";
import { readSrt } from "../server/editSuite/routes";
import { EDIT_SUITE } from "../server/mysql/ddl";
import { clock, size, STEPS } from "../src/studio-os/editSuite/data";

test("a Mac takes a job only with room for three times the footage and 10 GB more, and its editor ready", () => {
  const job = { editor: "codex", source_bytes: 1e9 }, ais = { codex: "ready", claude: "needs_sign_in" };
  assert.equal(needs(1e9), 13e9);
  assert.equal(hindrance(job, { ais, free_bytes: 13e9 }), "");
  assert.match(hindrance(job, { ais, free_bytes: 12.9e9 }), /needs 13\.0 GB free.*has 12\.9 GB/);
  assert.match(hindrance({ ...job, editor: "claude" }, { ais, free_bytes: 99e9 }), /sign-in/);
  assert.match(hindrance({ ...job, editor: "muse" }, { ais, free_bytes: 99e9 }), /not ready/);
});

test("steps keep their first beginning, and close when the next one starts", () => {
  let s = stepsAfter({}, null, "files", "1");
  s = stepsAfter(s, "files", "footage", "2");
  assert.deepEqual(s, { files: { from: "1", to: "2" }, footage: { from: "2" } });
  assert.equal(stepsAfter(s, "footage", "footage", "3"), s);
  assert.equal(stepsAfter(s, "footage", "files", "4").files?.from, "1");
});

test("a plan is read only when its scenes are in order, named and inside the length", () => {
  const ok = { durationSeconds: 60, scenes: [{ at: 0, title: " Open \n here " }, { at: 20, title: "Middle" }] };
  assert.deepEqual(readPlan(ok), { durationSeconds: 60, scenes: [{ at: 0, title: "Open here" }, { at: 20, title: "Middle" }], notes: "" });
  for (const bad of [null, {}, { ...ok, durationSeconds: 0 }, { ...ok, scenes: [] }, { ...ok, scenes: [{ at: 60, title: "Late" }] }, { ...ok, scenes: [{ at: 1, title: "" }] }, { ...ok, scenes: [...ok.scenes].reverse() }]) assert.equal(readPlan(bad), null);
});

test("subtitles are read with their times, and broken blocks are left out", () => {
  const srt = "\uFEFF1\r\n00:00:01,500 --> 00:00:03,000\r\n<i>First</i>\r\nline\r\n\r\nbroken\r\n\r\n2\n01:00:00,000 --> 01:00:01,250\nSecond\n";
  assert.deepEqual(readSrt(srt), [{ from: 1.5, to: 3, words: "First line" }, { from: 3600, to: 3601.25, words: "Second" }]);
});

test("names cannot leave their folder, and ids cannot carry anything else", () => {
  assert.equal(plain("../a/b\\c\n"), ".. a b c");
  assert.equal(slugOf("Épisode 1: / the & start"), "E-pisode-1-the-start");
  assert.equal(slugOf("///"), "edit");
  assert.ok(ID.test("abc_DEF-123"));
  for (const bad of ["a' or 'b", "../../x", "abc", "abcde?x=1"]) assert.ok(!ID.test(bad));
});

test("every pairing code is new and ten letters long", () => {
  const all = new Set(Array.from({ length: 200 }, newCode));
  assert.equal(all.size, 200);
  for (const c of all) assert.match(c, /^[A-Z2-9]{10}$/);
});

test("the tables are the Edit Suite's own, and the screen names every step", () => {
  assert.ok(Object.keys(EDIT_SUITE).length === 9 && Object.keys(EDIT_SUITE).every((t) => t.startsWith("studio_edit_")));
  assert.deepEqual(STEPS.flatMap((s) => s.ids), Object.keys(STAGES));
  assert.equal(clock(182.2), "3:02");
  assert.equal(size(426e6), "426 MB");
});

test("the owner reads why an editor cannot edit yet", () => {
  const say = (state?: string) => hindrance({ editor: "claude", source_bytes: 0 }, { ais: state ? { claude: state } : {}, free_bytes: 99e9 });
  assert.equal(say("ready"), "");
  assert.equal(say("needs_sign_in"), "Claude needs a sign-in on the Mac");
  assert.equal(say("not_supported_yet"), "Claude is not added on the Mac yet");
  assert.equal(say("not_installed"), "Claude is not installed on the Mac");
  assert.equal(say(), "Claude is not ready on the Mac");
});

test("Claude's usage is kept within its bounds, and odd values are left out", () => {
  const now = Date.parse("2026-12-27T10:00:00Z"), at = "2026-12-27T09:59:00.000Z", read = (x: any) => readUsage(x, now);
  assert.deepEqual(read({ fiveHour: { usedPercent: 37.26, resetsAt: "2026-12-27T12:00:00Z" }, week: { usedPercent: 140, resetsAt: null }, at }), { fiveHour: { usedPercent: 37.3, resetsAt: "2026-12-27T12:00:00.000Z" }, week: { usedPercent: 100, resetsAt: null }, at });
  assert.deepEqual(read({ week: { usedPercent: -4, resetsAt: "2031-01-01T00:00:00Z" }, at }), { week: { usedPercent: 0, resetsAt: null }, at });
  assert.equal(read({ week: { usedPercent: 5, resetsAt: null }, at: "2030-01-01T00:00:00Z" })?.at, new Date(now).toISOString());
  for (const x of [null, undefined, {}, "x", { at }, { fiveHour: { usedPercent: "40" }, at }, { fiveHour: { usedPercent: NaN }, at }, { fiveHour: { usedPercent: 4 }, at: "soon" }]) assert.equal(read(x), null);
});

test("Workspace media is grouped by its words, and named once each", () => {
  assert.deepEqual(["Hero portrait", "Old street plate", "Brass lamp prop", "Wide shot", "Colour study"].map((title) => groupOf({ title }, false)), ["Characters", "Locations", "Props", "Master frames", "Misc"]);
  assert.deepEqual([pathOf(groupOf({ title: "Hero portrait" }, true)), pathOf("Props")], [["Videos"], ["Images", "Props"]]);
  const url = (n: number, end = "png") => `https://files.example.com/${n}.${end}`;
  const items = itemsOf([
    { code: "A-1", title: "Old street", kind: "image", tags: ["location"], episode: 2, status: "approved", results: [{ url: url(1), label: "Take 1" }, { url: url(2), label: "Take 1" }, { url: url(1) }, { url: "javascript:x" }, { url: "" }] },
    { code: "A-2", title: "Walk", kind: "video", tags: "[]", episode: null, status: "draft", results: JSON.stringify([{ url: url(3, "mp4") }, { url: url(4), label: "@CHAR_Elder_01" }]) },
    { code: "A-3", title: "Nothing yet", kind: "image", results: null },
  ], [{ name: "Teacher", kind: "character", episodes: [3], status: "approved", source_prompt_id: null, url: url(5) }, { name: "Twin", kind: "prop", source_prompt_id: "p", url: url(6) }]);
  assert.deepEqual(items.map((i) => [i.name, i.episode, i.group, i.approved]), [["A-1 Old street Take 1", 2, "Locations", true], ["A-1 Old street Take 1 (2)", 2, "Locations", true], ["A-2 Walk take 1", 0, "Videos", false], ["A-2 CHAR_Elder_01", 0, "Characters", false], ["Teacher", 3, "Characters", true]]);
});

test("files are never taken from inside the server's own network", async () => {
  for (const u of ["https://127.0.0.1/a.png", "https://10.0.0.8/a.png", "https://localhost/a.png", "https://[::1]/a.png", "file:///etc/passwd", "http://example.com/a.png"]) await assert.rejects(open(u), No, u);
});

test("a full or signed-out Drive stops at once, a busy one is tried again", () => {
  assert.deepEqual(saying(Object.assign(new Error("The user's Drive storage quota has been exceeded."), { status: 403 })), { text: "Google Drive is full. Free some space, then try again.", final: true });
  assert.equal(saying(Object.assign(new Error("x"), { status: 409 })).final, true);
  assert.equal(saying(Object.assign(new Error("User Rate Limit Exceeded"), { status: 403 })).final, false);
  assert.equal(saying(new Error("socket hang up")).final, false);
});

test("a file's Drive folder is the Category Workspace shows for its prompt", () => {
  const at = (title: string, tags: string[] = [], label = "") => groupOf({ title, tags, label }, false);
  assert.deepEqual([at("Elder character sheet"), at("Mood board, act two"), at("Temple interior"), at("Hero walks in", ["location"]), at("Night", ["char_sheet", "character"]), at("Night", [], "@LOC_Bridge")], ["Character sheets", "Reference sheets", "Locations", "Locations", "Characters", "Locations"]);
  const names: Record<string, string> = { character: "Characters", charsheet: "Character sheets", location: "Locations", props: "Props", refsheet: "Reference sheets" };
  for (const title of ["Portrait of the elder", "Model sheet, girl", "River background", "Object on the table", "Style sheet"]) for (const tags of [[], ["props"], ["environment"]]) assert.ok(catsOf({ title, tags, kind: "image" }).map((c) => names[c]).includes(at(title, tags)), `${title} ${tags}`);
  assert.equal(new Set(GROUPS).size, GROUPS.length);
});

test("auto save takes only what is new, and never a file that is saved already", () => {
  const p = (at: string | undefined, n: number) => ({ url: `https://files.example.com/${n}.png`, at }), since = Date.parse("2026-12-27T10:00:00Z");
  const items = itemsOf([{ code: "A-1", title: "Lamp", kind: "image", results: [p("2026-12-27T09:59:59Z", 1), p("2026-12-27T10:00:00Z", 2), p(undefined, 3), p("2026-12-28T00:00:00Z", 4)] }]);
  const fresh = freshOf(items, since, new Set());
  assert.deepEqual(fresh.map((i) => i.url.slice(-5)), ["2.png", "4.png"]);
  assert.equal(freshOf(items, since, new Set(["x"])).length, 2);
});

test("folders that are in Drive already are found by what they mean, and never guessed", () => {
  const at = (name: string, there: string[], also?: string[]) => meant(there.map((n) => ({ id: n, name: n })), name, also)?.id;
  assert.equal(at("Episode 01", ["Ep 10", "EP-1", "Episode 11"]), "EP-1");
  assert.equal(at("Episode 01", ["E01 The river", "Episode 2"]), "E01 The river");
  assert.equal(at("Episode 01", ["Ep 1 old", "Ep 1 new"]), undefined);
  assert.equal(at("Episode 01", ["Ep 1 old", "ep1"]), "ep1");
  assert.deepEqual([at("Characters", ["02_character", "Character sheets"]), at("Character sheets", ["Characters"]), at("Misc", ["Other images"]), at("Videos", ["Clips", "Video"]), at("01 Raw", ["Raw footage"])], ["02_character", undefined, "Other images", undefined, "Raw footage"]);
  assert.deepEqual([at("7 Days", ["9 Days"]), at("River stories", ["RIVER_STORIES"]), at("River stories, part 2", ["River stories"]), at("River stories, part 2", ["River stories"], ["River stories"])], [undefined, "RIVER_STORIES", undefined, "River stories"]);
});

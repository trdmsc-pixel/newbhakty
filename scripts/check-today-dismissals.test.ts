import assert from "node:assert/strict";
import test from "node:test";
import { activityDismissalKey, activityLocalDay, readActivityDismissals, setActivityDismissed, splitTodayActivity } from "../src/studio-os/components/todayActivityDismissals";

const day = "2026-12-07";
const first = { id: "message:a", summary: "same-looking message" };
const second = { id: "message:b", summary: "same-looking message" };

test("dismiss and restore affect one stable item; source entries are unchanged", () => {
  const items = Object.freeze([Object.freeze(first), Object.freeze(second)]);
  const saved = setActivityDismissed(readActivityDismissals(null, day), first.id, true);
  assert.deepEqual(splitTodayActivity(items, saved.ids), { visible: [second], dismissed: [first] });
  const reloaded = readActivityDismissals(JSON.stringify(saved), day);
  assert.deepEqual(splitTodayActivity([second, first], reloaded.ids).visible, [second]);
  assert.deepEqual(splitTodayActivity(items, setActivityDismissed(saved, first.id, false).ids).visible, items);
});

test("refresh preserves daily state; midnight, invalid state and other owners are isolated", () => {
  assert.equal(activityLocalDay(new Date(2026, 11, 7, 23, 59)), day);
  assert.notEqual(activityDismissalKey("owner-a"), activityDismissalKey("owner-b"));
  const stored = JSON.stringify({ day, ids: ["message:a", null, "message:a", ""] });
  assert.deepEqual(readActivityDismissals(stored, day).ids, ["message:a"]);
  assert.deepEqual(readActivityDismissals(stored, "2026-12-08").ids, []);
  assert.deepEqual(readActivityDismissals("not JSON", day).ids, []);
});

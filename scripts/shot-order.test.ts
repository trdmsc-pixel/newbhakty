import assert from "node:assert/strict";
import test from "node:test";
import { groupShots, nextForYou, shotNeeds, type ShotIn } from "../src/studio-os/lib/shotOrder";

const S = (id: string, state: ShotIn["state"], takes = 0, fixWaiting = false): ShotIn => ({ id, state, takes, fixWaiting });
const list = [S("a", "approved", 2), S("b", "draft"), S("c", "generated", 3), S("d", "ready"), S("e", "failed"), S("f", "processing", 1), S("g", "ready", 0, true)];

test("shots are grouped by what they need, and what waits on the owner comes first", () => {
  const g = groupShots(list);
  assert.deepEqual(g.map((x) => x.id), ["you", "running", "ready", "draft", "approved"]);
  assert.deepEqual(g[0].shots.map((x) => x.id), ["g", "e", "c"]);
  assert.equal(g.flatMap((x) => x.shots).length, list.length);
  assert.equal(g[0].shots[2].index, 2); // still its own place in the list
});
test("empty groups are left out", () => assert.deepEqual(groupShots([S("a", "ready")]).map((x) => x.id), ["ready"]));
test("next goes round and never returns the open shot", () => {
  const g = groupShots(list);
  assert.equal(nextForYou(g, null)?.id, "g");
  assert.equal(nextForYou(g, "g")?.id, "e");
  assert.equal(nextForYou(g, "c")?.id, "g");
  assert.equal(nextForYou(g, "d")?.id, "g");
  assert.equal(nextForYou(groupShots([S("x", "generated", 1)]), "x"), null);
  assert.equal(nextForYou([], "x"), null);
});
test("the reason counts takes", () => {
  assert.equal(shotNeeds(S("a", "generated", 3)).reason, "Pick from 3 takes");
  assert.equal(shotNeeds(S("a", "generated", 1)).reason, "Check 1 take");
  assert.equal(shotNeeds(S("a", "approved", 1)).reason, "1 take");
});

import test from "node:test";
import assert from "node:assert/strict";
import { workCategoryOptions, toggleWorkCategory, mergeWorkOrdering } from "../src/admin/workCatalogue";
import { groupMedia, mediaIdentity, mediaUsage, matchesMedia } from "../src/admin/mediaCatalogue";

const first = { id: "a", name: "Poster", url: "/api/media/abc.webp", type: "image" as const };
test("collapse aliases without collapsing unrelated or differently signed remote links", () => {
  assert.equal(mediaIdentity("https://thechantingstudio.in/api/media/abc.webp?v=2"), first.url);
  const aliases = [{ ...first, id: "b", name: "New poster", url: "https://www.thechantingstudio.in/api/media/abc.webp" },
    { ...first, id: "c", url: "https://cdn.example.com/x.webp?token=x" },
    { ...first, id: "d", url: "https://cdn.example.com/x.webp?token=y" }];
  const groups = groupMedia([first,...aliases]);
  assert.equal(groups.length, 3);
  assert.equal(groups[0].aliases[0].id, "b");
  assert.ok(matchesMedia(groups[0], "new poster"));
});
test("index media stored in nested site settings and do not match partial paths", () => {
  const index = mediaUsage({ hero: first.url, gallery: JSON.stringify([{ poster: "https://thechantingstudio.in/api/media/abc.webp?v=3" }]),
    different: "/api/media/abc.webp.bak" }, [], [], []);
  assert.deepEqual([...index.get(first.url)!], ["Site setting: hero", "Site setting: gallery"]);
});
test("preserve work IDs when applying filtered ordering", () => {
  const p = { id: "p" }, q = { id: "q" }, r = { id: "r" };
  assert.deepEqual(mergeWorkOrdering([p,q,r],[r,p]), [r,q,p]);
});
test("retain legacy categories and configured category values when toggling", () => {
  const list = workCategoryOptions('[{"value":"launch","label":"Launch films"},{"value":"all","label":"All"}]', "Old Custom");
  assert.ok(list.some((x) => x.value === "launch"));
  assert.ok(list.some((x) => x.value === "old custom"));
  assert.equal(toggleWorkCategory("Old Custom, Music","music"), "Old Custom");
  assert.equal(toggleWorkCategory("Old Custom","epics"), "Old Custom, epics");
  assert.ok(!list.some((x) => x.value === "all"));
});

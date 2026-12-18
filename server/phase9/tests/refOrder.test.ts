import assert from "node:assert/strict";
import test from "node:test";
import { reorderRefs, remapMentions } from "../../../src/studio-os/prompts/models.js";

test("dragging a reference renumbers by position and rewrites prompt mentions", () => {
  const refs = [{ key: "image1", type: "image", url: "a" }, { key: "video1", type: "video", url: "v" }, { key: "image2", type: "image", url: "b" }, { key: "image3", type: "image", url: "c" }] as any;
  const { refs: out, map } = reorderRefs(refs, 3, 0); // c to the front
  assert.deepEqual(out.map((r: any) => `${r.key}=${r.url}`), ["image1=c", "image2=a", "video1=v", "image3=b"]);
  assert.deepEqual(map, { image3: "image1", image1: "image2", image2: "image3" });
  assert.equal(remapMentions("@image1 walks to @image3, past @image2 and @video1. @image10 stays.", map), "@image2 walks to @image1, past @image3 and @video1. @image10 stays.");
});

import assert from "node:assert/strict";
import test from "node:test";
import { higgsfieldPayload } from "../src/studio-os/prompts/models.js";
import { catalogCalls, readPagedModelCatalog } from "../server/phase9/mcpModels.js";

const payload = (p: object) => ({ structuredContent: p });

test("Studio OS's Higgsfield explore schema makes distinct list calls", () => {
  assert.deepEqual(catalogCalls({
    inputSchema: { required: ["action"], properties: {
      action: { enum: ["list", "search", "get"] },
      type: { enum: ["image", "video", "audio", "3d"] },
      after: { type: "string" },
    } },
  }), [{ action: "list", type: "video" }, { action: "list", type: "image" }]);
});

test("imports a model on the second page with its actual duration and aspect", async () => {
  const args = { action: "list", type: "video" };
  const calls: unknown[] = [];
  const result = await readPagedModelCatalog(async (page) => {
    calls.push(page);
    return !page.after
      ? payload({ items: [{ id: "existing-model", name: "Existing", output_type: "video" }], next_page_token: "next", has_more: true })
      : { content: [{ type: "text", text: JSON.stringify({
        items: [{ id: "provider-happywan-fixture", name: "HappyWan", output_type: "video",
          aspect_ratios: ["21:9", "16:9"],
          parameters: [{ name: "duration", min: 2, max: 45 }, { name: "resolution", options: ["720p", "1080p"] }],
          medias: [{ name: "medias", roles: ["start_image", "end_image", "image_references", "video_references", "audio_references"],
            description: "Media roles: start_image — First frame. | image_references — Reference images (max 50). | video_references — Up to 10 videos. (array, max 10) | audio_references — Up to 10 audio clips. (array, max 10)" }] }], has_more: false,
      }) }] };
  }, args, "video", "Higgsfield");
  assert.deepEqual(calls, [args, { ...args, after: "next" }]);
  assert.equal(result.complete, true);
  const model = result.models.find((m) => m.label === "HappyWan");
  assert.equal(model?.kind, "video");
  assert.equal(model?.duration_max, 45);
  assert.deepEqual(model?.aspect_ratios, ["21:9", "16:9"]);
  assert.deepEqual(model?.resolutions, ["720p", "1080p"]);
  assert.deepEqual(model?.limits, { image: 50, video: 10, audio: 10 });
  assert.equal(model?.frames, true);
});

test("partial scans retain collected rows and are not marked exhaustive", async () => {
  const r = await readPagedModelCatalog(async (page) => page.after
    ? { isError: true }
    : payload({ items: [{ id: "existing-model", name: "Existing" }], next_page_token: "next" }), {}, "video", "Higgsfield");
  assert.equal(r.complete, false);
  assert.equal(r.models.length, 1);
  const loop = await readPagedModelCatalog(async () => payload({ items: [], next_page_token: "same" }), {}, "video", "Higgsfield");
  assert.equal(loop.complete, false);
});

test("45 seconds reaches the API unchanged for a live catalog model", () => {
  const payload = higgsfieldPayload({ prompt: "Test", kind: "video",
    settings: { model: "happy_wan", duration: "45s", aspect: "21:9" },
  }).params;
  assert.equal(payload.model, "happy_wan");
  assert.equal(payload.duration, 45);
  assert.equal(payload.aspect_ratio, "21:9");
  assert.equal(higgsfieldPayload({ prompt: "Test", kind: "video",
    settings: { model: "seedance-2.5", duration: "45s" },
  }).params.duration, 30);
});

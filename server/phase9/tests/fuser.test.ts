import assert from "node:assert/strict";
import test from "node:test";
import { fuserModelsFrom, fuserBalance, fuserSpent, isFuser } from "../fuser.js";

const wrap = (o: any) => ({ structuredContent: o, content: [{ type: "text", text: JSON.stringify(o) }] });

test("Fuser node types become models; their input sockets never do", () => {
  const out = wrap({ recommended: [
    { type: "KlingVideoNode", label: "Kling 3", category: "video", goodAt: "cinematic motion", inputs: [{ id: "prompt", description: "Generation prompt." }, { id: "duration", options: [5, 10] }, { id: "resolution", options: ["720p", "1080p"] }], output: "video", pricePerSecond: 8 },
    { type: "NanoBananaImageNode", name: "Nano Banana 3", category: "image", inputs: [{ id: "aspect_ratio", options: ["1:1", "16:9"] }], price: 4 },
    { type: "TextNode", label: "Text", inputs: [{ id: "text" }] },
    { type: "ElevenLabsSpeechNode", category: "audio", inputs: [{ id: "voice" }] },
  ] });
  const ms = fuserModelsFrom(out, null, "Fuser");
  assert.deepEqual(ms.map((m) => m.model_id).sort(), ["KlingVideoNode", "NanoBananaImageNode"]);
  const k = ms.find((m) => m.model_id === "KlingVideoNode")!;
  assert.equal(k.kind, "video"); assert.deepEqual(k.duration_options, [5, 10]); assert.deepEqual(k.resolutions, ["720p", "1080p"]); assert.deepEqual(k.credits_per_second, { default: 8 });
  assert.deepEqual(ms.find((m) => m.model_id === "NanoBananaImageNode")!.credits_per_second, { run: 4 });
  // the old mistake: socket objects alone are not models
  assert.equal(fuserModelsFrom(wrap({ inputs: [{ id: "prompt", label: "Prompt", description: "x" }, { id: "duration", label: "Duration" }] }), "video", "Fuser").length, 0);
});

test("Fuser text listings parse too", () => {
  const ms = fuserModelsFrom({ content: [{ type: "text", text: "- Wan3VideoNode (Wan 3): fast drafts, from 12 credits\n- TextNode: notes" }] }, "video", "Fuser");
  assert.equal(ms.length, 1); assert.equal(ms[0].label, "Wan 3"); assert.deepEqual(ms[0].credits_per_second, { run: 12 });
});

test("Fuser balance prefers personal credits; spent reads charge totals", () => {
  assert.equal(fuserBalance(wrap({ user: { credits: 1200 }, workspaces: [{ workspaceId: "w", role: "owner", credits: 99 }] })), 1200);
  assert.equal(fuserSpent(wrap({ chargeTotals: { total: 340 } })), 340);
  assert.ok(isFuser({ url: "https://mcp.fuser.studio/mcp" }));
});

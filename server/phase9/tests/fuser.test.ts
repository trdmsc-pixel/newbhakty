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

test("live Fuser catalog shapes preserve Muse's exact node id, references and settings", () => {
  const brief = wrap({ available: [
    {type:"FalMuseVideoNode",category:"video",purpose:"Muse Video: Muse Video 2 is Meta's video model",fromCredits:881.7},
    {type:"FalSeedance2Node",category:"video",purpose:"Seedance 2 — cinematic clips",fromCredits:774.9},
  ], nodeTypes:[] });
  const bs = fuserModelsFrom(brief,"video","Fuser");
  assert.equal(bs.length,2);
  assert.equal(bs[0].label,"Muse Video 2.0");
  assert.match(bs[1].notes || "",/Not yet executable/);
  const ds = fuserModelsFrom(wrap({nodeTypes:[{type:"FalMuseVideoNode",category:"video",purpose:"Muse Video",inputs:[
    {id:"prompt",kind:"text",required:true},{id:"referenceImages",kind:"image",multiple:true,max:20},
    {id:"referenceAudio",kind:"media",multiple:true,max:5},{id:"videos",kind:"video",multiple:true,max:5},
    {id:"image",kind:"image"},{id:"duration",kind:"number",min:4,max:30},
    {id:"aspect_ratio",kind:"enum",values:["auto","21:9","16:9"]}],
    prices:[{variant:"generate",credits:881.7,settings:"4s"},{variant:"edit",credits:1983.8,settings:"4s"}]
  }]}),null,"Fuser");
  assert.deepEqual(ds[0].limits,{image:20,video:5,audio:5});
  assert.deepEqual(ds[0].resolutions,["720p"]);
  assert.deepEqual(ds[0].aspect_ratios,["auto","21:9","16:9"]);
  assert.equal(ds[0].duration_min,4); assert.equal(ds[0].duration_max,30);
  assert.equal(ds[0].credits_per_second?.default,220.425);
});

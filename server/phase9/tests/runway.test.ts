import assert from "node:assert/strict";
import test from "node:test";
import { clipSeconds, runwayArgs, runwayFromCatalog, runwayLive, runwayRefWarnings } from "../runway.js";
import { estimateFrom } from "../mcpModels.js";
import { nodeLabel } from "../fuserRun.js";

const base = { tool: "generate_video", modality: "video", operations: ["generate"], availability: "available" };
const muse = { ...base, id: "muse-video-2", name: "Muse Video 2", prices: [{ operation: "generate", credits: 8, per: "second", minimumCredits: 32 }],
  settings: { duration: { min: 4, max: 30 }, ratio: { values: ["21:9", "16:9"] }, resolution: { values: ["720p"] }, generateAudio: "always_on", referenceImages: { max: 20 }, referenceVideos: { max: 5, requiresDurationSeconds: true } } };
const veo = { ...base, id: "veo-3.1", name: "Veo 3.1", prices: [{ operation: "generate", credits: 40, minimumCredits: 40, rates: [{ credits: 20, audio: false }, { credits: 40, audio: true }] }],
  settings: { duration: { values: [4, 6, 8] }, ratio: { values: ["16:9", "9:16"] }, resolution: { values: ["720p", "1080p"] }, startFrame: true, endFrame: true } };
const turbo = { ...base, id: "gen-4-turbo", name: "Gen-4 Turbo", prices: [{ operation: "generate", credits: 5, minimumCredits: 10 }], settings: { duration: { min: 2, max: 10 }, ratio: { values: ["16:9"] }, startFrame: true } };
const hailuo = { ...base, id: "hailuo-3", name: "MiniMax H3", prices: [{ operation: "generate", credits: 15, rates: [{ credits: 10, resolution: "768p" }, { credits: 15, resolution: "2K" }] }],
  settings: { duration: { min: 5, max: 15 }, ratio: { values: ["adaptive", "16:9"] }, resolution: { values: ["720p", "1080p"] }, startFrame: true, endFrame: true, referenceImages: { max: 9 } } };
const gpt = { ...base, id: "gpt-image-2.6-flare", name: "GPT Image 2.6 Flare", modality: "image", tool: "generate_image",
  prices: [{ operation: "generate", credits: 19, rates: [{ credits: 5, resolution: "1K", quality: "low" }, { credits: 11, resolution: "1K", quality: "high" }, { credits: 19, resolution: "4K", quality: "high" }, { credits: 2, quality: "low (GIF)" }] }],
  settings: { ratio: { values: ["1:1"] }, imageSize: { values: ["1K", "4K"] }, referenceImages: { max: 16 } } };
const layers = { ...gpt, id: "seedream-5.5-layers", operations: ["edit"] };
const gone = { ...veo, id: "gen-3", availability: "unavailable" };
const all = [muse, veo, turbo, hailuo, gpt, layers, gone];
const wrap = (o: any) => ({ content: [{ type: "text", text: JSON.stringify(o) }] });
const call = async (tool: string, a: any) => tool === "list_models"
  ? wrap({ availabilityKnown: true, models: all.filter((m) => m.modality === a.modality).map(({ settings, ...m }: any) => m) })
  : wrap({ model: all.find((m) => m.id === a.model) });
const img = (n: number, role?: any) => ({ key: "image" + n, type: "image" as const, url: `https://example.com/${n}.png`, role });

test("every runnable Runway model is read with its own settings", async () => {
  const { models, errors } = await runwayLive(call);
  assert.deepEqual(errors, []);
  assert.deepEqual(models.map((m) => m.model_id), ["muse-video-2", "veo-3.1", "gen-4-turbo", "hailuo-3", "gpt-image-2.6-flare"]);
  const [m, v, t, h, g] = models;
  assert.deepEqual([m.duration_min, m.duration_max, m.limits.image, m.limits.video, m.frames, m.clip_seconds], [4, 30, 20, 5, false, true]);
  assert.deepEqual([v.duration_options, v.limits.image, v.frames, v.end, v.refs], [[4, 6, 8], 2, true, true, false]);
  assert.equal(v.credits_per_second.default, 40);
  assert.deepEqual([t.resolutions, t.limits.image], [[], 1]);
  assert.deepEqual(h.aspect_ratios, ["16:9"]);
  assert.deepEqual([h.credits_per_second["720p"], h.credits_per_second["1080p"]], [10, 15]);
  assert.deepEqual(g.credits_per_second, { "1K": 11, "4K": 19 });
});
test("a model that doesn't answer is reported and the rest still arrive", async () => {
  const { models, errors } = await runwayLive(async (t, a) => { if (a.model === "veo-3.1") throw new Error("busy"); return call(t, a); });
  assert.equal(models.length, 4);
  assert.match(errors.join(), /get_model\(veo-3\.1\): busy/);
});
test("settings a model doesn't have are left out; too many references are refused", () => {
  const t = runwayFromCatalog(turbo), a = runwayArgs("video", { prompt: "x", settings: { model: "gen-4-turbo", resolution: "720p", aspect: "16:9", duration: "5s" } }, [img(1)], t);
  assert.equal("resolution" in a, false);
  assert.deepEqual([a.ratio, a.duration, a.startFrame], ["16:9", 5, { url: "https://example.com/1.png" }]);
  assert.equal(runwayRefWarnings(t, [img(1), img(2)], "video").length, 1);
  const clip = runwayArgs("video", { prompt: "x", settings: { model: "muse-video-2" } }, [{ key: "video1", type: "video", url: "https://example.com/a.mp4" }], runwayFromCatalog(muse), { video1: 6.5 });
  assert.deepEqual(clip.referenceVideos, [{ url: "https://example.com/a.mp4", durationSeconds: 6.5 }]);
});
test("the price uses the live rate and the least a run costs", () => {
  const q = (m: any, s: any) => estimateFrom({ srv: { name: "Runway", url: "https://mcp.runwayml.com" }, tools: [], acc: null, rows: [], body: { kind: "video", settings: { model: m.id, ...s } }, runway: runwayFromCatalog(m) }).credits;
  assert.equal(q(muse, { duration: "20s", resolution: "720p" }), 160);
  assert.equal(q(turbo, { duration: "1s" }), 10);
});
test("clip length comes from the movie header", () => {
  const b = Buffer.alloc(60); b.write("mvhd", 10, "latin1"); b.writeUInt32BE(1000, 26); b.writeUInt32BE(6500, 30);
  assert.equal(clipSeconds(b), 6.5);
  assert.equal(clipSeconds(Buffer.from("nothing")), null);
});
test("a Fuser node name never passes 60 characters", () => {
  const long = nodeLabel("Image 1 · Episode nine · over-the-neck shawl continuity sheet, front and back");
  assert.ok(long.length <= 60 && long.endsWith("…"));
  assert.equal(nodeLabel("Image 1"), "Image 1");
});

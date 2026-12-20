/** Model dropdown search in the Edit Prompt form (image and video lists). Pure — no browser. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { filterOptions, moveHighlight } from "../../../src/studio-os/components/selectSearch.ts";
import { specFromRow, type McpModelRow } from "../../../src/studio-os/prompts/models.ts";

const HF = "hf-server", PV = "pv-server";
const row = (server_id: string, model_id: string, label: string, kind: "image" | "video"): McpModelRow =>
  ({ server_id, model_id, label, kind, enabled: true, position: 0, resolutions: null, aspect_ratios: null, duration_min: null, duration_max: null, limits: {} } as unknown as McpModelRow);
const rows: McpModelRow[] = [
  row(HF, "seedance-2-0", "Seedance 2.0", "video"),
  row(HF, "kling-3-0", "Kling 3.0", "video"),
  row(HF, "veo-3-1", "Google Veo 3.1", "video"),
  row(HF, "nano-banana-pro", "Nano Banana Pro", "image"),
  row(HF, "seedream-5-5", "Seedream 5.5", "image"),
  row(HF, "gpt_image_2_6", "GPT Image 2", "image"),
  row(PV, "v6", "PixVerse V6", "video"),
];
/** The options the composer gives the Model dropdown: only the chosen connector's models of the prompt's type. */
const optionsFor = (server: string, kind: "image" | "video") =>
  rows.filter((r) => r.server_id === server && r.kind === kind).map((r) => specFromRow(r, "Higgsfield"))
    .map((m) => ({ value: m.id, text: `${m.label} · from 12 cr/s`, search: `${m.label} ${m.id}` }));
const ids = (o: { opt: { value: string } }[]) => o.map((x) => x.opt.value);

test("video list: filters by display name, case-insensitively", () => {
  assert.deepEqual(ids(filterOptions(optionsFor(HF, "video"), "KLING")), ["kling-3-0"]);
  assert.deepEqual(ids(filterOptions(optionsFor(HF, "video"), "veo")), ["veo-3-1"]);
});

test("image list: filters by model id, with or without separators", () => {
  assert.deepEqual(ids(filterOptions(optionsFor(HF, "image"), "gpt_image")), ["gpt_image_2_6"]);
  assert.deepEqual(ids(filterOptions(optionsFor(HF, "image"), "nano-banana")), ["nano-banana-pro"]);
  assert.deepEqual(ids(filterOptions(optionsFor(HF, "image"), "seedream 5")), ["seedream-5-5"]);
});

test("only the selected connector's models of the selected type are searched", () => {
  assert.deepEqual(ids(filterOptions(optionsFor(HF, "image"), "seedance")), [], "a video model never shows in the image list");
  assert.deepEqual(ids(filterOptions(optionsFor(HF, "video"), "pixverse")), [], "another connector's model never shows");
  assert.deepEqual(ids(filterOptions(optionsFor(PV, "video"), "pixverse")), ["v6"]);
});

test("price text in the label is not searched; empty query lists everything in order", () => {
  assert.deepEqual(ids(filterOptions(optionsFor(HF, "video"), "12 cr")), []);
  assert.deepEqual(ids(filterOptions(optionsFor(HF, "video"), "  ")), ["seedance-2-0", "kling-3-0", "veo-3-1"]);
});

test("no match → empty list (the dropdown shows “No models found”); indexes point into the full list", () => {
  assert.equal(filterOptions(optionsFor(HF, "video"), "zzz").length, 0);
  const r = filterOptions(optionsFor(HF, "video"), "veo");
  assert.equal(r[0].index, 2);
});

test("arrow keys wrap over the filtered rows and do nothing on an empty list", () => {
  assert.equal(moveHighlight(0, 3, 1), 1);
  assert.equal(moveHighlight(2, 3, 1), 0);
  assert.equal(moveHighlight(0, 3, -1), 2);
  assert.equal(moveHighlight(5, 2, 1), 0, "a highlight left over from a longer list resets");
  assert.equal(moveHighlight(0, 0, 1), -1);
});

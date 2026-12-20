import assert from "node:assert/strict";
import test from "node:test";
import { formatResultSpec, measuredResultSpec, normalizedModelLabel, resolveResultSpec } from "../src/studio-os/prompts/resultSpec";

test("selected result wins per field, followed by original media, matched run, then prompt", () => {
  const result = { aspect: "21:9", resolution: "1080p" };
  const media = { aspect: "16:9", duration: 19.96, resolution: "720p" };
  const run = { duration: "15s", resolution: "480p" };
  const prompt = { aspect: "4:5", duration: "5s", resolution: "720p" };
  assert.equal(formatResultSpec(resolveResultSpec(result, media, run, prompt)), "21:9 · 19.96 SECONDS · 1080P");
  assert.equal(formatResultSpec(resolveResultSpec({}, undefined, run, prompt)), "4:5 · 15 SECONDS · 480P");
  assert.equal(formatResultSpec(resolveResultSpec({}, undefined, undefined, prompt)), "4:5 · 5 SECONDS · 720P");
});
test("legacy generated and no-spec states are distinct", () => {
  assert.equal(formatResultSpec(resolveResultSpec({}, undefined, { aspect_ratio: "16:9", duration_seconds: 20, resolution: "720p" })), "16:9 · 20 SECONDS · 720P");
  assert.equal(formatResultSpec(resolveResultSpec({}, undefined, { aspect: "auto", duration: 0, resolution: "unknown" })), "");
});
test("measurement identifies video and image specs without inventing a duration", () => {
  assert.equal(formatResultSpec(measuredResultSpec(1280, 720, 20.03, true)), "16:9 · 20 SECONDS · 720P");
  assert.equal(formatResultSpec(measuredResultSpec(2048, 1152, undefined, false)), "16:9 · 2K");
  assert.equal(formatResultSpec(measuredResultSpec(0, 0, Infinity, true)), "");
});
test("canonicalizes equivalent GPT Image 2.6 labels without altering other providers", () => {
  for (const id of ["Gpt Image 2 6", "gpt-image-2-6", "GPT Image 2.6"]) assert.equal(normalizedModelLabel(id), "GPT Image 2.6");
  assert.equal(normalizedModelLabel("Happy Wan"), undefined);
});

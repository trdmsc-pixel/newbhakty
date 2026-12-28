/**
 * Generation progress: Higgsfield jobs_wait → server summary → what the Workspace preview shows.
 * Mocks only — no MCP calls, no credits, nothing touches a running generation.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseJobs } from "../promptGenerate.ts";
import { summarizeJobs, jobStage, FINALIZE_LIMIT_MS } from "../genStatus.ts";
import { genView, acceptGen, sameRun } from "../../../src/studio-os/prompts/genProgress.ts";
import { estimatePct, sharedTypical, timeLeft, typicalSecs } from "../../../src/studio-os/prompts/genEstimate.ts";

const ID = "5799d7a0-5419-40dd-963f-80841bd6d9b7";
const ID2 = "b567db8f-1a78-4b3f-b448-5ebf04cd895d";
const URL = `https://d8j0ntlcm91z4.cloudfront.net/user_x/hf_20261218_200439_${ID}.mp4`;
/** The shape Higgsfield's jobs_wait returns (seen live: { jobs, summary, all_terminal }), as an MCP text result. */
const hf = (jobs: any[], extra: any = {}) => ({ content: [{ type: "text", text: JSON.stringify({ jobs, summary: { total: jobs.length, completed: 0, failed: 0, active: jobs.length, errors: 0 }, all_terminal: false, poll_after_seconds: 5, ...extra }) }] });

test("Higgsfield stage-only answers parse without a percentage", () => {
  const jobs = parseJobs(hf([{ index: 0, job_id: ID, status: "in_progress" }]), [ID]);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].status, "in_progress");
  assert.equal(jobs[0].pct, undefined);
  // summary counters (completed: 0, active: 1) must not be read as progress
  const s = summarizeJobs({ status: "queued" }, jobs, 0);
  assert.equal(s.status, "processing");
  assert.equal(s.percent, null);
  assert.equal(s.percent_live, false);
});

test("job stages map queued → processing → completed / failed", () => {
  assert.equal(jobStage("queued"), "queued");
  assert.equal(jobStage("pending"), "queued");
  assert.equal(jobStage("in_progress"), "processing");
  assert.equal(jobStage("processing"), "processing");
  assert.equal(jobStage("completed"), "completed");
  for (const f of ["failed", "nsfw", "ip_detected", "cancelled", "lookup_failed"]) assert.equal(jobStage(f), "failed", f);
  assert.equal(summarizeJobs({ status: "submitting" }, [{ job_id: ID, status: "queued", urls: [] }], 0).status, "queued");
});

test("real provider progress is passed on, averaged over jobs, never backwards, never 100 early", () => {
  const jobs = parseJobs(hf([{ index: 0, job_id: ID, status: "in_progress", progress: 0.42 }, { index: 1, job_id: ID2, status: "in_progress", progress: "60%" }]), [ID, ID2]);
  const s = summarizeJobs({ status: "processing" }, jobs, 0);
  assert.equal(s.percent_live, true);
  assert.equal(s.percent, 51);
  // a lower reading after a higher one doesn't run the bar backwards
  const back = summarizeJobs({ status: "processing", percent: 51, percent_live: true }, [{ job_id: ID, status: "in_progress", urls: [], pct: 30 }], 0);
  assert.equal(back.percent, 51);
  // the provider's own 100 still waits for the file
  const full = summarizeJobs({ status: "processing" }, [{ job_id: ID, status: "in_progress", urls: [], pct: 100 }], 0);
  assert.equal(full.percent, 99);
});

test("completion with a file → completed at 100", () => {
  const jobs = parseJobs(hf([{ index: 0, job_id: ID, status: "completed", file_name: "x.mp4", url: URL }], { all_terminal: true }), [ID]);
  assert.deepEqual(jobs[0].urls, [URL]);
  const s = summarizeJobs({ status: "processing" }, jobs, jobs[0].urls.length);
  assert.equal(s.status, "completed");
  assert.equal(s.percent, 100);
});

test("completion without a saved file → finalizing, then failed after the limit", () => {
  const t0 = Date.parse("2026-12-20T10:00:00Z");
  const done = [{ job_id: ID, status: "completed", urls: [] }];
  const a = summarizeJobs({ status: "processing" }, done, 0, t0);
  assert.equal(a.status, "finalizing");
  assert.equal(a.percent, null);
  assert.equal(a.finalizing_since, new Date(t0).toISOString());
  // still finalizing a minute later; the start of finalizing is kept
  const b = summarizeJobs({ status: "finalizing", finalizing_since: a.finalizing_since }, done, 0, t0 + 60_000);
  assert.equal(b.status, "finalizing");
  assert.equal(b.finalizing_since, a.finalizing_since);
  const c = summarizeJobs({ status: "finalizing", finalizing_since: a.finalizing_since }, done, 0, t0 + FINALIZE_LIMIT_MS + 1);
  assert.equal(c.status, "failed");
  assert.match(String(c.error), /no file came back/);
});

test("failure carries the provider's reason", () => {
  const jobs = parseJobs(hf([{ index: 0, job_id: ID, status: "nsfw", error: "Blocked by the content filter" }], { all_terminal: true }), [ID]);
  const s = summarizeJobs({ status: "processing" }, jobs, 0);
  assert.equal(s.status, "failed");
  assert.equal(s.error, "Blocked by the content filter");
  // one failed job of two, the other still running: keep going
  const mixed = summarizeJobs({ status: "processing" }, [{ job_id: ID, status: "failed", urls: [] }, { job_id: ID2, status: "in_progress", urls: [] }], 0);
  assert.equal(mixed.status, "processing");
});

// ---- what the preview shows ----

test("preview: stage-only runs are indeterminate with a stage label (no invented %)", () => {
  for (const [status, stage] of [["submitting", "sending"], ["queued", "queued"], ["processing", "processing"]] as const) {
    const v = genView({ status, started_at: null }, false)!;
    assert.equal(v.stage, stage);
    assert.equal(v.pct, null, status);
    assert.equal(v.active, true);
  }
  // a stored estimate without percent_live is not shown as progress
  assert.equal(genView({ status: "processing", percent: 3, percent_live: false }, false)!.pct, null);
});

test("preview: real percent shown while processing, capped below 100", () => {
  assert.equal(genView({ status: "processing", percent: 42, percent_live: true }, false)!.pct, 42);
  assert.equal(genView({ status: "processing", percent: 100, percent_live: true }, false)!.pct, 99);
  // queued never shows a percent even if one is stored
  assert.equal(genView({ status: "queued", percent: 10, percent_live: true }, false)!.pct, null);
});

test("preview: 100% only once the result is saved and in the preview", () => {
  const notYet = genView({ status: "completed", percent: 100, percent_live: true }, false)!;
  assert.equal(notYet.stage, "finalizing");
  assert.equal(notYet.pct, null);
  assert.equal(genView({ status: "finalizing" }, false)!.stage, "finalizing");
  const ready = genView({ status: "completed" }, true)!;
  assert.equal(ready.stage, "complete");
  assert.equal(ready.pct, 100);
  assert.equal(ready.active, false);
  const failed = genView({ status: "failed" }, false)!;
  assert.equal(failed.stage, "failed");
  assert.equal(failed.active, false);
});

// ---- stale responses ----

const run1 = { status: "completed", job_ids: [ID], started_at: "2026-12-20T09:00:00Z", updated_at: "2026-12-20T09:04:00Z" };

test("stale: an older write of the same run is ignored", () => {
  const cur = { status: "processing", job_ids: [ID], started_at: "2026-12-20T10:00:00Z", updated_at: "2026-12-20T10:00:20Z" };
  assert.equal(acceptGen(cur, { ...cur, status: "queued", updated_at: "2026-12-20T10:00:05Z" }), false);
  assert.equal(acceptGen(cur, { ...cur, updated_at: "2026-12-20T10:00:25Z" }), true);
});

test("stale: a finished run never goes back to running", () => {
  assert.equal(acceptGen(run1, { ...run1, status: "processing", updated_at: run1.updated_at }), false);
});

test("stale: the previous run's status is ignored once a new run started (clock-independent)", () => {
  // the placeholder uses the browser's clock; the server's records use its own
  const placeholder = { status: "submitting", started_at: "2026-12-20T10:00:00.000Z" };
  assert.equal(acceptGen(placeholder, run1, run1), false, "late answer about the old run");
  const serverQueued = { status: "queued", job_ids: [ID2], started_at: "2026-12-20T09:59:58.000Z", updated_at: "2026-12-20T09:59:59.000Z" };
  assert.equal(acceptGen(placeholder, serverQueued, run1), true, "new run accepted even if the server clock is behind");
  assert.equal(acceptGen(serverQueued, run1, run1), false);
});

test("jobs stay independent: two runs never count as the same", () => {
  assert.equal(sameRun({ status: "queued", job_ids: [ID] }, { status: "queued", job_ids: [ID2] }), false);
  assert.equal(sameRun({ status: "queued", job_ids: [ID] }, { status: "completed", job_ids: [ID] }), true);
  assert.equal(sameRun({ status: "queued" }, { status: "queued" }), false, "no ids and no start: unknown, not the same");
});

test("reload restores the stage from the stored run", () => {
  const stored = { status: "processing", job_ids: [ID], started_at: "2026-12-20T10:00:00Z", updated_at: "2026-12-20T10:01:00Z" };
  assert.equal(acceptGen(null, stored), true);
  assert.equal(genView(stored, false)!.stage, "processing");
});

// ---- the estimate, for providers that send no percentage ----
const past = (model_id: string, secs: number[], kind = "image") => secs.map((s) => ({ kind, generation: { status: "completed", server: "Higgsfield", model_id, quality: "2k", started_at: "2026-12-20T10:00:00Z", updated_at: new Date(Date.parse("2026-12-20T10:00:00Z") + s * 1000).toISOString() } }));

test("estimate: learned from the same model, and not stretched by runs noticed late", () => {
  const rows = [...past("nano_banana_pro", [42, 58, 90, 97, 540, 2309]), ...past("other", [500, 500, 500])];
  const t = typicalSecs({ server: "Higgsfield", model_id: "nano_banana_pro", quality: "2k" }, "image", rows);
  assert.ok(t >= 42 && t <= 97, String(t));
  assert.equal(typicalSecs({ server: "PixVerse", model_id: "new" }, "video", rows), 240);
});

test("estimate: runs noticed late are ignored, and every place gets the same time", () => {
  const row = (secs: number) => ({ kind: "image", generation: { status: "completed", server: "S", model_id: "m", started_at: "2026-01-01T00:00:00Z", updated_at: new Date(Date.parse("2026-01-01T00:00:00Z") + secs * 1000).toISOString() } });
  assert.equal(typicalSecs({ server: "S", model_id: "m" }, "image", [row(2300)]), 60);
  const run = { server: "S", model_id: "m", started_at: "2026-02-02T00:00:00Z" };
  assert.equal(sharedTypical(run, "image", [row(75)]), 75);
  assert.equal(sharedTypical(run, "image", [row(300)]), 75);
});

test("estimate: always moves forward and never reaches 100 by itself", () => {
  let last = -1;
  for (let s = 0; s <= 4000; s += 5) { const v = estimatePct(s, 60); assert.ok(v >= last && v < 98.01, `${s}s ${v}`); last = v; }
  assert.ok(Math.abs(estimatePct(60, 60) - 90) < 0.01);
  assert.equal(timeLeft(10, 60), "About 50 s left");
  assert.equal(timeLeft(200, 60), "Taking longer than usual");
});

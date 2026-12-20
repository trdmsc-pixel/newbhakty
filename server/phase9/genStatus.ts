/**
 * Turns the per-job statuses an MCP reports into one generation status for Studio OS — pure, no I/O.
 *
 * Higgsfield's jobs_wait answers { jobs: [{ index, job_id, status, error?, file_name?, ...result urls }],
 * summary, all_terminal, poll_after_seconds }. It reports stages only (queued → in progress → completed /
 * failed / nsfw / ip_detected, or lookup_failed) and no per-job percentage, so a percent is passed on only
 * when a provider actually sends one.
 */
export type JobLike = { job_id: string; status: string; urls: string[]; error?: string; pct?: number };

export const DONE = /^(completed|succeeded|success|done|finished)$/;
export const FAIL = /^(failed|error|nsfw|ip_detected|cancel+ed|rejected|lookup_failed|not_found)$/;
const QUEUED = /^(queued|pending|waiting|created|submitted|scheduled|in_queue)$/;

/** One job's raw status → queued | processing | completed | failed. */
export function jobStage(raw: string): "queued" | "processing" | "completed" | "failed" {
  const s = String(raw || "").toLowerCase().trim();
  if (DONE.test(s)) return "completed";
  if (FAIL.test(s)) return "failed";
  if (QUEUED.test(s)) return "queued";
  return "processing";
}

/** How long a provider-complete job may wait for its file before the run is reported as failed. */
export const FINALIZE_LIMIT_MS = 10 * 60_000;

export interface Summary {
  status: "queued" | "processing" | "finalizing" | "completed" | "failed";
  percent: number | null;
  percent_live: boolean;
  error: string | null;
  finalizing_since?: string | null;
}

/**
 * @param prev the generation as stored before this check
 * @param jobs the jobs as the provider reported them now
 * @param fileCount result files Studio OS has for this run (previews + urls from this check)
 */
export function summarizeJobs(prev: { status: string; percent?: number | null; percent_live?: boolean; finalizing_since?: string | null }, jobs: JobLike[], fileCount: number, now = Date.now()): Summary {
  const stages = jobs.map((j) => jobStage(j.status));
  const allDone = stages.length > 0 && stages.every((s) => s === "completed" || s === "failed");
  const anyOk = stages.includes("completed");
  const errors = jobs.filter((_, i) => stages[i] === "failed").map((j) => j.error).filter(Boolean).join("; ");
  if (allDone && !anyOk) return { status: "failed", percent: null, percent_live: false, error: errors || "Generation failed." };
  if (allDone && anyOk) {
    if (fileCount > 0) return { status: "completed", percent: 100, percent_live: !!prev.percent_live, error: null };
    // The provider says done but no file came back yet: keep checking, and give up after a while.
    const since = prev.finalizing_since || new Date(now).toISOString();
    if (now - Date.parse(since) > FINALIZE_LIMIT_MS) return { status: "failed", percent: null, percent_live: false, error: "The provider finished, but no file came back to Studio OS." };
    return { status: "finalizing", percent: null, percent_live: false, error: null, finalizing_since: since };
  }
  const status = stages.some((s) => s === "processing" || s === "completed") ? "processing" : "queued";
  const reported = jobs.map((j, i) => (stages[i] === "completed" ? 100 : j.pct)).filter((x): x is number => x != null && Number.isFinite(x));
  const live = jobs.some((j) => j.pct != null && Number.isFinite(j.pct));
  // Real progress only: the mean over all jobs, never backwards, never 100 before the file is saved.
  const percent = live ? Math.min(99, Math.max(prev.percent_live ? prev.percent || 0 : 0, Math.round(reported.reduce((a, b) => a + b, 0) / jobs.length))) : null;
  return { status, percent, percent_live: live, error: null };
}

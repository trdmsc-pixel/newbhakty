/**
 * What the Workspace preview shows for a generation, derived only from what the provider actually reported.
 *
 * Stages: Sending → Queued → Processing → Finalizing → Complete (or Failed).
 *  - A percentage is shown only when the MCP reported a real one (percent_live). Otherwise the bar is
 *    indeterminate with a live stage label — no time-based guesses.
 *  - "Finalizing" means the provider says the job is done but the file isn't saved in Studio OS yet.
 *  - 100% only once the result is saved and in the preview.
 */
export type GenStage = "sending" | "queued" | "processing" | "finalizing" | "complete" | "failed";

export interface GenLike {
  status: string;
  started_at?: string | null;
  updated_at?: string | null;
  percent?: number | null;
  percent_live?: boolean;
  job_ids?: string[] | null;
  progress?: string | null;
}

export interface GenView {
  stage: GenStage;
  /** Real provider progress 0–100, or null when the provider doesn't report one (indeterminate bar). */
  pct: number | null;
  label: string;
  /** Still waiting on the provider or on the saved file. */
  active: boolean;
}

export const STAGE_LABEL: Record<GenStage, string> = {
  sending: "Sending", queued: "Queued", processing: "Processing", finalizing: "Finalizing", complete: "Complete", failed: "Failed",
};
export const STAGES: GenStage[] = ["queued", "processing", "finalizing", "complete"];

export function genView(gen: GenLike | null | undefined, resultReady: boolean): GenView | null {
  if (!gen) return null;
  const s = String(gen.status || "").toLowerCase();
  if (s === "failed" || s === "cancelled" || s === "canceled") return { stage: "failed", pct: null, label: STAGE_LABEL.failed, active: false };
  if (s === "completed") {
    return resultReady
      ? { stage: "complete", pct: 100, label: STAGE_LABEL.complete, active: false }
      : { stage: "finalizing", pct: null, label: STAGE_LABEL.finalizing, active: true };
  }
  if (s === "finalizing") return { stage: "finalizing", pct: null, label: STAGE_LABEL.finalizing, active: true };
  const stage: GenStage = s === "submitting" ? "sending" : s === "queued" ? "queued" : "processing";
  const real = stage === "processing" && !!gen.percent_live && gen.percent != null && Number.isFinite(Number(gen.percent));
  // Never 100 before the file is saved: a provider's own 100% still has to come back into Studio OS.
  const pct = real ? Math.max(0, Math.min(99, Number(gen.percent))) : null;
  return { stage, pct, label: (stage === "processing" && gen.progress) || STAGE_LABEL[stage], active: true };
}

const t = (iso?: string | null) => (iso ? Date.parse(iso) || 0 : 0);
const ORDER: Record<string, number> = { submitting: 0, queued: 1, processing: 2, finalizing: 3, completed: 4, failed: 4, cancelled: 4, canceled: 4 };

/** Two statuses describe the same run: same job ids, or the same recorded start time. */
export function sameRun(a: GenLike | null | undefined, b: GenLike | null | undefined): boolean {
  if (!a || !b) return false;
  const aj = (a.job_ids || []).join(","), bj = (b.job_ids || []).join(",");
  if (aj && bj) return aj === bj;
  return !!a.started_at && a.started_at === b.started_at;
}

/**
 * Should an incoming status replace the one on screen? Rejects responses that arrive late:
 *  - anything from the previous run once a new one has started (prev = the run that was on screen at "Generate"),
 *  - an older write of the same run,
 *  - a same-run status that would move a finished job back to running.
 * Clock-independent: it never compares the browser's clock with the server's.
 */
export function acceptGen(cur: GenLike | null | undefined, next: GenLike | null | undefined, prev?: GenLike | null): boolean {
  if (!next) return false;
  if (prev && sameRun(prev, next) && !sameRun(cur, next)) return false;
  if (!cur) return true;
  if (!sameRun(cur, next)) return true; // a different run that isn't the previous one is newer
  if (t(next.updated_at) && t(cur.updated_at) && t(next.updated_at) < t(cur.updated_at)) return false;
  if (cur.status === "cancelled") return t(next.updated_at) > t(cur.updated_at); // brought back by the owner
  const co = ORDER[String(cur.status)] ?? 2, no = ORDER[String(next.status)] ?? 2;
  return !(co === 4 && no < 4);
}

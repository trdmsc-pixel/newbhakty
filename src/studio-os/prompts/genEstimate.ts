/** Progress for providers that report no percentage: an estimate learned from how long the same model really took before. */
export interface PastRun { status?: string; server?: string; model_id?: string | null; quality?: string | null; started_at?: string | null; updated_at?: string | null }

const FALLBACK = { image: 60, video: 240 };
/** Slower than this and the run was noticed late, not slow. */
const LATE = { image: 600, video: 2400 };
const secsOf = (g: PastRun) => (Date.parse(g.updated_at || "") - Date.parse(g.started_at || "")) / 1000;

/**
 * Typical seconds for this engine and model. Uses the lower part of past times, because some runs were
 * only noticed long after they finished and would stretch the estimate.
 */
export function typicalSecs(run: PastRun, kind: "image" | "video", past: { kind: string; generation?: PastRun | null }[]): number {
  const all = past.filter((p) => p.kind === kind && p.generation?.status === "completed").map((p) => p.generation!).filter((g) => { const s = secsOf(g); return Number.isFinite(s) && s >= 4 && s < LATE[kind]; });
  const low = (list: PastRun[]) => { const s = list.map(secsOf).sort((a, b) => a - b); return s[Math.floor((s.length - 1) * 0.3)]; };
  const model = run.model_id ? all.filter((g) => g.server === run.server && g.model_id === run.model_id) : [];
  const exact = model.filter((g) => (g.quality || null) === (run.quality || null));
  const pick = exact.length >= 2 ? exact : model.length ? model : [];
  return Math.max(8, pick.length ? low(pick) : FALLBACK[kind]);
}

const agreed = new Map<string, number>();
/** One answer per run for every place that shows it: the prompt card, the header and the dock never disagree. */
export function sharedTypical(run: PastRun, kind: "image" | "video", past: Parameters<typeof typicalSecs>[2]): number {
  const key = [run.started_at, run.server, run.model_id].join("|");
  if (!run.started_at) return typicalSecs(run, kind, past);
  if (!agreed.has(key)) agreed.set(key, typicalSecs(run, kind, past));
  return agreed.get(key)!;
}

/** 0–98: quick at the start, 90 when the usual time is up, then ever slower. Only a saved file makes it 100. */
export function estimatePct(secs: number, typical: number): number {
  const x = Math.max(0, secs) / Math.max(1, typical);
  return x <= 1 ? 90 * (1 - Math.pow(1 - x, 1.35)) : 90 + 8 * (1 - Math.exp(-(x - 1) * 1.2));
}

/** Plain words for the time left. */
export function timeLeft(secs: number, typical: number): string {
  const left = typical - secs;
  if (left <= 4) return secs > typical * 1.6 ? "Taking longer than usual" : "Almost there";
  if (left < 60) return `About ${Math.max(5, Math.round(left / 5) * 5)} s left`;
  return `About ${Math.max(1, Math.round(left / 60))} min left`;
}

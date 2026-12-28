/** The runs shown in the header and dock on every screen: the ones going now, and the ones that ended and were not opened yet. */
import { genView, type GenLike } from "./genProgress.js";
import { estimatePct, timeLeft } from "./genEstimate.js";

export interface GenRun {
  id: string; code: string; title: string; projectId: string | null; kind: "image" | "video";
  gen: GenLike & { server?: string | null; error?: string | null };
  /** Usual seconds for this model, for engines that report no percentage. */
  typical: number;
  thumb?: string | null;
  /** When it ended here; unset while it is running. */
  endedAt?: number;
}
export interface RunFace { state: "live" | "done" | "failed"; pct: number; estimate: boolean; line: string }

/** Worth showing: started in the last day. A run the engine has not answered yet has no job number; it shows too, and is given up after half an hour. */
export const followable = (g: { job_ids?: string[] | null; started_at?: string | null } | null | undefined, now = Date.now()): boolean =>
  !!g && now - Date.parse(g.started_at || "") < (g.job_ids?.length ? 864e5 : 18e5);

let runs: GenRun[] = [];
const subs = new Set<() => void>();
const set = (next: GenRun[]) => { runs = next; subs.forEach((f) => f()); };
export const genRuns = {
  get: () => runs,
  subscribe: (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; },
  /** Keeps each run where it is, so nothing jumps under a finger. */
  put: (r: GenRun) => set(runs.some((x) => x.id === r.id) ? runs.map((x) => (x.id === r.id ? r : x)) : [...runs, r]),
  drop: (id: string) => { if (runs.some((x) => x.id === id)) set(runs.filter((x) => x.id !== id)); },
  clearEnded: () => set(runs.filter((x) => !x.endedAt)),
  reset: () => { if (runs.length) set([]); },
};

/** What a ring shows. Never 100 until the file is saved. */
export function runFace(r: GenRun, now: number): RunFace {
  const v = genView(r.gen, true);
  if (!v || v.stage === "failed") return { state: "failed", pct: 100, estimate: false, line: "Didn't finish" };
  if (v.stage === "complete") return { state: "done", pct: 100, estimate: false, line: "Ready" };
  const t0 = Date.parse(r.gen.started_at || "");
  const secs = Number.isFinite(t0) ? Math.max(0, (now - t0) / 1000) : 0;
  if (v.stage === "finalizing") return { state: "live", pct: 98, estimate: v.pct == null, line: "Saving the file" };
  return { state: "live", pct: Math.round(v.pct ?? estimatePct(secs, r.typical)), estimate: v.pct == null, line: v.stage === "sending" && secs < 30 ? "Sending" : v.stage === "queued" && v.pct == null && secs < 8 ? "In the queue" : timeLeft(secs, r.typical).replace(/^Taking longer/, "Longer") };
}

/** "JOS-P4" → "P4" while every run is from the same project, so more rings fit. */
export function shortCodes(list: { code: string }[]): string[] {
  const cut = (c: string) => c.lastIndexOf("-") + 1;
  const same = list.length > 1 && list.every((r) => cut(r.code) > 0 && r.code.slice(0, cut(r.code)) === list[0].code.slice(0, cut(list[0].code)));
  return list.map((r) => (same ? r.code.slice(cut(r.code)) : r.code));
}

/** A small picture of the newest result, when there is one that an <img> can show. */
export function runThumb(results: { url?: string; thumb?: string; kind?: string }[] | null | undefined, kind: string): string | null {
  const last = results?.[results.length - 1];
  if (!last) return null;
  return last.thumb || ((last.kind || kind) === "image" ? last.url || null : null);
}

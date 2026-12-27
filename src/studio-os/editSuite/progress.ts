/** How far an edit is and how long it may still take. Time comes from what this edit has done so far and from earlier edits, never from a guess: where neither exists, there is no time. */
export interface Going { status: string; stage: string | null; done: number | null; total: number | null; steps: Record<string, { from: string; to?: string }> }
/** Seconds each step usually took, from earlier edits by the same editor. */
export type Usual = Record<string, number>;
export interface Far { pct: number; left: number | null; stepLeft: number | null; parts: { id: string; share: number; done: number }[] }

/** Only for the size of each step in the bar while no earlier edit is known. Never shown as time. */
const SIZE: Usual = { files: 60, footage: 20, transcript: 120, plan: 90, build: 480, render: 300, checks: 45, save: 60 };
export const ORDER = Object.keys(SIZE);
const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));

export function farOf(j: Going, usual: Usual = {}, now = Date.now()): Far {
  const all = j.status === "ready", waits = j.status === "queued", stage = j.stage === "approve" ? "plan" : j.stage || "files", at = waits ? -1 : Math.max(0, ORDER.indexOf(stage)), sure = ORDER.filter((k) => usual[k] > 0).length >= 3; // a step this editor never timed takes no time of its own
  const long = (k: string) => (sure ? usual[k] || 1 : SIZE[k]), sum = ORDER.reduce((n, k) => n + long(k), 0);
  const from = Date.parse(j.steps[stage]?.from || ""), gone = Number.isFinite(from) ? Math.max(0, (now - from) / 1000) : 0;
  const counted = j.total && j.total > 0 && j.done != null ? clamp(j.done / j.total, 0, 1) : null, asked = j.stage === "approve";
  const part = asked ? 1 : counted ?? (sure ? clamp(gone / long(stage), 0, 0.95) : 0.05);
  const parts = ORDER.map((id, i) => ({ id, share: long(id) / sum, done: all || i < at ? 1 : i === at ? part : 0 }));
  let stepLeft: number | null = null;
  if (!all && !waits && !asked && j.status !== "failed") {
    if (counted && gone >= 10) stepLeft = Math.max(1, (gone / counted) * (1 - counted));
    else if (sure && gone < long(stage)) stepLeft = long(stage) - gone;
  }
  const rest = ORDER.slice(at + 1).reduce((n, k) => n + long(k), 0);
  const left = stepLeft === null ? null : at === ORDER.length - 1 ? stepLeft : sure ? stepLeft + rest : null;
  return { pct: all ? 100 : Math.min(99, Math.round(parts.reduce((n, p) => n + p.share * p.done, 0) * 100)), left, stepLeft, parts };
}
export const about = (s: number) => (s < 60 ? `${Math.max(1, Math.round(s))} sec` : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`);

/**
 * What the one "renders" notification says, and when it may make a sound. Pure, so it can be tested.
 *
 * There is a single notification, replaced in place: progress while something runs, then the result.
 *  - Chrome (Android, desktop) can replace it silently, so it gets a fresh percentage every minute.
 *  - Apple devices alert on every push, so they only get one when a run joins or ends, with the clock time
 *    it should be ready (a percentage would go stale on the lock screen). `key` changes when a run joins.
 */
import { runFace, type GenRun } from "../../src/studio-os/prompts/genRuns.js";

export interface Tracked { id: string; code: string; projectId: string | null; started: string; seen: number }
export interface Ended { id: string; code: string; ok: boolean }
export interface PushState { runs: Tracked[]; done: Ended[] }
export interface EndedRow { id: string; started: string; status: string; image?: string | null }
export interface RenderNote { title: string; body: string; url: string; code: string; image?: string | null; silent: boolean; progress: boolean }
export interface PushPlan { state: PushState; key: string; apple: RenderNote | null; chrome: RenderNote | null }

/** Short runs finish before a notification would help. */
const MIN_AGE = 45_000, MAX_AGE = 3 * 3600_000, SHOWN = 2;
export const emptyState = (): PushState => ({ runs: [], done: [] });

const bar = (pct: number) => { const n = Math.round((Math.max(0, Math.min(100, pct)) / 100) * 8); return "▰".repeat(n) + "▱".repeat(8 - n); };
const clock = (ms: number, tz: string) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz }).format(ms).replace(/\s/g, " ").toLowerCase();
const link = (r: { id: string; projectId: string | null }) => `/studio-os/workspace?${r.projectId ? `project=${r.projectId}&` : ""}prompt=${r.id}`;
const list = (a: string[]) => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);

export function planRenderPush(prev: PushState, live: GenRun[], endedRows: EndedRow[], now: number, opts: { tz?: string } = {}): PushPlan {
  const tz = opts.tz || "Asia/Kolkata";
  const started = (r: GenRun) => String(r.gen.started_at || "");
  const known = new Map(prev.runs.map((r) => [r.id, r]));
  const age = (r: GenRun) => now - (Date.parse(started(r)) || now);
  const on = live.filter((r) => age(r) < MAX_AGE && (age(r) >= MIN_AGE || known.get(r.id)?.started === started(r)));
  const runs: Tracked[] = on.map((r) => { const k = known.get(r.id); return { id: r.id, code: r.code, projectId: r.projectId, started: started(r), seen: k?.started === started(r) ? k.seen : now }; });
  const key = runs.length ? String(Math.max(...runs.map((r) => r.seen))) : "";
  const rowOf = new Map(endedRows.map((r) => [r.id, r]));
  const fresh = prev.runs.filter((r) => rowOf.get(r.id)?.started === r.started && /^(completed|failed)$/.test(rowOf.get(r.id)!.status));
  const ended: Ended[] = fresh.map((r) => ({ id: r.id, code: r.code, ok: rowOf.get(r.id)!.status === "completed" }));
  const done = [...prev.done, ...ended];
  const state: PushState = { runs, done: runs.length ? done.slice(-20) : [] };
  if (!runs.length && !ended.length) return { state, key, apple: null, chrome: null };

  // The ones that finish first come first; two are written out, the rest are counted.
  const left = (r: GenRun) => { const f = runFace(r, now); return f.estimate ? r.typical * 1000 - age(r) : (age(r) / Math.max(1, f.pct)) * (100 - f.pct); };
  const next = [...on].sort((a, b) => left(a) - left(b));
  const status = (r: GenRun, apple: boolean) => {
    const f = runFace(r, now);
    if (!apple) return `${bar(f.pct)} ${f.pct}% · ${f.line}`;
    if (/saving/i.test(f.line)) return "saving the file";
    const ms = left(r);
    return ms < 20_000 ? (age(r) > r.typical * 1600 ? "taking longer than usual" : "almost ready") : `ready about ${clock(now + ms, tz)}`;
  };
  const lines = (apple: boolean) => [...next.slice(0, SHOWN).map((r) => `${r.code} · ${status(r, apple)}`), ...(next.length > SHOWN ? [`+${next.length - SHOWN} more`] : [])];

  const make = (apple: boolean): RenderNote => {
    if (!ended.length) {
      const one = next.length === 1 ? next[0] : null;
      const text = one ? [one.title, status(one, apple).replace(/^[a-z]/, (c) => c.toUpperCase())].filter(Boolean) : lines(apple);
      return { title: one ? `${one.code} is rendering` : `${next.length} prompts are rendering`, body: text.join("\n"), url: link(next[0]), code: next[0].code, silent: true, progress: true };
    }
    const good = ended.filter((e) => e.ok), bad = ended.filter((e) => !e.ok);
    const allOver = !next.length && done.length > ended.length;
    const names = [good.length ? `${list(good.map((e) => e.code))} ${good.length > 1 ? "are" : "is"} ready` : "", bad.length ? `${list(bad.map((e) => e.code))} didn't finish` : ""].filter(Boolean);
    const open = good[0] || bad[0], from = prev.runs.find((r) => r.id === open.id)!;
    const okCount = done.filter((e) => e.ok).length;
    const body = next.length ? [names[1], `${next.length} still rendering`, ...lines(apple)] : allOver ? [names[1], okCount === done.length ? `All ${done.length} renders are ready` : `${okCount} of ${done.length} renders are ready`] : [names[1], "Press to open it"];
    return { title: names[0], body: body.filter(Boolean).join("\n"), url: link(from), code: open.code, image: good.length ? rowOf.get(good[0].id)?.image || null : null, silent: false, progress: false };
  };
  return { state, key, chrome: make(false), apple: make(true) };
}

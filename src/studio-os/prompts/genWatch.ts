/**
 * One watcher per running prompt, shared by everything that shows it. The server waits on the provider's job and
 * answers the moment it ends, so the next question goes out right after each answer. Checking a job is free.
 */
import { studioApi } from "../api";

export interface GenAnswer { generation: any; results?: any[]; waited?: boolean }
type Sub = (a: GenAnswer) => void;
interface Watch { subs: Set<Sub>; busy: boolean; timer?: ReturnType<typeof setTimeout> }
const watches = new Map<string, Watch>();
export const GEN_LIVE = ["submitting", "queued", "processing", "finalizing"];
export const isGenLive = (g: any) => !!g && GEN_LIVE.includes(g.status);

async function ask(id: string, wait: boolean): Promise<GenAnswer> {
  let t: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      studioApi<GenAnswer>("/api/studio-os/prompts/poll", { body: { prompt_id: id, wait } }),
      new Promise<never>((_, no) => { t = setTimeout(() => no(new Error("No answer")), 45_000); }),
    ]);
  } finally { clearTimeout(t); }
}
const tell = (id: string, a: GenAnswer) => watches.get(id)?.subs.forEach((f) => f(a));

async function run(id: string, w: Watch) {
  if (w.busy || watches.get(id) !== w) return;
  clearTimeout(w.timer);
  w.busy = true;
  let gap = 5000; // after an error
  try { const a = await ask(id, true); tell(id, a); gap = a.waited && isGenLive(a.generation) ? 250 : 2500; } catch { /* keep watching */ }
  w.busy = false;
  if (watches.get(id) === w) w.timer = setTimeout(() => void run(id, w), document.hidden ? Math.max(gap, 8000) : gap);
}

export function watchGen(id: string, sub: Sub): () => void {
  let w = watches.get(id);
  if (!w) { w = { subs: new Set(), busy: false }; watches.set(id, w); }
  w.subs.add(sub);
  void run(id, w);
  return () => { w!.subs.delete(sub); if (!w!.subs.size && watches.get(id) === w) { clearTimeout(w!.timer); watches.delete(id); } };
}
/** Look now, without waiting ("Check now", or a job that needs recovering). */
export async function checkGen(id: string): Promise<GenAnswer> { const a = await ask(id, false); tell(id, a); return a; }

if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => { if (!document.hidden) watches.forEach((w, id) => void run(id, w)); });

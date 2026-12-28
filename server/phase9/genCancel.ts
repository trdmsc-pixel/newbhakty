/**
 * Cancelling a run. Every engine can be let go of here; only some can be told to stop.
 * What the owner reads afterwards must be true: a run is called stopped only when the engine said so.
 */
import { GEN_LIVE } from "../../src/studio-os/prompts/genLive.js";

type Call = (tool: string, args: Record<string, unknown>) => Promise<any>;
export interface CancelNote { at: string; from: string; stopped: boolean; note: string }

/** A send that got no job number in this time was cut off, usually by a server restart. Every step of sending has a shorter limit than this. */
export const SEND_LIMIT_MS = 15 * 60_000;
export const sendCutOff = (g: any, now = Date.now()): boolean =>
  g?.status === "submitting" && !g.job_ids?.length && now - (Date.parse(g.updated_at || g.started_at || "") || 0) > SEND_LIMIT_MS;
export const cutOffError = (server?: string | null) => `Sending was cut off before ${server || "the engine"} confirmed it. Look in ${server || "the engine"} before you generate again, in case it did arrive.`;

/** The engine's own cancel tool, when it has one that takes just the job's number. */
export function cancelTool(tools: any[]): { name: string; key: string } | null {
  for (const t of tools || []) {
    if (!/^(cancel_(job|generation|task|creation)|(job|generation|task|creation)s?_cancel)$/i.test(String(t?.name || ""))) continue;
    const need: string[] = t.inputSchema?.required || [];
    if (need.length === 1 && /^(id|job_?id|task_?id|generation_?id)$/i.test(need[0])) return { name: t.name, key: need[0] };
  }
  return null;
}

/** Asks the engine to stop. Never starts or pays for anything. */
export async function stopAtEngine(g: any, call: Call): Promise<{ stopped: boolean; note: string }> {
  const who = g.server || "The engine", ids: string[] = g.job_ids || [];
  const goesOn = `${who} was not stopped. It may still finish this run and charge for it.`;
  if (!ids.length) return { stopped: false, note: `${who} had not confirmed this run. If it did arrive there, it may still be made and charged.` };
  const good = (out: any) => { if (out?.isError) throw new Error("refused"); return out; };
  try {
    if (g.tool === "run_start" && g.canvas_id) {
      good(await call("run_cancel", { canvasId: g.canvas_id, runId: ids[0], context: "The owner cancelled this run." }));
      // Fuser stops what is waiting; what already runs is finished and charged.
      return g.status === "queued" ? { stopped: true, note: `${who} took it out of the queue.` } : { stopped: false, note: `${who} finishes what it had already started, and charges for it.` };
    }
    const tool = /descript/i.test(who) ? { name: "cancel_job", key: "job_id" } : cancelTool((await call("tools/list", {}))?.tools);
    if (!tool) return { stopped: false, note: `${who} cannot be stopped from outside. It may still finish this run and charge for it.` };
    for (const id of ids) good(await call(tool.name, { [tool.key]: id }));
    return { stopped: true, note: `${who} accepted the cancellation.` };
  } catch { return { stopped: false, note: goesOn }; }
}

/** What is stored: the run's own details stay, so a result can still be fetched later. */
export function cancelled(g: any, how: { stopped: boolean; note: string }, now = new Date().toISOString()) {
  return { ...g, status: "cancelled", percent: null, percent_live: false, finalizing_since: null, error: null, cancel: { at: now, from: g.status, ...how } satisfies CancelNote, updated_at: now };
}
export const isLive = (g: any) => Boolean(g) && GEN_LIVE.includes(g.status);
/** A cancelled run the engine may have finished all the same. */
export const canResume = (g: any) => g?.status === "cancelled" && Boolean(g.job_ids?.length) && !g.cancel?.stopped;

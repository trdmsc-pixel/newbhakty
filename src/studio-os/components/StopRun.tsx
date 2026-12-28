/** Cancel while a run waits, Reset once the engine is making it. It says plainly what the engine will still do. */
import React, { useState } from "react";
import { Loader2, RotateCcw, X } from "lucide-react";
import { askConfirm } from "../../components/ConfirmDialog";
import { studioApi } from "../api";

interface Run { status: string; server?: string | null; job_ids?: string[] | null }
interface Answer { generation: any; results?: any[] }
const waits = (g: Run) => g.status === "submitting" || g.status === "queued";
const effect = (g: Run) => {
  const who = g.server || "The engine";
  if (!g.job_ids?.length) return `${who} has not confirmed this run yet. If it is already on its way, ${who} may still make it and charge for it.`;
  if (/fuser/i.test(who)) return waits(g) ? "Fuser takes it out of the queue. Anything it has already started is still charged." : "Fuser has started, so it finishes and charges for this run. Studio OS stops waiting, and you can bring it back later.";
  if (/descript/i.test(who)) return "Descript is asked to stop. Work it has already done may still be charged.";
  return `Studio OS stops waiting. ${who} may still finish this run and charge for it. If it does, you can bring it back here.`;
};
export const askGen = (id: string, resume = false) => studioApi<Answer>("/api/studio-os/prompts/cancel", { body: { prompt_id: id, resume } });

export const StopRun: React.FC<{ id: string; gen: Run; icon?: boolean; className?: string; onDone: (a: Answer) => void; onError: (text: string) => void }> = ({ id, gen, icon, className = "", onDone, onError }) => {
  const [busy, setBusy] = useState(false), word = waits(gen) ? "Cancel" : "Reset", Icon = busy ? Loader2 : waits(gen) ? X : RotateCcw;
  const go = async () => {
    if (!(await askConfirm({ title: `${word} this run?`, message: effect(gen), confirmLabel: `${word} run`, cancelLabel: "Keep waiting", tone: "danger" } as any))) return;
    setBusy(true);
    try { onDone(await askGen(id)); } catch (e: any) { onError(e.message || "This run could not be cancelled"); } finally { setBusy(false); }
  };
  return <button type="button" className={className} disabled={busy} onClick={go} aria-label={icon ? `${word} this run` : undefined} title={icon ? `${word} this run` : undefined}><Icon aria-hidden className={busy ? "animate-spin" : undefined} />{!icon && word}</button>;
};

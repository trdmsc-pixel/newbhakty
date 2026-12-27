/** The edits under way in any project, for the header, the dock and the menu. One look for the whole app. */
import { useEffect, useState, useSyncExternalStore } from "react";
import { studioApi } from "../api";
import { BASE, called, NAMES, OVER, STEPS } from "./data";
import { about, farOf, type Far, type Going, type Usual } from "./progress";

export interface EditRun extends Going { id: string; project_id: string; episode: number; number: number; editor: string; place: string | null; mac: string | null; away: boolean; error: string | null; finished_at: string | null; plan_answer: string | null }
interface Now { now: string; jobs: EditRun[]; usual: Record<string, Usual> }
interface Snap { runs: EditRun[]; usual: Record<string, Usual>; at: number; skew: number }
const KEEP = "sos-edits-seen", seen = new Set<string>((() => { try { return JSON.parse(localStorage.getItem(KEEP) || "[]"); } catch { return []; } })());
let snap: Snap = { runs: [], usual: {}, at: 0, skew: 0 }, all: EditRun[] = [], timer = 0, asking = false;
const ears = new Set<() => void>(), tell = () => ears.forEach((f) => f());
const over = (r: { status: string }) => OVER.includes(r.status);
const pick = () => { snap = { ...snap, runs: all.filter((r) => !over(r) || !seen.has(r.id)) }; tell(); };
async function look() {
  clearTimeout(timer);
  if (!asking && !document.hidden) { asking = true; try { const r = await studioApi<Now>(`${BASE}/now`); all = r.jobs; snap = { runs: [], usual: r.usual, at: Date.now(), skew: Date.parse(r.now) - Date.now() }; pick(); } catch { /* the next look */ } finally { asking = false; } }
  if (ears.size) timer = window.setTimeout(look, all.some((r) => !over(r)) ? 4000 : 60_000);
}
const back = () => { if (!document.hidden) void look(); };
const subscribe = (f: () => void) => { ears.add(f); if (ears.size === 1) { document.addEventListener("visibilitychange", back); void look(); } return () => { ears.delete(f); if (!ears.size) { clearTimeout(timer); document.removeEventListener("visibilitychange", back); } }; };
export const edits = { look: () => { if (ears.size) void look(); }, clear: (ids: string[]) => { ids.forEach((i) => seen.add(i)); try { localStorage.setItem(KEEP, JSON.stringify([...seen].slice(-40))); } catch { /* private mode */ } pick(); }, over };
export const useEdits = () => useSyncExternalStore(subscribe, () => snap, () => snap);
/** Ticks each second while something runs. */
export function useTick(on: boolean) { const [, turn] = useState(0); useEffect(() => { if (!on) return; const t = setInterval(() => { if (!document.hidden) turn((n) => n + 1); }, 1000); return () => clearInterval(t); }, [on]); }

export interface EditFace { state: "live" | "you" | "wait" | "done" | "failed"; far: Far; line: string; left: string; by: string }
/** Time runs down between two looks. */
export const timeLeft = (left: number | null, at: number) => (left === null ? null : Math.max(1, left - (Date.now() - at) / 1000));
export function editFace(r: EditRun, s: Snap): EditFace {
  const far = farOf(r, s.usual[r.editor], s.at + s.skew), left = timeLeft(far.left, s.at), step = STEPS.find((x) => x.ids.includes(r.stage || "files")) || STEPS[0];
  const by = r.editor === "gemini" ? "Gemini on your Mac" : r.editor === "nova" ? `Nova on ${r.place === "mac" ? "your Mac" : "its cloud computer"}` : `${NAMES[r.editor] || r.editor}${r.mac ? ` on ${r.mac}` : ""}`;
  const state = r.status === "ready" ? "done" : r.status === "failed" ? "failed" : r.status === "waiting_for_approval" && !r.plan_answer ? "you" : r.status === "queued" ? "wait" : "live";
  const line = state === "done" ? `Version ${r.number} is ready` : state === "failed" ? "The edit stopped" : state === "you" ? "Plan waits for you" : state === "wait" ? (called(r.editor) ? `Waiting for ${NAMES[r.editor]}` : "In the queue") : r.away ? `${r.mac} is out of reach` : `${step.now}${r.total && r.stage !== "files" && r.stage !== "save" ? `, ${r.done || 0} of ${r.total}` : ""}`;
  return { state, far, line, left: state === "live" && !r.away && left !== null ? `${about(left)} left` : "", by };
}
/** Opens the edit, also when Edit Suite is already on the screen. */
export function openEdit(r: { project_id: string; episode: number }, go: () => void) {
  try { localStorage.setItem("sos-edit-at", `${r.project_id}:${r.episode}`); } catch { /* the event does it */ }
  go(); window.dispatchEvent(new CustomEvent("sos:edit-open", { detail: { project: r.project_id, episode: r.episode } }));
}

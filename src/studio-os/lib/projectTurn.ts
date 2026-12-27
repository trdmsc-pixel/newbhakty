import type { StudioGate, StudioProject } from "../types";

export type Turn = "you" | "client" | "making" | "leads" | "paused" | "delivered" | "lost";
/** Whose turn it is, in the order the day should be worked. */
export const TURNS: { id: Turn; label: string }[] = [
  { id: "you", label: "Needs you" }, { id: "client", label: "With the client" }, { id: "making", label: "In production" }, { id: "leads", label: "Leads and quotes" },
  { id: "paused", label: "Paused" }, { id: "delivered", label: "Delivered" }, { id: "lost", label: "Lost" },
];

export const nextStage = (stages: StudioGate[]) => stages.find((s) => s.status !== "approved" && s.status !== "skipped");

export function projectTurn(p: Pick<StudioProject, "status" | "closed_at" | "health">, stages: Pick<StudioGate, "status">[], unread: number): Turn {
  if (p.status === "lost") return "lost";
  if (unread > 0 && !p.closed_at) return "you";
  if (p.closed_at || p.status === "delivered" || p.status === "paid") return "delivered";
  if (p.status === "lead" || p.status === "quoted") return "leads";
  if (p.status === "on_hold" || p.status === "parked") return "paused";
  if (p.health === "late" || stages.some((s) => s.status === "revising")) return "you";
  if (stages.some((s) => s.status === "waiting_on_client")) return "client";
  return "making";
}

/** First known day of work and the day it is due. */
export function projectDates(p: Pick<StudioProject, "hard_deadline" | "promised_date" | "forecast_date">, stages: Pick<StudioGate, "started_at" | "sent_for_approval_at" | "approved_at">[]) {
  const days = stages.flatMap((s) => [s.started_at, s.sent_for_approval_at, s.approved_at]).filter(Boolean).map((d) => String(d).slice(0, 10)).sort();
  return { from: days[0] || null, to: p.hard_deadline || p.promised_date || p.forecast_date || null };
}

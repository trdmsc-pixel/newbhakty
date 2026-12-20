export const FUNNEL_STAGES = [
  { key: "website_view", label: "Viewed a page" },
  { key: "website_engaged", label: "Explored a film or contacted" },
  { key: "website_form_start", label: "Started a brief" },
  { key: "website_lead", label: "Submitted a brief" },
] as const;
export type FunnelStage = typeof FUNNEL_STAGES[number]["key"];
export type FunnelEvent = { action_name: string; timestamp: string; metadata?: { session?: string } | null };
export function funnelSessions(events: readonly FunnelEvent[]) {
  // Only count the next observed step in each session; this does not pretend
  // a lead from an unobserved session was a measured conversion.
  const frontier = new Map<string, number>();
  for (const event of [...events].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp))) {
    const session = event.metadata?.session;
    if (!session || !Number.isFinite(Date.parse(event.timestamp))) continue;
    const step = FUNNEL_STAGES.findIndex((s) => s.key === event.action_name);
    if (step < 0) continue;
    if (step === (frontier.get(session) ?? -1) + 1) frontier.set(session, step);
  }
  return FUNNEL_STAGES.map((stage, i) => ({ ...stage, count: [...frontier.values()].filter((j) => j >= i).length }));
}
export function leadStatus(value?: string) {
  const status = value?.trim().toLowerCase();
  return status === "replied" ? "Replied" : status === "archived" ? "Archived" : !status || status === "new" || status === "pending" ? "New" : value!.trim();
}
export function leadSla(created: string, status?: string, now = Date.now(), targetHours = 24) {
  if (leadStatus(status) !== "New") return { state: "closed", label: "—", ms: Infinity };
  const time = Date.parse(created);
  if (!Number.isFinite(time)) return { state: "unknown", label: "Unknown", ms: Infinity };
  const ms = time + targetHours * 3_600_000 - now;
  const hours = Math.max(1, Math.ceil(Math.abs(ms) / 3_600_000));
  return { state: ms <= 0 ? "late" : "open", label: ms <= 0 ? `${hours}h overdue` : `Due in ${hours}h`, ms };
}

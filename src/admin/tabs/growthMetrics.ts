export const FUNNEL_STAGES = [
  { key: "website_view", label: "Viewed a page" },
  { key: "website_engaged", label: "Explored a film or contacted" },
  { key: "website_form_start", label: "Started a brief" },
  { key: "website_lead", label: "Submitted a brief" },
] as const;
export const PLAY_STAGES = [
  FUNNEL_STAGES[0],
  { key:"website_play",label:"Played a film" },
  { key:"website_cta",label:"Clicked an enquiry CTA" },
  FUNNEL_STAGES[2], FUNNEL_STAGES[3],
] as const;
export type FunnelStage = typeof FUNNEL_STAGES[number]["key"];
export type FunnelEvent = { action_name: string; timestamp: string; metadata?: { session?: string; source?:string; device?:string; film?:string } | null };
export function funnelSessions(events: readonly FunnelEvent[], stages: readonly {key:string;label:string}[]=FUNNEL_STAGES) {
  // Only count the next observed step in each session; this does not pretend
  // a lead from an unobserved session was a measured conversion.
  const frontier = new Map<string, number>();
  for (const event of [...events].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp))) {
    const session = event.metadata?.session;
    if (!session || !Number.isFinite(Date.parse(event.timestamp))) continue;
    const step = stages.findIndex((s) => s.key === event.action_name);
    if (step < 0) continue;
    if (step === (frontier.get(session) ?? -1) + 1) frontier.set(session, step);
  }
  return stages.map((stage, i) => ({ ...stage, count: [...frontier.values()].filter((j) => j >= i).length }));
}
export function leadStatus(value?: string) {
  const status = value?.trim().toLowerCase();
  return status === "replied" || status === "in_progress" ? "Replied" : status === "archived" || status === "closed" ? "Archived" : !status || /^(new|viewed|pending)$/.test(status) ? "New" : value!.trim();
}
/** The database knows new, viewed, in_progress and closed. */
export function leadDbStatus(value: string) {
  return ({ Replied: "in_progress", Archived: "closed", New: "new" } as Record<string, string>)[leadStatus(value)] ?? value;
}
export function leadSla(created: string, status?: string, now = Date.now(), targetHours = 24) {
  if (leadStatus(status) !== "New") return { state: "closed", label: "—", ms: Infinity };
  const time = Date.parse(created);
  if (!Number.isFinite(time)) return { state: "unknown", label: "Unknown", ms: Infinity };
  const ms = time + targetHours * 3_600_000 - now;
  const hours = Math.max(1, Math.ceil(Math.abs(ms) / 3_600_000));
  return { state: ms <= 0 ? "late" : "open", label: ms <= 0 ? `${hours}h overdue` : `Due in ${hours}h`, ms };
}

export function breakdown(events: FunnelEvent[], field:"source"|"device"|"film") {
  const counts = new Map<string,Set<string>>();
  for(const {action_name,metadata} of events) {
    if(action_name!==(field==="film"?"website_play":"website_view") || !metadata?.session || !metadata[field]) continue;
    const label = metadata[field]!;
    const sessions = counts.get(label) || new Set<string>();
    sessions.add(metadata.session);
    counts.set(label,sessions);
  }
  return [...counts].map(([label,ids])=>({label,count:ids.size})).sort((a,b)=>b.count-a.count).slice(0,5);
}

export function leadCsv(rows:readonly Record<string,string | undefined>[]) {
  const fields=["full_name","company","email","phone","status","created_at","budget","grade_selected","duration","source","project_brief"];
  function cell(raw="") {
    const safe = /^[\s\x00-\x1f]*[=+@-]/.test(raw) ? "'"+raw : raw;
    return '"'+safe.replaceAll('"','""')+'"';
  }
  return [fields.join(","), ...rows.map(row=>fields.map(field=>cell(String(row[field]??""))).join(","))].join("\r\n");
}

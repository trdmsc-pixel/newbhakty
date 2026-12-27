/** The client's workspace, as plain data: what waits for them, what is with the studio, what is settled; and how far each change they asked for has come. */
export interface DAsset { id: string; project_id: string; kind: string; name: string; status: string; current_version_id: string | null; updated_at: string; episodes?: number[] | null }
export interface DVersion { id: string; asset_id: string; version: number; url: string | null; created_at: string }
export interface DGate { id: string; project_id: string; name: string; status: string; order_index: number; sent_for_approval_at: string | null; approved_at: string | null; needs_client_approval: boolean; episode?: number | null }
export interface DFile { id: string; project_id: string; gate_id: string | null; title: string; url: string; version: string | null; created_at: string; is_final: boolean }
export interface DTask { id: string; project_id: string; title: string; status: string; due_date: string | null; responsibility?: string }
export interface DRevision { id: string; project_id: string; gate_id: string | null; title: string; round: number; status: string; created_at: string }
/** One row of `portal_feedback`. */
export interface DFeedback {
  feedback_id: string; source_id: string; kind: string; project_id: string; author_name: string | null; title: string | null; body: string | null; created_at: string; decision: string | null;
  target_kind: string | null; target_id: string | null; version_id: string | null; timecode: number | null; episode: number | null; state: string; seen: boolean;
}

export type DeskGroup = "you" | "studio" | "shared" | "approved" | "final";
export interface DeskItem { id: string; ref: string; kind: "asset" | "gate" | "file" | "task" | "scope"; group: DeskGroup; title: string; note: string; url: string | null; at: string; episode: number | null }
export const DESK_GROUPS: { id: DeskGroup; label: string }[] = [
  { id: "you", label: "Waiting for you" }, { id: "studio", label: "With the studio" }, { id: "shared", label: "Shared with you" }, { id: "final", label: "Final files" }, { id: "approved", label: "Approved" },
];

const newest = <T extends { created_at: string }>(list: T[]) => [...list].sort((a, b) => b.created_at.localeCompare(a.created_at));
const gateName = (n: string) => n.replace(/^Ep \d+ · /, "");

export function deskItems(d: { assets: DAsset[]; versions: DVersion[]; gates: DGate[]; files: DFile[]; tasks: DTask[]; scope: { id: string; title: string; status: string; created_at: string }[]; kindLabel: (k: string) => string }): DeskItem[] {
  const out: DeskItem[] = [], used = new Set<string>();
  for (const g of d.gates) {
    if (g.status !== "waiting_on_client" && g.status !== "revising") continue;
    const cut = newest(d.files.filter((f) => f.gate_id === g.id && !f.is_final))[0];
    if (cut) used.add(cut.id);
    const mine = g.status === "waiting_on_client";
    out.push({ id: `gate:${g.id}`, ref: g.id, kind: "gate", group: mine ? "you" : "studio", title: gateName(g.name), note: mine ? "Review this stage" : "Your changes are being made", url: cut?.url ?? null, at: g.sent_for_approval_at || cut?.created_at || "", episode: g.episode ?? null });
  }
  for (const a of d.assets) {
    const v = d.versions.find((x) => x.id === a.current_version_id) || d.versions.find((x) => x.asset_id === a.id);
    const n = d.versions.filter((x) => x.asset_id === a.id).length, kind = d.kindLabel(a.kind);
    const group: DeskGroup = a.status === "in_review" ? "you" : a.status === "changes_requested" ? "studio" : "approved";
    out.push({ id: `asset:${a.id}`, ref: a.id, kind: "asset", group, title: a.name, note: `${kind}${n > 1 ? `, version ${v?.version ?? n}` : ""}`, url: v?.url ?? null, at: v?.created_at || a.updated_at, episode: a.episodes?.length === 1 ? a.episodes[0] : null });
  }
  for (const f of d.files) {
    if (used.has(f.id)) continue;
    const g = d.gates.find((x) => x.id === f.gate_id);
    out.push({ id: `file:${f.id}`, ref: f.id, kind: "file", group: f.is_final ? "final" : g?.status === "approved" ? "approved" : "shared", title: f.title, note: [f.version, g && gateName(g.name)].filter(Boolean).join(", ") || (f.is_final ? "Ready to download" : "Shared file"), url: f.url, at: f.created_at, episode: g?.episode ?? null });
  }
  for (const t of d.tasks) if (t.responsibility === "client" && t.status !== "done") out.push({ id: `task:${t.id}`, ref: t.id, kind: "task", group: "you", title: t.title, note: "To do", url: null, at: t.due_date || "", episode: null });
  for (const c of d.scope) if (["proposed", "submitted", "under_review", "accepted"].includes(c.status)) out.push({ id: `scope:${c.id}`, ref: c.id, kind: "scope", group: c.status === "proposed" ? "you" : "studio", title: c.title, note: c.status === "proposed" ? "Answer the studio’s proposal" : "Scope request", url: null, at: c.created_at, episode: null });
  // Stages first, because a whole stage holds up the film; then the newest work.
  const rank = { gate: 0, scope: 1, task: 2, asset: 3, file: 3 };
  const place = (g: DeskGroup) => DESK_GROUPS.findIndex((x) => x.id === g);
  return out.sort((a, b) => place(a.group) - place(b.group) || (a.group === "you" ? rank[a.kind] - rank[b.kind] : 0) || b.at.localeCompare(a.at));
}

export type ChangeStep = "sent" | "seen" | "working" | "ready" | "done";
export const CHANGE_STEPS: { id: Exclude<ChangeStep, "ready">; label: string }[] = [{ id: "sent", label: "Sent" }, { id: "seen", label: "Seen" }, { id: "working", label: "Working" }, { id: "done", label: "Done" }];
export const STEP_LABEL: Record<ChangeStep, string> = { sent: "Sent to the studio", seen: "Seen by the studio", working: "Being worked on", ready: "New version to check", done: "Done" };
export const STEP_AT: Record<ChangeStep, number> = { sent: 0, seen: 1, working: 2, ready: 2, done: 3 };
export interface Change { id: string; projectId: string; about: string; text: string; at: string; by: string | null; step: ChangeStep; item: string | null; timecode: number | null; episode: number | null }

const best = (a: ChangeStep, b: ChangeStep): ChangeStep => (STEP_AT[b] > STEP_AT[a] ? b : a);
const fromState = (state: string, seen: boolean): ChangeStep => (state === "resolved" ? "done" : state === "in_progress" ? "working" : state === "reviewing" || seen ? "seen" : "sent");
const fromTask = (s: string): ChangeStep => (s === "done" ? "done" : ["in_progress", "in_review", "revising"].includes(s) ? "working" : "sent");

/** Every change and note the client sent, newest first. A stage's notes are counted line by line, the way the studio works through them. */
export function changesOf(d: { feedback: DFeedback[]; revisions: DRevision[]; gates: DGate[]; assets: DAsset[]; versions: DVersion[]; files: DFile[] }): Change[] {
  const out: Change[] = [];
  const asked = d.feedback.filter((f) => f.kind === "approval" && f.decision === "changes_requested");
  const lines = new Set<string>();
  for (const r of d.revisions) {
    const g = d.gates.find((x) => x.id === r.gate_id);
    const from = asked.find((f) => f.target_id === r.gate_id && Math.abs(Date.parse(f.created_at) - Date.parse(r.created_at)) < 120_000);
    if (from) lines.add(from.feedback_id);
    let step = fromTask(r.status);
    if (from) step = best(step, fromState(from.state, from.seen));
    if (g?.status === "approved") step = "done";
    else if (g?.status === "waiting_on_client" && (g.sent_for_approval_at || "") > r.created_at) step = "ready";
    out.push({ id: `line:${r.id}`, projectId: r.project_id, about: g ? gateName(g.name) : "Project", text: r.title, at: r.created_at, by: from?.author_name ?? null, step, item: g ? `gate:${g.id}` : null, timecode: null, episode: g?.episode ?? null });
  }
  for (const f of d.feedback) {
    if (lines.has(f.feedback_id) || (f.kind === "approval" && f.decision !== "changes_requested")) continue;
    const text = (f.body || (f.kind === "change_request" ? f.title : "") || "Changes requested").trim();
    let step = fromState(f.state, f.seen), item: string | null = null;
    const asset = d.assets.find((a) => a.id === f.target_id), file = d.files.find((x) => x.id === f.target_id), gate = d.gates.find((g) => g.id === f.target_id);
    if (asset) {
      item = `asset:${asset.id}`;
      const approved = d.feedback.some((x) => x.kind === "approval" && x.target_id === asset.id && x.decision === "approved" && x.created_at > f.created_at);
      if (approved) step = "done";
      else if (step !== "done" && asset.status === "in_review" && d.versions.some((v) => v.asset_id === asset.id && v.created_at > f.created_at)) step = "ready";
    } else if (file) item = `file:${file.id}`;
    else if (gate) { item = `gate:${gate.id}`; if (gate.status === "approved") step = "done"; }
    else if (f.kind === "change_request") item = `scope:${f.target_id}`;
    out.push({ id: f.feedback_id, projectId: f.project_id, about: f.kind === "change_request" ? "Scope request" : gate ? gateName(gate.name) : f.title || "Shared work", text, at: f.created_at, by: f.author_name, step, item, timecode: f.timecode == null ? null : Number(f.timecode), episode: f.episode ?? null });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

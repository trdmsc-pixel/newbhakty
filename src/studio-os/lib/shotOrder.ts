/** The Cutting Room's shot list: every shot sorted by what it needs next, so the first thing in the list is the next thing to do. */
export type ShotState = "draft" | "ready" | "submitting" | "queued" | "processing" | "finalizing" | "generating" | "generated" | "approved" | "failed";
export type ShotGroupId = "you" | "running" | "ready" | "draft" | "approved";
export interface ShotIn { id: string; state: ShotState; takes: number; fixWaiting?: boolean }
export interface ShotPlace { id: string; index: number; group: ShotGroupId; reason: string }
export interface ShotGroup { id: ShotGroupId; label: string; shots: ShotPlace[] }

const LABEL: Record<ShotGroupId, string> = { you: "Needs you", running: "Generating", ready: "Ready to generate", draft: "Drafts", approved: "Approved" };
const RANK: ShotGroupId[] = ["you", "running", "ready", "draft", "approved"];
const takes = (n: number) => `${n} take${n === 1 ? "" : "s"}`;

/** What one shot needs, in a few words. An AI suggestion waiting for an answer comes before everything else. */
export function shotNeeds(s: ShotIn): { group: ShotGroupId; reason: string; first: number } {
  if (s.fixWaiting) return { group: "you", reason: "AI is waiting for you", first: 0 };
  switch (s.state) {
    case "failed": return { group: "you", reason: "Run failed", first: 1 };
    case "submitting": case "queued": return { group: "running", reason: "In the queue", first: 0 };
    case "processing": case "finalizing": case "generating": return { group: "running", reason: "Generating", first: 0 };
    case "approved": return { group: "approved", reason: s.takes ? takes(s.takes) : "Approved", first: 0 };
    case "generated": return { group: "you", reason: s.takes > 1 ? `Pick from ${takes(s.takes)}` : s.takes ? "Check 1 take" : "Check the result", first: 2 };
    case "draft": return { group: "draft", reason: "Draft", first: 0 };
    default: return { group: "ready", reason: "Ready", first: 0 };
  }
}

/** Groups in working order. `index` is the shot's place in the given list, which never changes. */
export function groupShots(shots: ShotIn[]): ShotGroup[] {
  const placed = shots.map((s, index) => ({ index, id: s.id, ...shotNeeds(s) }));
  return RANK.map((id) => ({
    id, label: LABEL[id],
    shots: placed.filter((p) => p.group === id).sort((a, b) => a.first - b.first || a.index - b.index).map(({ first: _first, ...p }) => p),
  })).filter((g) => g.shots.length > 0);
}

/** The next shot that needs the owner, after the open one; it goes round to the start. Null when nothing else is waiting. */
export function nextForYou(groups: ShotGroup[], openId: string | null): ShotPlace | null {
  const you = groups.find((g) => g.id === "you")?.shots || [];
  const at = you.findIndex((s) => s.id === openId);
  const next = at < 0 ? you[0] : you[(at + 1) % you.length];
  return next && next.id !== openId ? next : null;
}

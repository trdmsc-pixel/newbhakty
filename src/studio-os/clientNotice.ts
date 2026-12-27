/**
 * "Did the client hear about this?" — tells the owner, bottom-right, how each
 * client-facing action reached the client:
 *   🔔 + ✉️  portal ring and an email (sent ~1 min later)
 *   🔔       portal ring only
 *   🔕       silent: visible in the portal, no ring and no email
 * Rings/emails come from DB triggers (studio_portal_notifications), so we listen
 * to those rows; "silent" = a client-visible change with no notification after a few seconds.
 */
type Toast = (msg: string, tone?: "success" | "info" | "warn") => void;

const KIND_LABEL: Record<string, string> = {
  review_ready: "Ready for review",
  new_version: "New version",
  final_delivery: "Final files",
  message: "Message",
  stage_update: "Stage update",
  approved: "Approval",
  revision: "Revision",
};
const label = (n: any) => {
  const k = KIND_LABEL[n.kind] || String(n.kind || "Update").replace(/_/g, " ");
  return n.title ? `${k}: ${String(n.title).slice(0, 70)}` : k;
};

let toast: Toast | null = null;
export const setClientNoticeToast = (t: Toast) => {
  toast = t;
};

// Group notifications that arrive together (one action can ring several contacts).
let batch: any[] = [];
let batchTimer: number | null = null;
const recentProjects = new Map<string, number>();

// Emails we're waiting on (inserted as pending this session) — each reports its outcome once.
const awaitingEmail = new Set<string>();

export function onClientNotification(n: any) {
  if (n?.id && n.email_status === "pending") awaitingEmail.add(n.id);
  if (n?.project_id) recentProjects.set(n.project_id, Date.now());
  for (const [pid, w] of watches) if (!n?.project_id || pid === n.project_id) {
    window.clearTimeout(w);
    watches.delete(pid);
  }
  batch.push(n);
  if (batchTimer) return;
  batchTimer = window.setTimeout(() => {
    const items = batch;
    batch = [];
    batchTimer = null;
    const mail = items.some((x) => x.email_status === "pending");
    const what = [...new Set(items.map(label))].slice(0, 2).join(" · ");
    toast?.(
      mail ? `🔔✉️ Client notified — portal ring + email (sends in 1–2 min). ${what}` : `🔔 Client notified — portal ring only, no email. ${what}`,
      "info"
    );
  }, 1200);
}

export function onClientEmailStatus(n: any, _prev?: string) {
  if (!n?.id || !awaitingEmail.has(n.id) || n.email_status === "pending") return;
  awaitingEmail.delete(n.id);
  if (n.email_status === "sent") toast?.(`✉️ Email delivered to the client — ${label(n)}`, "success");
  else if (n.email_status === "failed") toast?.(`✉️ Email to the client failed — they still got the portal ring. ${label(n)}`, "warn");
  else if (n.email_status === "skipped") toast?.(`✉️ No email went out: the review was withdrawn, or this client is set to portal only. ${label(n)}`, "info");
}

const watches = new Map<string, number>();
/** Call after a change the client can see. If no ring arrives, say it was silent. */
export function expectClientNotice(projectId: string | null | undefined, what: string) {
  if (!projectId || !toast) return;
  const last = recentProjects.get(projectId) || 0;
  if (Date.now() - last < 3000) return;
  if (watches.has(projectId)) window.clearTimeout(watches.get(projectId));
  watches.set(
    projectId,
    window.setTimeout(() => {
      watches.delete(projectId);
      toast?.(`🔕 Silent — ${what} shows in the client portal, but the client wasn't rung or emailed.`, "info");
    }, 4000)
  );
}

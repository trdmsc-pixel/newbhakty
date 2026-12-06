/** Chat messages always stay in the portal, even if an older producer queued one. */
export function canEmailPortalNotification(n: { kind: string; title?: string | null; ref_id?: string | null }): boolean {
  if (n.kind === "review_ready" || n.kind === "new_version" || n.kind === "final_delivery") return true;
  // Before the dedicated chat experience, change proposals used kind "message"
  // as well. Preserve the existing opt-in and digest settings for those alerts.
  return n.kind === "message" && n.ref_id == null && !!n.title?.startsWith("Proposal ready: ");
}

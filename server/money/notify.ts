/**
 * Money notifications are written by the database (studio_money_notify) so every write path
 * creates them. This sends the web push for the ones not pushed yet and marks them.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { sendWebPushToAll } from "../studioOsRoutes.js";

export async function pushPendingMoneyNotifications(sb: SupabaseClient): Promise<number> {
  const since = new Date(Date.now() - 36 * 3600_000).toISOString();
  const { data } = await sb
    .from("studio_notifications")
    .select("id, kind, title, body, url")
    .like("kind", "money_%")
    .eq("sent_push", false)
    .gte("created_at", since)
    .order("created_at")
    .limit(10);
  let sent = 0;
  for (const n of data || []) {
    // Claim first so two callers never push the same one twice.
    const { data: claimed } = await sb.from("studio_notifications").update({ sent_push: true }).eq("id", n.id).eq("sent_push", false).select("id");
    if (!claimed?.length) continue;
    try {
      const r = await sendWebPushToAll(sb, { title: n.title, body: n.body || "", url: n.url || "/studio-os/money", tag: `money-${n.id}` });
      if (r.sent > 0) sent += 1;
      else await sb.from("studio_notifications").update({ sent_push: false }).eq("id", n.id);
    } catch {
      await sb.from("studio_notifications").update({ sent_push: false }).eq("id", n.id);
    }
  }
  return sent;
}

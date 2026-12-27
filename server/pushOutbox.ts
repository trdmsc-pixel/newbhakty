/**
 * Every row in studio_notifications that was not pushed yet goes to the owner's devices, whoever wrote it
 * (client portal functions, money, forecasts, leads). Before this, only some writers sent a push, and
 * anything at night was dropped. Rows wait through the quiet hours and go out at 8 am.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { inQuietHours, sendWebPushToAll } from "./studioOsRoutes.js";

const host = (endpoint: string) => { try { const u = new URL(endpoint); return u.protocol === "https:" ? u.hostname : ""; } catch { return ""; } };
export const isAppleEndpoint = (e: string) => /(^|\.)push\.apple\.com$/.test(host(e));
/** The push services browsers really use; the server never posts to any other address. */
export const isPushEndpoint = (e: string) => isAppleEndpoint(e) || /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[\w-]+(\.[\w-]+)*\.notify\.windows\.com)$/.test(host(e));

interface Row { id: string; kind: string; title: string; body: string | null; url: string | null }
export interface OutboxMessage { title: string; body: string; url: string; tag: string; kind?: string }

/** A client update's link also names the update, so pressing the alert opens exactly what it is about. */
const named = (n: Row) => { const url = n.url || "/studio-os"; return n.kind.startsWith("portal_") && url.startsWith("/studio-os") ? `${url}${url.includes("?") ? "&" : "?"}update=${n.id}` : url; };

/** Up to three go out one by one; more become one summary, so a phone never buzzes ten times in a row. */
export function outboxMessages(rows: Row[], confidentialCodes: Set<string>): OutboxMessage[] {
  const all = rows.map((n) => {
    const secret = confidentialCodes.has(String(n.title).split(" — ")[0].trim());
    return { title: secret ? "Confidential project: new update" : n.title, body: secret ? "Open Studio OS to see it." : n.body || "", url: named(n), tag: `note-${n.id}`, kind: n.kind };
  });
  if (all.length <= 3) return all;
  return [{ title: `${all.length} updates in Studio OS`, body: [...all.slice(0, 3).map((m) => m.title), `+${all.length - 3} more`].join("\n"), url: "/studio-os", tag: `notes-${rows[0].id}` }];
}

/** A meeting does not wait for the morning: its reminders go out at any hour, each on its own, and never late. */
async function drainMeetings(sb: SupabaseClient): Promise<void> {
  const { data } = await sb.from("studio_notifications").select("id").eq("sent_push", false).eq("kind", "meeting_soon").is("read_at", null).gte("created_at", new Date(Date.now() - 15 * 60_000).toISOString()).limit(10);
  if (!data?.length) return;
  const { data: rows } = await sb.from("studio_notifications").update({ sent_push: true }).in("id", data.map((r) => r.id)).eq("sent_push", false).select("id,kind,title,body,url");
  for (const n of (rows || []) as Row[]) await sendWebPushToAll(sb, { title: n.title, body: n.body || "", url: named(n), tag: `note-${n.id}` }, { ignoreQuietHours: true });
}

export async function drainOutbox(sb: SupabaseClient): Promise<{ sent: number; waiting?: number }> {
  await drainMeetings(sb).catch((e) => console.error("[push] meetings", e?.message));
  if (inQuietHours()) return { sent: 0 };
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const { data, error } = await sb.from("studio_notifications").select("id").eq("sent_push", false).not("kind", "in", "(test_push,meeting_soon)").is("read_at", null).gte("created_at", since).limit(100);
  if (error) throw new Error(error.message);
  if (!data?.length) return { sent: 0 };
  // Claim first, so two callers never push the same one twice.
  const { data: rows } = await sb.from("studio_notifications").update({ sent_push: true }).in("id", data.map((r) => r.id)).eq("sent_push", false).select("id,kind,title,body,url,created_at");
  if (!rows?.length) return { sent: 0 };
  rows.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const { data: hidden } = await sb.from("studio_projects").select("code,is_confidential,studio_clients(is_confidential)");
  const codes = new Set(((hidden || []) as any[]).filter((p) => p.is_confidential || p.studio_clients?.is_confidential).map((p) => String(p.code)));
  let sent = 0, failed = 0;
  for (const m of outboxMessages(rows, codes)) { const r = await sendWebPushToAll(sb, m); sent += r.sent; failed += r.failed; }
  if (!sent && failed) {
    // No device could be reached: try again for an hour, then leave it in the bell.
    const again = rows.filter((r) => Date.now() - Date.parse(r.created_at) < 3600_000).map((r) => r.id);
    if (again.length) await sb.from("studio_notifications").update({ sent_push: false }).in("id", again);
    return { sent: 0, waiting: again.length };
  }
  return { sent };
}

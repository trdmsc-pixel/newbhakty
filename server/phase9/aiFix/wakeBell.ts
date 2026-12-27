/**
 * For AIs that cannot be woken (Muse and others): a private address that answers with one number,
 * how many requests are waiting for it. The AI looks at it on its own schedule.
 */
import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { waitingMail } from "./mail.js";

export const BELL_TOKEN = /^[A-Za-z0-9_-]{43}$/;
export const newBell = () => { const token = crypto.randomBytes(32).toString("base64url"); return { token, hash: bellHash(token) }; };
export const bellHash = (t: string) => crypto.createHash("sha256").update(t).digest("hex");

export async function ringBell(sb: SupabaseClient, token: string): Promise<number | null> {
  if (!BELL_TOKEN.test(token)) return null;
  const { data: t } = await sb.from("studio_ai_wake_targets").select("ai_key,enabled").eq("bell_hash", bellHash(token)).maybeSingle();
  if (!t) return null;
  await sb.from("studio_ai_wake_targets").update({ last_check_at: new Date().toISOString() }).eq("ai_key", (t as any).ai_key);
  if (!(t as any).enabled) return 0;
  const { count } = await sb.from("studio_ai_fix_requests").select("id", { count: "exact", head: true }).eq("ai_key", (t as any).ai_key).in("status", ["queued", "called", "redirected", "failed"]);
  return (count || 0) + (await waitingMail((t as any).ai_key));
}

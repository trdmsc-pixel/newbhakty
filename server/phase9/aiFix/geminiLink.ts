/** Is Gemini's caller set up on the owner's Mac, and is that Mac holding the line right now? */
import type { SupabaseClient } from "@supabase/supabase-js";

export const MAC = "mac", GEMINI_KEY = "gemini", TARGETS = "studio_ai_wake_targets";
/** The caller asks again at least every half minute. */
export const HERE_MS = 75_000;
export const holding = (t: { last_check_at?: string | null } | null | undefined, now = Date.now()) => !!t?.last_check_at && now - new Date(t.last_check_at).getTime() < HERE_MS;

export async function geminiLink(sb: SupabaseClient | null): Promise<{ connected: boolean; online: boolean }> {
  if (!sb) return { connected: false, online: false };
  const [{ data: t }, { data: c }] = await Promise.all([
    sb.from(TARGETS).select("fire_url,enabled,last_check_at").eq("ai_key", GEMINI_KEY).maybeSingle(),
    sb.from("studio_mcp_access_clients").select("id").eq("provider", "gemini").eq("name", MAC_CLIENT).is("revoked_at", null).not("grant_id", "is", null).limit(1),
  ]);
  const connected = (t as any)?.fire_url === MAC && (t as any)?.enabled !== false && !!c?.length;
  return { connected, online: connected && holding(t as any) };
}
export const MAC_CLIENT = "Gemini on Mac";

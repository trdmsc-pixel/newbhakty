/**
 * Follows renders when Studio OS is closed and keeps one phone notification up to date.
 *
 * Called each minute through /api/cron/push (server/pushRoutes.ts), only while something renders.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { inQuietHours, sendWebPushEach } from "../studioOsRoutes.js";
import { isAppleEndpoint } from "../pushOutbox.js";
import { pollPrompt } from "./promptGenerate.js";
import { emptyState, planRenderPush, type EndedRow, type PushPlan, type PushState } from "./renderPushPlan.js";
import { runThumb, type GenRun } from "../../src/studio-os/prompts/genRuns.js";
import { GEN_LIVE } from "../../src/studio-os/prompts/genLive.js";
import { typicalSecs } from "../../src/studio-os/prompts/genEstimate.js";

const FIELDS = "id,code,title,kind,project_id,generation,results,archived_at";
const within = <T>(p: Promise<T>, ms: number) => { let t: ReturnType<typeof setTimeout>; return Promise.race([p, new Promise<never>((_, no) => { t = setTimeout(() => no(new Error("Too slow")), ms); })]).finally(() => clearTimeout(t)); };

export async function runRenderPush(sb: SupabaseClient, now = Date.now()) {
  const { data: row, error } = await sb.from("studio_render_push").select("state,version").eq("id", 1).maybeSingle();
  if (error || !row) throw new Error(error?.message || "Render notifications are not set up.");
  const prev: PushState = { ...emptyState(), ...(row.state as Partial<PushState>) };

  const liveRows = async () => {
    const { data, error: e } = await sb.from("studio_prompts").select(FIELDS).in("generation->>status", GEN_LIVE).is("archived_at", null).order("updated_at", { ascending: false }).limit(20);
    if (e) throw new Error(e.message);
    return ((data || []) as any[]).filter((p) => p.generation?.job_ids?.length && now - Date.parse(p.generation.started_at || "") < 6 * 3600_000);
  };
  // An open Studio OS already asks every few seconds; only look at the runs nobody is watching.
  const alone = (await liveRows()).filter((p) => now - (Date.parse(p.generation.updated_at || "") || 0) > 40_000);
  await Promise.allSettled(alone.map((p) => within(pollPrompt(sb, p.id, false), 35_000)));

  const rows = await liveRows();
  const { data: past } = await sb.from("studio_prompts").select("kind,generation").eq("generation->>status", "completed").order("updated_at", { ascending: false }).limit(80);
  const live: GenRun[] = rows.map((p) => {
    const kind = p.kind === "image" ? "image" : "video";
    return { id: p.id, code: String(p.code || "Prompt"), title: p.title || "", projectId: p.project_id, kind, gen: p.generation, typical: typicalSecs(p.generation, kind, (past || []) as any[]) };
  });
  const gone = prev.runs.filter((r) => !live.some((l) => l.id === r.id)).map((r) => r.id);
  let ended: EndedRow[] = [];
  if (gone.length) {
    const { data, error: e } = await sb.from("studio_prompts").select(FIELDS).in("id", gone);
    if (e) throw new Error(e.message);
    ended = ((data || []) as any[]).filter((p) => !p.archived_at).map((p) => ({ id: p.id, started: String(p.generation?.started_at || ""), status: String(p.generation?.status || ""), image: runThumb(p.results, p.kind) }));
  }
  const plan = planRenderPush(prev, live, ended, Date.now());
  // Claim this step first, so two overlapping calls never send the same news twice.
  const { data: mine } = await sb.from("studio_render_push").update({ state: plan.state, version: row.version + 1, updated_at: new Date().toISOString() }).eq("id", 1).eq("version", row.version).select("id");
  if (!mine?.length) return { polled: alone.length, live: live.length, sent: 0, skipped: "another call is handling it" };
  if (!plan.apple && !plan.chrome) return { polled: alone.length, live: live.length, sent: 0 };

  const shown: string[] = [];
  const out = await sendWebPushEach(sb, (sub) => {
    const send = forDevice(sub, plan, Date.now(), inQuietHours());
    if (send && plan.key) shown.push(sub.id);
    return send;
  });
  if (shown.length) await sb.from("studio_push_subscriptions").update({ render_key: plan.key }).in("id", shown);
  return { polled: alone.length, live: live.length, sent: out.sent, failed: out.failed, skipped: out.skippedReason };
}

/** What this device gets now, or null. Nothing while Studio OS is open on it: the app shows its own rings. */
export function forDevice(sub: any, plan: PushPlan, now: number, night: boolean) {
  const since = (t?: string | null) => (t ? now - Date.parse(t) : Infinity);
  if (sub.render_updates === false || since(sub.open_at) < 100_000) return null;
  const isApple = isAppleEndpoint(sub.endpoint);
  const note = isApple ? plan.apple : plan.chrome;
  if (!note) return null;
  // At night only someone who used Studio OS here in the last two hours is clearly awake.
  const quiet = night && since(sub.used_at) > 2 * 3600_000;
  if (quiet && isApple) return null;
  if (note.progress) {
    if (isApple && sub.render_key === plan.key) return null; // told already; Apple alerts on every push
    if (sub.render_muted_at && Date.parse(sub.render_muted_at) >= Number(plan.key)) return null;
  }
  return {
    payload: { ...note, silent: note.silent || quiet, tag: "renders", renders: true, mustShow: isApple },
    // Old progress is worthless, a result is not. The topic replaces one that is still waiting to be delivered.
    options: { TTL: note.progress ? (isApple ? 600 : 90) : 21_600, topic: "renders", urgency: "high" as const },
  };
}

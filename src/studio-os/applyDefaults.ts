// Settings → Generation matrix defaults flow into every prompt that has not been generated yet,
// across all projects and episodes. Generated (or generating / approved) prompts keep the
// settings they were made with. Shared by the app and the Studio OS MCP connector.
import type { SupabaseClient } from "@supabase/supabase-js";
import { DECK_RESOLUTIONS, type DeckKind, type DeckPrefs, type GenDefaults } from "./workspacePrefs.js";

export interface ModelSpec { server_id: string; model_id: string; kind?: string; duration_min?: number | null; duration_max?: number | null; duration_options?: unknown; resolutions?: string[] | null }
export interface PendingPrompt { id: string; kind: string; status: string; tool?: string | null; results?: unknown[] | null; generation?: any; settings?: Record<string, any> | null; archived_at?: string | null }

const DONE = new Set(["generating", "generated", "approved"]);
/** Not generated yet: no results, nothing running, not marked generated/approved. */
export const isPending = (p: PendingPrompt) =>
  !p.archived_at && !DONE.has(p.status) && !(Array.isArray(p.results) && p.results.length) && !["processing", "queued", "running"].includes(p.generation?.status);

const toolFor = (name?: string) => (/higgsfield/i.test(name || "") ? "higgsfield" : /pixverse/i.test(name || "") ? "pixverse" : "any");

/** Keep the prompt's duration inside what the (new) model can make; images have none. */
export function fitDuration(current: string | undefined, kind: string, spec?: ModelSpec | null): string | undefined {
  if (kind !== "video") return undefined;
  const secs = parseInt(String(current || ""), 10) || 5;
  if (!spec) return `${secs}s`;
  const opts = (Array.isArray(spec.duration_options) ? spec.duration_options : []).map((x) => parseInt(String(x), 10)).filter((n) => n > 0);
  if (opts.length) return `${opts.reduce((a, b) => (Math.abs(b - secs) < Math.abs(a - secs) ? b : a))}s`;
  const lo = spec.duration_min || 1, hi = spec.duration_max || Math.max(lo, secs);
  return `${Math.min(hi, Math.max(lo, secs))}s`;
}
const fitResolution = (want: string, spec?: ModelSpec | null) => {
  const list = spec?.resolutions?.filter(Boolean) || [];
  if (!list.length || list.includes(want)) return want;
  const i = DECK_RESOLUTIONS.indexOf(want);
  return list.reduce((a, b) => (Math.abs(DECK_RESOLUTIONS.indexOf(b) - i) < Math.abs(DECK_RESOLUTIONS.indexOf(a) - i) ? b : a));
};

/** A prompt's settings with this kind's defaults applied (engine, model, aspect, resolution; duration fitted). */
export function applyDefaults(settings: Record<string, any> | null | undefined, kind: DeckKind, g: GenDefaults, specs: ModelSpec[]): Record<string, any> {
  const s: Record<string, any> = { ...(settings || {}) };
  if (g.engine && s.mcp !== g.engine) { s.mcp = g.engine; if (!g.model) delete s.model; }
  if (g.model) s.model = g.model;
  const spec = specs.find((m) => m.server_id === s.mcp && m.model_id === s.model) || null;
  if (g.aspect) s.aspect = g.aspect;
  if (g.resolution) s.resolution = fitResolution(g.resolution, spec);
  const d = fitDuration(s.duration, kind, spec);
  if (d) s.duration = d; else delete s.duration;
  return s;
}

/** Push the given kinds' defaults into every pending prompt. Returns how many prompts changed. */
export async function applyDefaultsToPending(sb: SupabaseClient, prefs: DeckPrefs, kinds: DeckKind[]): Promise<number> {
  if (!kinds.length) return 0;
  const [{ data: prompts, error }, { data: specs }, { data: servers }] = await Promise.all([
    sb.from("studio_prompts").select("id,kind,status,tool,results,generation,settings,archived_at").in("kind", kinds).is("archived_at", null).limit(5000),
    sb.from("studio_mcp_models").select("server_id,model_id,kind,duration_min,duration_max,duration_options,resolutions"),
    sb.from("studio_mcp_servers").select("id,name"),
  ]);
  if (error || !prompts) return 0;
  let n = 0;
  for (const p of (prompts as PendingPrompt[]).filter(isPending)) {
    const kind = (p.kind === "image" ? "image" : "video") as DeckKind;
    const next = applyDefaults(p.settings, kind, prefs[kind], (specs || []) as ModelSpec[]);
    if (JSON.stringify(next) === JSON.stringify(p.settings || {})) continue;
    const srv = (servers || []).find((x: any) => x.id === next.mcp);
    const patch: Record<string, unknown> = { settings: next };
    if (srv) patch.tool = toolFor(srv.name);
    const { error: e } = await sb.from("studio_prompts").update(patch).eq("id", p.id);
    if (!e) n++;
  }
  return n;
}

/** Which kinds' generation defaults differ between two saves. */
export const changedKinds = (a: DeckPrefs, b: DeckPrefs): DeckKind[] =>
  (["image", "video"] as DeckKind[]).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));

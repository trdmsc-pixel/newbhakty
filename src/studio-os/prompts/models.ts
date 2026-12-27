/**
 * Generation models and their reference rules, matched to the Higgsfield MCP's model catalog
 * (models_explore, Dec 2026). `hf` is the model id passed to Higgsfield's generate_video/generate_image.
 * Reference media go to the MCP as medias: [{ role, value: <Higgsfield media_id> }].
 */
import { decodeFuserSchema, type FuserSchema } from "./fuserSchema.js";

export type RefType = "image" | "video" | "audio";
export type RefRole = "image_references" | "start_image" | "end_image" | "video_references" | "audio_references";

export interface ModelSpec {
  id: string;
  label: string;
  kind: "video" | "image";
  via: "Higgsfield" | "PixVerse" | "Any";
  hf?: string;
  limits: Record<RefType, number>; // images count image_references + start_image + end_image
  total: number | null;
  duration?: { min: number; max: number };
  resolutions?: string[];
  frames?: boolean; // supports start_image / end_image
  verified: boolean;
  note?: string;
  fuserSchema?: FuserSchema;
}

export const MODELS: ModelSpec[] = [
  { id: "seedance-2.5", label: "Seedance 2.5", kind: "video", via: "Higgsfield", hf: "seedance_2_5", limits: { image: 30, video: 10, audio: 10 }, total: null, duration: { min: 4, max: 30 }, resolutions: ["480p", "720p", "1080p", "4k"], frames: true, verified: true, note: "Omni-reference: @image1… map to image_references in order. Start/end frames are separate." },
  { id: "seedance-2.5-flash", label: "Seedance 2.5 Flash", kind: "video", via: "Higgsfield", hf: "seedance_2_5_flash", limits: { image: 10, video: 5, audio: 5 }, total: null, duration: { min: 4, max: 30 }, resolutions: ["480p", "720p"], frames: true, verified: true },
  { id: "seedance-2.0", label: "Seedance 2.0", kind: "video", via: "Higgsfield", hf: "seedance_2_0", limits: { image: 9, video: 3, audio: 3 }, total: null, duration: { min: 4, max: 15 }, resolutions: ["480p", "720p", "1080p", "4k"], frames: true, verified: true, note: "Ref video/audio 2–15 s each; audio needs at least one image or video reference." },
  { id: "seedance-2.0-mini", label: "Seedance 2.0 Mini", kind: "video", via: "Higgsfield", hf: "seedance_2_0_mini", limits: { image: 9, video: 3, audio: 3 }, total: null, duration: { min: 4, max: 15 }, resolutions: ["480p", "720p"], frames: true, verified: true },
  { id: "pixverse", label: "PixVerse", kind: "video", via: "PixVerse", limits: { image: 3, video: 0, audio: 0 }, total: 3, duration: { min: 5, max: 8 }, verified: false, note: "Default PixVerse limits — sync PixVerse models for exact ones." },
  { id: "any", label: "Any model", kind: "video", via: "Any", limits: { image: 99, video: 99, audio: 99 }, total: null, duration: { min: 1, max: 30 }, verified: true, note: "No limit checks." },
];

export const modelById = (id?: string) => MODELS.find((m) => m.id === id || (m.hf && m.hf === id)) || MODELS[MODELS.length - 1];

/** A row of studio_mcp_models — the per-MCP catalog shown in the composer. */
export interface McpModelRow {
  id: string; server_id: string; model_id: string; label: string; kind: "video" | "image" | "agent";
  limits: Partial<Record<RefType, number>>; roles: string[]; frames: boolean;
  duration_min: number | null; duration_max: number | null; duration_options: number[] | null;
  resolutions: string[]; aspect_ratios: string[]; aspect_unverified?: string[] | null; credits_per_second: Record<string, number>;
  credit_unit: string; notes: string | null; enabled: boolean; position: number; source: string;
  free_mode?: "unlimited" | "relax" | null;
}

/** Turn a catalog row into the ModelSpec the reference tray / slider / payload builder use. */
export function specFromRow(r: McpModelRow, via: string): ModelSpec & { options?: number[] | null; aspects?: string[]; aspectsUnverified?: string[]; cps?: Record<string, number>; unit?: string; freeMode?: "unlimited" | "relax" | null } {
  const known = r.limits && Object.keys(r.limits).length > 0;
  return {
    id: r.model_id,
    label: r.label,
    kind: r.kind === "image" ? "image" : "video",
    via: (via as ModelSpec["via"]) || "Any",
    hf: /higgsfield/i.test(via) ? r.model_id : undefined,
    limits: { image: r.limits?.image ?? (known ? 0 : 99), video: r.limits?.video ?? (known ? 0 : 99), audio: r.limits?.audio ?? (known ? 0 : 99) },
    total: null,
    duration: r.duration_options?.length ? { min: Math.min(...r.duration_options), max: Math.max(...r.duration_options) } : r.duration_min || r.duration_max ? { min: r.duration_min || 1, max: r.duration_max || 30 } : undefined,
    resolutions: r.resolutions?.length ? r.resolutions : undefined,
    frames: r.frames,
    verified: known,
    note: r.notes || undefined,
    fuserSchema: decodeFuserSchema(r.roles),
    options: r.duration_options,
    aspects: r.aspect_ratios?.length ? r.aspect_ratios : undefined,
    aspectsUnverified: r.aspect_unverified?.length ? r.aspect_unverified : undefined,
    cps: r.credits_per_second || {},
    unit: r.credit_unit || "credits",
    freeMode: r.free_mode || null,
  };
}

/** Credits for a run: price per second at this resolution (or "default") × seconds. null when unknown. */
export function creditsFor(cps: Record<string, number> | undefined, resolution: string | undefined, seconds: number) {
  if (!cps) return null;
  const rate = (resolution && cps[resolution]) ?? cps.default ?? (Object.keys(cps).length === 1 ? Object.values(cps)[0] : undefined);
  if (rate == null) return null;
  return { rate, total: Math.round(rate * seconds * 100) / 100 };
}

export interface PromptRef {
  fuser_socket?: string; // explicit Fuser node input role, never used by other connectors
  key: string; // image1, video2, audio1 — how the prompt mentions it
  type: RefType;
  role?: RefRole; // image: image_references (default) | start_image | end_image
  url?: string; // public https link (preview; Claude imports it with media_import_url)
  media_id?: string; // Higgsfield media id — what generate_video actually receives
  mirror_url?: string; // our own stable copy, made when another MCP had to fetch it
  mcp_ids?: Record<string, string>; // other MCPs' own asset ids, keyed by studio_mcp_servers.id (e.g. PixVerse asset_id)
  source?: string;
  label?: string;
}

export const ROLE_FOR: Record<RefType, RefRole> = { image: "image_references", video: "video_references", audio: "audio_references" };
export const roleOf = (r: PromptRef): RefRole => (r.type === "image" && (r.role === "start_image" || r.role === "end_image") ? r.role : ROLE_FOR[r.type]);

/** @image1 · @Image 2 · @video3 · @audio1 */
export const MENTION_RE = /@(image|video|audio)\s?(\d+)/gi;
export const mentionKey = (type: string, n: string) => `${type.toLowerCase()}${n}`;
const keyNum = (k: string) => Number(k.replace(/\D/g, "")) || 0;

export function nextKey(refs: PromptRef[], type: RefType) {
  const used = new Set(refs.map((r) => r.key));
  let n = 1;
  while (used.has(`${type}${n}`)) n++;
  return `${type}${n}`;
}

export function refUsage(refs: PromptRef[], model: ModelSpec) {
  const count = { image: 0, video: 0, audio: 0 } as Record<RefType, number>;
  refs.forEach((r) => (count[r.type] += 1));
  const over = (Object.keys(count) as RefType[]).filter((t) => count[t] > model.limits[t]);
  const total = refs.length;
  return { count, over, total, overTotal: model.total != null && total > model.total };
}

/**
 * The exact generate_video params for Higgsfield's MCP. medias are ordered by key number so
 * @image1 is the first image_references entry, @image2 the second, and so on.
 * References that only have a URL are listed in `import` — Claude imports them first
 * (media_import_url) and puts the returned media_id in their place.
 */
const HF_QUALITY_PARAM = /^(soul|seedream_v4_5$|seedream_v5_lite$|openai_hazel$|ideogram_4_6_precise_edit$|ideogram_vector$)/;
export function higgsfieldPayload(p: { prompt: string; kind: string; settings?: Record<string, any>; references?: PromptRef[] }) {
  // A live catalog ID may not be in the bundled fallback list. Preserve its
  // selected duration instead of applying the generic “Any model” 30s cap.
  const id = p.settings?.model;
  const m = MODELS.find((spec) => spec.id === id || (spec.hf && spec.hf === id));
  const rank = (r: PromptRef) => (r.type === "image" ? (roleOf(r) === "image_references" ? 0 : 1) : r.type === "video" ? 2 : 3);
  const refs = [...(p.references || [])].sort((a, b) => rank(a) - rank(b) || keyNum(a.key) - keyNum(b.key));
  const medias = refs.map((r) => ({ role: roleOf(r), value: r.media_id || `<import:${r.key}>` }));
  const params: Record<string, unknown> = { model: m?.hf || p.settings?.model || "<choose model>", prompt: p.prompt };
  if (p.kind === "video") {
    const d = parseInt(String(p.settings?.duration || ""), 10);
    if (d) params.duration = m?.duration ? Math.min(m.duration.max, Math.max(m.duration.min, d)) : d;
    if (m?.hf?.startsWith("seedance_2_5")) params.mode = medias.length ? "omni_reference" : "t2v";
  }
  if (p.settings?.aspect) params.aspect_ratio = p.settings.aspect;
  // Most Higgsfield models take `resolution` (1k/2k/4k, 720p…); Soul-family and a few others call the same tier `quality`.
  if (p.settings?.resolution) params[HF_QUALITY_PARAM.test(String(params.model)) ? "quality" : "resolution"] = p.settings.resolution;
  if (medias.length) params.medias = medias;
  if (p.settings?.free) params.use_unlim = true; // Higgsfield Unlimited — only honoured when Claude chat / Cowork runs it
  const toImport = refs.filter((r) => !r.media_id && r.url).map((r) => ({ key: r.key, url: r.url, type: r.type }));
  return { params, import: toImport };
}

/** Move a reference, then renumber each type by position (1st image = @image1 …). Returns the old→new key map. */
export function reorderRefs(refs: PromptRef[], from: number, to: number): { refs: PromptRef[]; map: Record<string, string> } {
  const list = [...refs];
  const [moved] = list.splice(from, 1);
  list.splice(Math.max(0, Math.min(list.length, to)), 0, moved);
  const n: Record<string, number> = {};
  const map: Record<string, string> = {};
  const out = list.map((r) => {
    n[r.type] = (n[r.type] || 0) + 1;
    const key = `${r.type}${n[r.type]}`;
    if (key !== r.key) map[r.key] = key;
    return { ...r, key };
  });
  return { refs: out, map };
}
/** Rewrite @image2 → @image1 etc. in one pass, so swapped keys never collide. */
export const remapMentions = (text: string | null | undefined, map: Record<string, string>) =>
  !text ? text || "" : text.replace(/@(image|video|audio)(\d+)\b/g, (m, t: string, d: string) => (map[t + d] ? "@" + map[t + d] : m));

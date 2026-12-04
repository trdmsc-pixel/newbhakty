/**
 * Generation models and their reference rules, matched to the Higgsfield MCP's model catalog
 * (models_explore, Dec 2026). `hf` is the model id passed to Higgsfield's generate_video/generate_image.
 * Reference media go to the MCP as medias: [{ role, value: <Higgsfield media_id> }].
 */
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
}

export const MODELS: ModelSpec[] = [
  { id: "seedance-2.5", label: "Seedance 2.5", kind: "video", via: "Higgsfield", hf: "seedance_2_5", limits: { image: 30, video: 10, audio: 10 }, total: null, duration: { min: 4, max: 30 }, resolutions: ["480p", "720p", "1080p", "4k"], frames: true, verified: true, note: "Omni-reference: @image1… map to image_references in order. Start/end frames are separate." },
  { id: "seedance-2.5-flash", label: "Seedance 2.5 Flash", kind: "video", via: "Higgsfield", hf: "seedance_2_5_flash", limits: { image: 10, video: 5, audio: 5 }, total: null, duration: { min: 4, max: 30 }, resolutions: ["480p", "720p"], frames: true, verified: true },
  { id: "seedance-2.0", label: "Seedance 2.0", kind: "video", via: "Higgsfield", hf: "seedance_2_0", limits: { image: 9, video: 3, audio: 3 }, total: null, duration: { min: 4, max: 15 }, resolutions: ["480p", "720p", "1080p", "4k"], frames: true, verified: true, note: "Ref video/audio 2–15 s each; audio needs at least one image or video reference." },
  { id: "seedance-2.0-mini", label: "Seedance 2.0 Mini", kind: "video", via: "Higgsfield", hf: "seedance_2_0_mini", limits: { image: 9, video: 3, audio: 3 }, total: null, duration: { min: 4, max: 15 }, resolutions: ["480p", "720p"], frames: true, verified: true },
  { id: "pixverse", label: "PixVerse", kind: "video", via: "PixVerse", limits: { image: 3, video: 0, audio: 0 }, total: 3, duration: { min: 5, max: 8 }, verified: false, note: "PixVerse MCP isn't connected in this workspace yet — Claude reads its own schema when generating." },
  { id: "any", label: "Any model", kind: "video", via: "Any", limits: { image: 99, video: 99, audio: 99 }, total: null, duration: { min: 1, max: 30 }, verified: true, note: "No limit checks." },
];

export const modelById = (id?: string) => MODELS.find((m) => m.id === id) || MODELS[MODELS.length - 1];

export interface PromptRef {
  key: string; // image1, video2, audio1 — how the prompt mentions it
  type: RefType;
  role?: RefRole; // image: image_references (default) | start_image | end_image
  url?: string; // public https link (preview; Claude imports it with media_import_url)
  media_id?: string; // Higgsfield media id — what generate_video actually receives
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
export function higgsfieldPayload(p: { prompt: string; kind: string; settings?: Record<string, any>; references?: PromptRef[] }) {
  const m = modelById(p.settings?.model);
  const rank = (r: PromptRef) => (r.type === "image" ? (roleOf(r) === "image_references" ? 0 : 1) : r.type === "video" ? 2 : 3);
  const refs = [...(p.references || [])].sort((a, b) => rank(a) - rank(b) || keyNum(a.key) - keyNum(b.key));
  const medias = refs.map((r) => ({ role: roleOf(r), value: r.media_id || `<import:${r.key}>` }));
  const params: Record<string, unknown> = { model: m.hf || p.settings?.model || "<choose model>", prompt: p.prompt };
  if (p.kind === "video") {
    const d = parseInt(String(p.settings?.duration || ""), 10);
    if (d) params.duration = m.duration ? Math.min(m.duration.max, Math.max(m.duration.min, d)) : d;
    if (m.hf?.startsWith("seedance_2_5")) params.mode = medias.length ? "omni_reference" : "t2v";
  }
  if (p.settings?.aspect) params.aspect_ratio = p.settings.aspect;
  if (p.settings?.resolution) params.resolution = p.settings.resolution;
  if (medias.length) params.medias = medias;
  const toImport = refs.filter((r) => !r.media_id && r.url).map((r) => ({ key: r.key, url: r.url, type: r.type }));
  return { params, import: toImport };
}

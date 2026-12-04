/**
 * Generation models and how many references each takes in one generation.
 * Limits come from the providers' docs (Dec 2026); "verified: false" means best-known value — check the model page.
 * 0 = the model doesn't take that reference type. null total = no combined cap beyond the per-type limits.
 */
export type RefType = "image" | "video" | "audio";
export interface ModelSpec {
  id: string;
  label: string;
  kind: "video" | "image";
  via: string;
  limits: Record<RefType, number>;
  total: number | null;
  verified: boolean;
  note?: string;
}

export const MODELS: ModelSpec[] = [
  { id: "seedance-2.5", label: "Seedance 2.5", kind: "video", via: "Higgsfield", limits: { image: 30, video: 10, audio: 10 }, total: 50, verified: true, note: "Tag refs in the prompt: @image1, @video1, @audio1. Ref videos/audio ≥ 1.8s each." },
  { id: "seedance-2.5-flash", label: "Seedance 2.5 Flash", kind: "video", via: "Higgsfield", limits: { image: 10, video: 5, audio: 5 }, total: 20, verified: true },
  { id: "seedance-2.0", label: "Seedance 2.0", kind: "video", via: "Higgsfield", limits: { image: 9, video: 3, audio: 3 }, total: 12, verified: false },
  { id: "pixverse", label: "PixVerse (Fusion)", kind: "video", via: "PixVerse", limits: { image: 3, video: 0, audio: 0 }, total: 3, verified: false },
  { id: "veo-3.1", label: "Veo 3.1", kind: "video", via: "Higgsfield", limits: { image: 3, video: 0, audio: 0 }, total: 3, verified: false },
  { id: "nano-banana-pro", label: "Nano Banana Pro", kind: "image", via: "Higgsfield", limits: { image: 14, video: 0, audio: 0 }, total: 14, verified: false },
  { id: "any", label: "Any model", kind: "video", via: "Any", limits: { image: 99, video: 99, audio: 99 }, total: null, verified: true, note: "No limit checks." },
];

export const modelById = (id?: string) => MODELS.find((m) => m.id === id) || MODELS[MODELS.length - 1];

export interface PromptRef {
  key: string; // image1, video2, audio1
  type: RefType;
  url?: string; // public https link (shown as preview)
  media_id?: string; // id inside the generator's MCP (Higgsfield / PixVerse) — nothing is stored in Studio OS
  source?: string;
  label?: string;
}

/** @image1 · @Image 2 · @video3 · @audio1 */
export const MENTION_RE = /@(image|video|audio)\s?(\d+)/gi;
export const mentionKey = (type: string, n: string) => `${type.toLowerCase()}${n}`;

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

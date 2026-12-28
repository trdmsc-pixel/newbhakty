/**
 * What a prompt runs with (engine, model, aspect, length, resolution) and how those choices fit a model.
 * Shared by the full editor and the settings bar on the prompt card. Pure, so it can be tested.
 */
import { modelById, type ModelSpec } from "./models.js";

export type RunSpec = ModelSpec & { options?: number[] | null; aspects?: string[]; aspectsUnverified?: string[]; cps?: Record<string, number>; unit?: string; freeMode?: "unlimited" | "relax" | null };
export interface RunChoice { model: string; aspect: string; duration: string; resolution: string }

export const ANY_ASPECTS = ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9", "auto"];
export const secondsOf = (d: unknown) => parseInt(String(d ?? ""), 10) || 5;

export const aspectsOf = (m: RunSpec | undefined) => [...(m?.aspects || ANY_ASPECTS), ...(m?.aspectsUnverified || [])];
/** Resolutions to offer. Empty when an image model only makes its own default size. */
export const resolutionsOf = (m: RunSpec | undefined, kind: "image" | "video") => m?.resolutions || (m?.fuserSchema || kind === "image" ? [] : ["480p", "720p", "1080p", "4k"]);

/** The nearest length this model can make. */
export function fitSeconds(m: RunSpec | undefined, secs: number) {
  if (m?.options?.length) return m.options.reduce((best, o) => (Math.abs(o - secs) < Math.abs(best - secs) ? o : best), m.options[0]);
  return m?.duration ? Math.min(m.duration.max, Math.max(m.duration.min, secs)) : secs;
}

/** Keep every choice the new model allows and move the rest to the closest one it does. */
export function fitRun(m: RunSpec, x: RunChoice, kind: "image" | "video"): RunChoice {
  return {
    model: m.id,
    resolution: m.resolutions ? (m.resolutions.includes(x.resolution) ? x.resolution : m.resolutions[Math.min(1, m.resolutions.length - 1)]) : m.fuserSchema || kind === "image" ? "" : x.resolution || "720p",
    aspect: m.aspects && !m.aspects.includes(x.aspect) && !m.aspectsUnverified?.includes(x.aspect) ? (m.aspects.includes("16:9") ? "16:9" : m.aspects[0]) : x.aspect,
    duration: m.duration || m.options?.length ? `${fitSeconds(m, secondsOf(x.duration))}s` : x.duration,
  };
}

/** Find the chosen model in a catalog; older prompts store the built-in id instead of the provider's. */
export const findModel = (list: RunSpec[], id?: string) =>
  list.find((m) => m.id === id || m.hf === id) || (() => { const hf = id ? modelById(id).hf : undefined; return hf ? list.find((m) => m.id === hf || m.hf === hf) : undefined; })();

/** What had to move besides the thing that was picked, in words. */
export function movedNote(name: string, a: RunChoice, b: RunChoice, kind: "image" | "video") {
  const out: string[] = [];
  if (a.aspect && a.aspect !== b.aspect) out.push(`aspect ${a.aspect} is now ${b.aspect}`);
  if (kind === "video" && a.duration && secondsOf(a.duration) !== secondsOf(b.duration)) out.push(`length ${secondsOf(a.duration)}s is now ${secondsOf(b.duration)}s`);
  if (a.resolution && a.resolution !== b.resolution) out.push(b.resolution ? `quality ${a.resolution} is now ${b.resolution}` : "size is the model's default");
  return out.length ? `To fit ${name}: ${out.join(", ")}.` : null;
}

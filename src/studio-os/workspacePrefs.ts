// Workspace settings (Settings tab) — shared by the app and the Studio OS MCP connector.
// Stored studio-wide in studio_settings.workspace_prefs so ChatGPT / Claude can read and change them.
// Image and video each keep their own generation defaults; `kind` is the one new prompts start as.

import { AI_CONTROL_DEFAULTS, normalizeAiControl, type AiControl } from "./aiControl.js";

export type DeckKind = "image" | "video";
export interface GenDefaults { engine: string; model: string; aspect: string; resolution: string }
export interface DeckPreset extends GenDefaults { id: string; name: string; kind: DeckKind }
export interface DeckPrefs {
  autoSync: boolean; halos: boolean; autoLock: boolean; motion: boolean;
  /** Live AI presence: ghost cursor, target glow, auto-scroll to what the AI touches. */
  aiCursor: boolean; aiGlow: boolean; aiFollow: boolean;
  /** Per area, per AI: what ChatGPT / Claude / Gemini may do through the connector. Only the owner edits this. */
  aiControl: AiControl;
  kind: DeckKind; image: GenDefaults; video: GenDefaults; presets: DeckPreset[]; preset: string;
}
export const GEN_DEFAULTS: Record<DeckKind, GenDefaults> = {
  image: { engine: "", model: "", aspect: "16:9", resolution: "2k" },
  video: { engine: "", model: "", aspect: "16:9", resolution: "720p" },
};
export const DECK_DEFAULTS: DeckPrefs = { autoSync: true, halos: true, autoLock: false, motion: true, aiCursor: true, aiGlow: true, aiFollow: false, aiControl: AI_CONTROL_DEFAULTS, kind: "video", image: { ...GEN_DEFAULTS.image }, video: { ...GEN_DEFAULTS.video }, presets: [], preset: "" };
export const DECK_ASPECTS = ["21:9", "16:9", "9:16", "1:1", "4:3", "3:4"];
export const DECK_RESOLUTIONS = ["480p", "720p", "1080p", "1k", "2k", "4k"];

const s = (v: unknown, n: number, d = "") => (typeof v === "string" ? v.trim().slice(0, n) : d);
const b = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
const kindOf = (v: unknown, d: DeckKind): DeckKind => (v === "image" || v === "video" ? v : d);
const gen = (r: any, d: GenDefaults): GenDefaults => ({
  engine: s(r?.engine, 64), model: s(r?.model, 80), aspect: s(r?.aspect, 8) || d.aspect, resolution: s(r?.resolution, 8) || d.resolution,
});

/** Clean any stored or incoming value into a valid DeckPrefs (unknown keys dropped, old flat shape migrated). */
export function normalizeDeckPrefs(raw: unknown): DeckPrefs {
  const r: any = raw && typeof raw === "object" ? raw : {};
  const d = DECK_DEFAULTS;
  const kind = kindOf(r.kind, d.kind);
  // Older saves kept one flat set (engine/model/aspect/resolution) for the selected kind.
  const flat = ["engine", "model", "aspect", "resolution"].some((k) => typeof r[k] === "string") ? r : null;
  const image = gen(r.image ?? (flat && kind === "image" ? flat : null), GEN_DEFAULTS.image);
  const video = gen(r.video ?? (flat && kind === "video" ? flat : null), GEN_DEFAULTS.video);
  const presets: DeckPreset[] = Array.isArray(r.presets) ? r.presets.slice(0, 24).flatMap((p: any) => {
    const name = s(p?.name, 60); if (!name) return [];
    const k = kindOf(p.kind, "video");
    return [{ id: s(p.id, 24) || Math.random().toString(36).slice(2, 9), name, kind: k, ...gen(p, GEN_DEFAULTS[k]) }];
  }) : [];
  const preset = s(r.preset, 24);
  return {
    autoSync: b(r.autoSync, d.autoSync), halos: b(r.halos, d.halos), autoLock: b(r.autoLock, d.autoLock), motion: b(r.motion, d.motion),
    aiCursor: b(r.aiCursor, d.aiCursor), aiGlow: b(r.aiGlow, d.aiGlow), aiFollow: b(r.aiFollow, d.aiFollow),
    aiControl: normalizeAiControl(r.aiControl),
    kind, image, video, presets, preset: presets.some((p) => p.id === preset) ? preset : "",
  };
}

/** Starting composer values for a prompt of this kind. */
export const kindDefaults = (p: DeckPrefs, kind: DeckKind) => {
  const g = p[kind];
  return { kind, aspect: g.aspect, ...(g.resolution ? { resolution: g.resolution } : {}), ...(g.engine ? { mcp: g.engine } : {}), ...(g.model ? { model: g.model } : {}) };
};

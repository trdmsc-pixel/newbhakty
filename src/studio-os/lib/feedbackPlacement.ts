/**
 * One rule for "what is this feedback about?", used by the bell, the Client feedback panel, the project's
 * own feedback tab and Files & versions. Clients answer in different places: on a stage, on an image, on a
 * moment of a video, or in the chat. This finds the exact file or image and the section it belongs to.
 */
import type { ClientFeedbackItem } from "./clientFeedback";

export type FeedbackSection = "final" | "draft" | "creative" | "working" | "talk";
export const SECTION_LABEL: Record<FeedbackSection, string> = {
  final: "Final deliverables", draft: "First drafts & reviews", creative: "Creative bible & approval images", working: "Scripts & working files", talk: "Messages & requests",
};
export const SECTION_ORDER: FeedbackSection[] = ["final", "draft", "creative", "working", "talk"];

export interface PlacedFile { id: string; project_id: string; gate_id: string | null; title: string; url: string; version: string | null; is_final?: boolean; category?: string | null; created_at: string }
export interface PlacedStage { id: string; project_id: string; name: string; episode?: number | null }
export interface PlacedAsset { id: string; project_id: string; name: string; kind: string; status: string; url: string | null }
export interface FeedbackCatalog { files: PlacedFile[]; assets: PlacedAsset[]; stages: PlacedStage[]; projects: { id: string; client_id?: string | null }[] }

export interface FeedbackPlace {
  kind: "file" | "asset" | "stage" | "upload" | "request" | "talk";
  section: FeedbackSection;
  /** Same key = same item. */
  key: string;
  id: string | null;
  title: string;
  url: string | null;
  version?: string | null;
  episode: number | null;
  projectId: string | null;
  /** exact: the record names this item. stage: the stage's video. message: read from what the client wrote. */
  how: "exact" | "stage" | "message";
}

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];
const EPISODE = new RegExp(`\\bep(?:isode)?s?[\\s._#·-]*(?:0*(\\d{1,3})|(${WORDS.slice(1).sort((a, b) => b.length - a.length).join("|")}))\\b`, "gi");
/** The one episode a text talks about; null when it names none or several. */
export function episodeIn(text: string | null | undefined): number | null {
  const found = new Set<number>();
  for (const m of String(text || "").matchAll(EPISODE)) found.add(m[1] ? Number(m[1]) : WORDS.indexOf(m[2].toLowerCase()));
  found.delete(0);
  return found.size === 1 ? [...found][0] : null;
}

/** Moments a client writes in plain words ("at 2:56"). Clock times such as "4:04 AM" are not moments. */
export function momentsIn(text: string | null | undefined): { at: number; end: number; label: string; seconds: number }[] {
  const out: { at: number; end: number; label: string; seconds: number }[] = [];
  for (const m of String(text || "").matchAll(/(?<![\d:/.])(?:(\d):)?(\d{1,2}):([0-5]\d)(?![\d:/])(?!\s*[ap]\.?m\b)/gi)) {
    out.push({ at: m.index!, end: m.index! + m[0].length, label: m[0], seconds: Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) });
  }
  return out;
}

const CREATIVE = new Set(["storyboard", "character_ref", "environment", "brand"]);
const WORKING = new Set(["brief", "script", "audio", "music", "raw_footage"]);
export function sectionOfStage(name: string | null | undefined): FeedbackSection {
  const n = String(name || "");
  if (/final deliver|delivery|\bpaid\b|\bmaster/i.test(n)) return "final";
  if (/character|storyboard|key ?frame|location|\blook\b|bible|mood ?board|costume/i.test(n)) return "creative";
  if (/brief|script|screenplay/i.test(n)) return "working";
  return "draft";
}
export function sectionOfFile(file: Pick<PlacedFile, "is_final" | "category">, stageName?: string | null): FeedbackSection {
  if (file.is_final || file.category === "final") return "final";
  if (file.category === "review_video") return "draft";
  if (file.category && CREATIVE.has(file.category)) return "creative";
  if (file.category && WORKING.has(file.category)) return "working";
  return sectionOfStage(stageName);
}
const plain = (name: string) => name.replace(/^Ep \d+ · /, "");

export function placeFeedback(item: Pick<ClientFeedbackItem, "id" | "kind" | "title" | "body" | "createdAt" | "projectId" | "clientId" | "target">, cat: FeedbackCatalog): FeedbackPlace {
  const t = item.target;
  const stageOf = (f: PlacedFile) => cat.stages.find((s) => s.id === f.gate_id);
  const episodeOf = (f: PlacedFile) => stageOf(f)?.episode ?? episodeIn(f.title);
  const at = Date.parse(item.createdAt);
  /** What the client was looking at: the newest one shared before they wrote. */
  const newest = (files: PlacedFile[]) => {
    const list = [...files].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    return list.find((f) => !Number.isFinite(at) || Date.parse(f.created_at) <= at);
  };
  const asFile = (f: PlacedFile, how: FeedbackPlace["how"]): FeedbackPlace => ({
    kind: "file", section: sectionOfFile(f, stageOf(f)?.name), key: `file:${f.id}`, id: f.id, title: f.title, url: f.url, version: f.version, episode: episodeOf(f) ?? null, projectId: f.project_id, how,
  });
  if (t?.kind === "deliverable") {
    const f = cat.files.find((x) => x.id === t.id);
    return f ? asFile(f, "exact") : { kind: "file", section: "draft", key: `file:${t.id}`, id: t.id, title: item.title, url: null, episode: t.episode, projectId: item.projectId, how: "exact" };
  }
  if (t?.kind === "asset" || t?.kind === "bible") {
    const a = cat.assets.find((x) => x.id === t.id);
    return { kind: "asset", section: "creative", key: `asset:${t.id}`, id: t.id, title: a?.name || item.title, url: a?.url || null, episode: t.episode, projectId: item.projectId, how: "exact" };
  }
  if (t?.kind === "gate") {
    const stage = cat.stages.find((s) => s.id === t.id);
    const own = cat.files.filter((f) => f.gate_id === t.id);
    const direct = newest(own) || own[0];
    if (direct) return asFile(direct, "exact");
    const name = stage?.name || item.title, section = sectionOfStage(name), episode = stage?.episode ?? t.episode ?? episodeIn(name);
    if (section === "draft" || section === "final") {
      const near = newest(cat.files.filter((f) => f.project_id === item.projectId && sectionOfFile(f, stageOf(f)?.name) === section && (episodeOf(f) ?? null) === (episode ?? null)));
      if (near) return asFile(near, "stage");
    }
    return { kind: "stage", section, key: `stage:${t.id}`, id: t.id, title: plain(name), url: null, episode: episode ?? null, projectId: item.projectId, how: "exact" };
  }
  if (t?.kind === "upload") return { kind: "upload", section: "talk", key: `upload:${t.id}`, id: t.id, title: item.title, url: null, episode: null, projectId: item.projectId, how: "exact" };
  if (item.kind === "message") {
    const episode = episodeIn(item.title) ?? episodeIn(item.body);
    if (episode !== null) {
      const mine = new Set(item.projectId ? [item.projectId] : cat.projects.filter((p) => item.clientId && p.client_id === item.clientId).map((p) => p.id));
      const hits = cat.files.filter((f) => mine.has(f.project_id) && episodeOf(f) === episode && ["draft", "final"].includes(sectionOfFile(f, stageOf(f)?.name)));
      const f = new Set(hits.map((x) => x.project_id)).size === 1 ? newest(hits) : undefined;
      if (f) return asFile(f, "message");
    }
    return { kind: "talk", section: "talk", key: `talk:${item.projectId || item.clientId || "none"}`, id: null, title: "Messages", url: null, episode, projectId: item.projectId, how: "exact" };
  }
  return { kind: "request", section: "talk", key: `${t?.kind || "item"}:${t?.id || item.id}`, id: t?.id || null, title: item.title, url: null, episode: t?.episode ?? null, projectId: item.projectId, how: "exact" };
}

/** A plain yes with nothing to do: kept, but never in the way of real requests. */
export const isQuietApproval = (e: Pick<ClientFeedbackItem, "decision" | "body">) => (e.decision === "approved" || e.decision === "accepted") && !e.body?.trim();

export interface PlacedEntry<T> { entry: T; place: FeedbackPlace }
export interface FeedbackItemGroup<T> { place: FeedbackPlace; entries: T[] }
export interface FeedbackSectionGroup<T> { section: FeedbackSection; items: FeedbackItemGroup<T>[] }
export interface FeedbackProjectGroup<T> { key: string; projectId: string | null; entries: T[]; sections: FeedbackSectionGroup<T>[] }

/** project → section → item → its notes; whatever was written last comes first. Expects newest first. */
export function groupFeedback<T extends Pick<ClientFeedbackItem, "id" | "clientId">>(placed: readonly PlacedEntry<T>[]): FeedbackProjectGroup<T>[] {
  const projects = new Map<string, FeedbackProjectGroup<T>>();
  for (const { entry, place } of placed) {
    const key = place.projectId || `client:${entry.clientId || "none"}`;
    let p = projects.get(key);
    if (!p) projects.set(key, (p = { key, projectId: place.projectId, entries: [], sections: [] }));
    p.entries.push(entry);
    let s = p.sections.find((x) => x.section === place.section);
    if (!s) p.sections.push((s = { section: place.section, items: [] }));
    const it = s.items.find((x) => x.place.key === place.key);
    if (it) it.entries.push(entry); else s.items.push({ place, entries: [entry] });
  }
  for (const p of projects.values()) p.sections.sort((a, b) => SECTION_ORDER.indexOf(a.section) - SECTION_ORDER.indexOf(b.section));
  return [...projects.values()];
}

/** Edit Suite: what the server tells, and small helpers for showing it. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { resolveApiUrl, studioApi } from "../api";
import type { Group } from "./groups";
import type { Place } from "./novaRules";

export type Part = "raw" | "assets" | "references";
export interface EFile { id: string; name: string; folder: Part; size: number; mime: string; seconds: number | null; width: number | null; height: number | null; thumb: string | null; link: string | null; linked?: boolean }
export interface Mac { id: string; name: string; online: boolean; last_seen: string | null; free_bytes: number | null; power: string | null; ais: Record<string, string>; usage?: { claude: Usage | null }; helper_version: string | null }
export interface UsageWindow { usedPercent: number; resetsAt: string | null }
export interface Usage { fiveHour?: UsageWindow; week?: UsageWindow; at: string }
export interface Options { style?: string; captions: string[]; shapes: string[]; speech?: "hi" | "en"; premiere?: boolean }
export interface Plan { durationSeconds: number; scenes: { at: number; title: string }[]; notes: string }
export interface Job {
  id: string; number: number; base_id: string | null; title: string; brief: string; options: Options; files: string[]; source_bytes: number; editor: string; status: string; stage: string | null; done: number | null; total: number | null; message: string | null;
  steps: Record<string, { from: string; to?: string }>; plan: Plan | null; plan_answer: string | null; plan_round: number; mac_id: string | null; waits_for: string | null; error: string | null; tell_start: boolean; started_at: string | null; finished_at: string | null; created_at: string;
  nova?: { place: Place; picked_at: string | null; silent: "order" | "work" | null; call: "sent" | "sending" | "failed"; error: string | null };
}
export interface NovaLink { connected: boolean; decisions: boolean }
export interface GeminiLink { connected: boolean; online: boolean }
/** Editors that are called, not run by the helper. */
export const called = (editor: string) => editor === "nova" || editor === "gemini";
export interface Version { id: string; job_id: string; number: number; kind: "video" | "subtitles" | "project" | "premiere"; name: string; language: string | null; shape: string | null; drive_file_id: string; size: number | null; seconds: number | null; checks: { warnings?: string[]; ask?: string[]; by?: string; said?: string[]; seen?: string; notChecked?: string[] }; preview: string | null }
export interface Note { id: string; job_id: string; at: number; text: string; done: boolean }
export interface State { now?: string; usual?: Record<string, Record<string, number>>; got?: number; macs: Mac[]; nova: NovaLink; gemini?: GeminiLink; queue_elsewhere: number; folder: { account_id: string; folder_id: string; parts: Record<string, string> } | null; jobs: Job[]; versions: Version[]; notes: Note[] }
export interface Word { from: number; to: number; words: string }

export const OVER = ["ready", "failed", "cancelled"];
export const running = (j?: Job | null) => Boolean(j && j.status !== "queued" && !OVER.includes(j.status));
export const clock = (t: number) => { const s = Math.max(0, Math.floor(t)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(s % 60).padStart(2, "0")}`; };
export const took = (from?: string, to?: string) => (from ? clock((Date.parse(to || new Date().toISOString()) - Date.parse(from)) / 1000) : "");
export const size = (n?: number | null) => { if (!n) return ""; const u = ["B", "KB", "MB", "GB", "TB"], i = Math.min(4, Math.floor(Math.log10(n) / 3)); const v = n / 1000 ** i; return `${v.toFixed(v < 10 && i > 2 ? 1 : 0)} ${u[i]}`; };
export const NAMES: Record<string, string> = { hinglish: "Hinglish", english: "English", hindi: "Hindi", codex: "Codex", claude: "Claude", muse: "Muse", nova: "Nova", gemini: "Gemini" };
/** Why an editor cannot be chosen, in the words of the Mac box. */
export const AI_STATE: Record<string, string> = { ready: "Ready", needs_sign_in: "Needs a sign-in on the Mac", not_installed: "Not installed on the Mac", not_supported_yet: "Not added yet" };
export const editorsReady = (macs: Mac[]) => ["codex", "claude"].filter((k) => macs.some((m) => m.ais[k] === "ready"));
export const seenAt = (d: string | null) => { if (!d) return "Not seen yet"; const t = new Date(d), s = (Date.now() - t.getTime()) / 1000, time = t.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); return s < 60 ? "Seen just now" : s < 72e3 ? `Last seen ${time}` : `Last seen ${t.toLocaleDateString([], { day: "numeric", month: "short" })}, ${time}`; };

/** The steps as the owner reads them. Plan and approval are one line, because they are one decision. */
export const STEPS: { ids: string[]; label: string; now: string }[] = [
  { ids: ["files"], label: "Files from Drive", now: "Getting files from Drive" },
  { ids: ["footage"], label: "Footage check", now: "Looking at the footage" },
  { ids: ["transcript"], label: "Transcript", now: "Writing the transcript" },
  { ids: ["plan", "approve"], label: "Edit plan", now: "Planning the edit" },
  { ids: ["build"], label: "Scenes", now: "Building scenes" },
  { ids: ["render"], label: "Render", now: "Rendering" },
  { ids: ["checks"], label: "Checks on picture, sound and length", now: "Checking the result" },
  { ids: ["save"], label: "Save to Drive", now: "Saving to Drive" },
];
export const BASE = "/api/studio-os/edit-suite";
export const send = <T = any>(what: string, body: Record<string, unknown> = {}) => studioApi<T>(`${BASE}/${what}`, { body });
export const media = (path: string) => resolveApiUrl(path);
/** The finished file straight from Drive, in the account it was saved to. */
export const fromDrive = (id: string, email?: string) => `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}${email ? `&authuser=${encodeURIComponent(email)}` : ""}`;

/** Looks every 3 seconds while a Mac is at work, else every 10, and not at all while the page is hidden. */
export function useSuite(project: string, episode: number) {
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState("");
  const at = `${project}:${episode}`, here = useRef(at); here.current = at;
  const load = useCallback(async () => {
    if (!project) return;
    const mine = `${project}:${episode}`;
    try { const s = await studioApi<State>(`${BASE}?project=${project}&episode=${episode}`); if (here.current === mine) { setState({ ...s, got: Date.now() }); setError(""); } }
    catch (e: any) { if (here.current === mine) setError(e.message); }
  }, [project, episode]);
  useEffect(() => { setState(null); setError(""); void load(); }, [load]);
  const busy = Boolean(state?.jobs[0] && !OVER.includes(state.jobs[0].status));
  useEffect(() => {
    const look = () => { if (!document.hidden) void load(); };
    const t = setInterval(look, busy ? 3000 : 10_000);
    document.addEventListener("visibilitychange", look);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", look); };
  }, [load, busy]);
  return { state, error, load };
}
/** What is in the Drive folders. Looks again every 30 seconds and when the page comes back. */
export function useFiles(project: string, episode: number, folder?: string) {
  const [files, setFiles] = useState<EFile[] | null>(null);
  const [error, setError] = useState("");
  const here = useRef(""); here.current = `${project}:${episode}:${folder}`;
  const load = useCallback(async () => {
    if (!folder) return;
    const mine = `${project}:${episode}:${folder}`;
    try {
      const r = await studioApi<{ files: EFile[] | null }>(`${BASE}/files?project=${project}&episode=${episode}`);
      if (here.current !== mine) return;
      setFiles(r.files || []); setError(r.files ? "" : "gone");
    } catch (e: any) { if (here.current === mine) { setFiles((f) => f || []); setError(e.message); } }
  }, [project, episode, folder]);
  useEffect(() => { setFiles(null); setError(""); void load(); }, [load]);
  useEffect(() => {
    const look = () => { if (!document.hidden) void load(); };
    const t = setInterval(look, 30_000);
    document.addEventListener("visibilitychange", look);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", look); };
  }, [load]);
  return { files, error, load };
}

/* ---------- pictures and sound for the timeline, read from the small preview ---------- */
const frames = new Map<string, string[]>(), peaks = new Map<string, number[]>();
export function useFrames(id: string | undefined, url: string | null | undefined, count: number) {
  const key = `${id}:${count}`;
  const [list, setList] = useState<string[]>([]);
  useEffect(() => {
    setList(frames.get(key) || []);
    if (!id || !url || frames.has(key)) return;
    let off = false; const v = document.createElement("video"), out: string[] = [];
    v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = media(url);
    const until = (name: string) => new Promise<void>((ok, no) => { const t = setTimeout(() => no(new Error("slow")), 15_000); v.addEventListener(name, () => { clearTimeout(t); ok(); }, { once: true }); v.addEventListener("error", () => { clearTimeout(t); no(new Error("no")); }, { once: true }); });
    (async () => {
      await until("loadeddata");
      const c = document.createElement("canvas"); c.width = 160; c.height = Math.round((160 * v.videoHeight) / v.videoWidth) || 90;
      for (let i = 0; i < count && !off; i++) { const seen = until("seeked"); v.currentTime = Math.min(v.duration - 0.05, (v.duration * (i + 0.5)) / count); await seen; c.getContext("2d")!.drawImage(v, 0, 0, c.width, c.height); out.push(c.toDataURL("image/jpeg", 0.6)); if (!off && i % 3 === 2) setList([...out]); }
      if (!off) { frames.set(key, out); setList(out); }
    })().catch(() => { /* the lane stays plain */ }).finally(() => { v.removeAttribute("src"); v.load(); });
    return () => { off = true; };
  }, [key, url]); // eslint-disable-line react-hooks/exhaustive-deps
  return list;
}
/** The loudness line. Only on larger screens and for previews up to 80 MB, because the whole sound must be read for it. */
export function usePeaks(id: string | undefined, url: string | null | undefined, on: boolean) {
  const [list, setList] = useState<number[] | null>(null);
  useEffect(() => {
    setList((id && peaks.get(id)) || null);
    if (!id || !url || !on || peaks.has(id)) return;
    const stop = new AbortController();
    (async () => {
      const parts: ArrayBuffer[] = []; let have = 0, all = 1;
      while (have < all) {
        const r = await fetch(media(url), { headers: { Range: `bytes=${have}-` }, signal: stop.signal });
        all = Number(/\/(\d+)$/.exec(r.headers.get("content-range") || "")?.[1] || 0);
        if (r.status !== 206 || !all || all > 80e6) { void r.body?.cancel(); return; }
        const b = await r.arrayBuffer(); if (!b.byteLength) return; parts.push(b); have += b.byteLength;
      }
      const audio = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(await new Blob(parts).arrayBuffer());
      const d = audio.getChannelData(0), n = 360, step = Math.floor(d.length / n) || 1, out = Array.from({ length: n }, (_, i) => { let m = 0; for (let k = i * step; k < (i + 1) * step; k += 7) m = Math.max(m, Math.abs(d[k] || 0)); return m; }), top = Math.max(0.05, ...out);
      peaks.set(id, out.map((v) => v / top)); if (!stop.signal.aborted) setList(peaks.get(id)!);
    })().catch(() => { /* no line then */ });
    return () => stop.abort();
  }, [id, url, on]);
  return list;
}

/* ---------- Workspace media and Drive ---------- */
export interface Auto { on: boolean; account_id: string | null; since: string; needs: "connect" | "choose" | "reconnect" | null }
let autoNow: Auto | null = null; const autoSeen = new Set<() => void>();
export const setAutoNow = (a: Auto) => { autoNow = a; autoSeen.forEach((f) => f()); };
export function useAuto() {
  const [, turn] = useState(0);
  useEffect(() => { const f = () => turn((n) => n + 1); autoSeen.add(f); const load = () => { if (!document.hidden) studioApi<Auto>(`${BASE}/auto`).then(setAutoNow, () => {}); }; load(); const t = setInterval(load, 60000); return () => { autoSeen.delete(f); clearInterval(t); }; }, []);
  return autoNow;
}
export interface Item { url: string; thumb: string | null; name: string; code: string; video: boolean; episode: number; group: Group; approved: boolean; at: string | null }
export interface Library { title: string; client: string; episodes: number; items: Item[] }
export interface Saved { url: string | null; name: string | null; episode: number; part: Part | "media" | "folder"; state: "saving" | "saved" | "failed"; error: string | null; file: string | null }
export interface Saves { saves: Saved[]; folder: string | null }
const shelf = new Map<string, Saves>(), listeners = new Set<() => void>();
/** Which files of a project are in Drive. Every button on the page looks at the same answer, and it is asked again only while something is on its way. */
export function useSaves(project: string | undefined, on = true) {
  const [, turn] = useState(0), now = project ? shelf.get(project) : undefined, moving = Boolean(now?.saves.some((s) => s.state === "saving"));
  const load = useCallback(async () => { if (!project) return; const r = await studioApi<Saves>(`${BASE}/saves?project=${project}`); shelf.set(project, r); listeners.forEach((f) => f()); }, [project]);
  useEffect(() => { const f = () => turn((n) => n + 1); listeners.add(f); return () => { listeners.delete(f); }; }, []);
  useEffect(() => { if (on && project) load().catch(() => {}); }, [on, project, load]);
  useEffect(() => { if (!on || !moving) return; const t = setInterval(() => { if (!document.hidden) load().catch(() => {}); }, 2500); return () => clearInterval(t); }, [on, moving, load]);
  const of = useMemo(() => new Map((now?.saves || []).filter((s) => s.part === "media" && s.url).map((s) => [s.url!, s])), [now]);
  return { saves: now?.saves || null, folder: now?.folder || null, moving, of, load };
}

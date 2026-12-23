/**
 * Script panel — the client's script for this project / episode, always one click away in the Workspace.
 * Breakdown (beats: what we see + the V.O. over it), the original PDF pages, cast & director notes,
 * coverage (which beats have prompts) and revisions (beats that changed since a prompt was written).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { AlertTriangle, BookOpen, Camera, Check, Clock, FileText, Film, Loader2, MapPin, ScrollText, Upload, Users, X, ChevronDown } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { askConfirm } from "../../components/ConfirmDialog";
import { autoMatch, coverLabel, isShotPrompt, coverage, linesFromItems, parseScript, type ParsedScript, type ScriptBeat, type Treatment } from "../scripts/parseScript";
import { EASE } from "../motion";
import { useWorkspaceDrawer } from "./useWorkspaceDrawer";

export interface PageText { page: number; text: string }
export interface ScriptRow {
  id: string; project_id: string; episode: number | null; version: number; title: string | null; file_name: string | null; file_path: string | null;
  pages: number | null; profile: string; status: "pending" | "ready"; beats: (ScriptBeat & { changed?: boolean })[];
  cast_list: { name: string; traits: string[]; beats: string[] }[]; notes: { beat: string; text: string }[]; source: string; created_at: string;
  page_text?: PageText[] | null;
  meta?: { subtitle?: string; revised?: string };
}
export interface ScriptPromptLink { id: string; code: string; title: string; script_beat?: string | null; script_version?: number | null; status: string; kind?: string; tags?: string[]; prompt?: string }

const BUCKET = "studio-scripts";
const PREFIX = `storage://${BUCKET}/`;

/** Current script for a project (+ episode for series). */
export function useScript(projectId: string | null | undefined, episode: number | null) {
  const key = projectId ? `${projectId}:${episode ?? "project"}` : "";
  const activeKey = useRef(key);
  activeKey.current = key;
  const cache = useRef(new Map<string, { row: ScriptRow | null; at: number }>());
  const request = useRef<AbortController | null>(null);
  const [result, setResult] = useState<{ key: string; row: ScriptRow | null } | null>(null);
  const [loadingKey, setLoadingKey] = useState("");
  const store = useCallback((id: string, row: ScriptRow | null) => {
    if (cache.current.size >= 16) {
      const first = cache.current.keys().next().value;
      if (first !== undefined) cache.current.delete(first);
    }
    cache.current.set(id, { row, at: Date.now() });
    setResult({ key: id, row });
  }, []);
  const reload = useCallback(async (preferCache = false) => {
    if (!key || !projectId || !supabase) return;
    request.current?.abort();
    const cached = cache.current.get(key);
    if (preferCache && cached && Date.now() - cached.at < 20_000) {
      setLoadingKey(""); return;
    }
    const ac = new AbortController();
    request.current = ac;
    if (!cached) setLoadingKey(key);
    try {
      let q = supabase.from("studio_scripts").select("*").eq("project_id", projectId).eq("is_current", true).order("created_at", { ascending: false }).limit(1);
      q = episode ? q.eq("episode", episode) : q.is("episode", null);
      const { data, error } = await q.abortSignal(ac.signal);
      if (!ac.signal.aborted && request.current === ac) {
        if (!error) store(key, ((data || [])[0] as ScriptRow) || null);
        else if (!cached) setResult({ key, row: null });
      }
    } catch { if (!ac.signal.aborted && request.current === ac && !cached) setResult({ key, row: null }); }
    finally {
      if (request.current === ac) { request.current = null; setLoadingKey(""); }
    }
  }, [episode, key, projectId, store]);
  useEffect(() => {
    void reload(true);
    return () => { request.current?.abort(); request.current = null; };
  }, [reload]);
  const setScript = useCallback((row: ScriptRow | null) => {
    if (!key || activeKey.current !== key) return;
    request.current?.abort(); request.current = null; setLoadingKey("");
    store(key, row);
  }, [key, store]);
  // Never display the previous episode's script, even for one paint.
  const cached = cache.current.get(key);
  return { script: result?.key === key ? result.row : cached?.row ?? null,
    loading: !!key && (loadingKey === key || (!cached && result?.key !== key)), reload, setScript };
}

/* ---------- pdf.js (lazy) ---------- */
let pdfjsP: Promise<any> | null = null;
function pdfjs() {
  if (!pdfjsP) pdfjsP = Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]).then(([lib, w]) => {
    lib.GlobalWorkerOptions.workerSrc = (w as any).default;
    return lib;
  });
  return pdfjsP;
}
async function readPdf(data: ArrayBuffer) {
  const lib = await pdfjs();
  const doc = await lib.getDocument({ data: new Uint8Array(data) }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const tc = await (await doc.getPage(i)).getTextContent();
    pages.push({ page: i, lines: linesFromItems(tc.items as any) });
  }
  return { parsed: parseScript(pages), pages: doc.numPages, pageText: pages.map((p) => ({ page: p.page, text: p.lines.map((l) => l.text).join("\n").slice(0, 20_000) })) };
}
/** Scripts uploaded before page text was kept: read it once from the PDF, so an AI can check against the original words. */
export async function ensurePageText(script: ScriptRow): Promise<PageText[] | null> {
  if (script.page_text || !script.file_path || !supabase) return script.page_text || null;
  const { data, error } = await supabase.storage.from(BUCKET).download(script.file_path.slice(PREFIX.length));
  if (error || !data) return null;
  const { pageText } = await readPdf(await data.arrayBuffer());
  await supabase.from("studio_scripts").update({ page_text: pageText }).eq("id", script.id).is("page_text", null);
  return pageText;
}

/* ---------- upload ---------- */
export async function uploadScript(file: File, projectId: string, episode: number | null, prev: ScriptRow | null): Promise<ScriptRow> {
  if (!supabase) throw new Error("Not connected");
  if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) throw new Error("Please choose a PDF");
  const buf = await file.arrayBuffer();
  const { parsed, pages, pageText } = await readPdf(buf);
  const path = `${projectId}/${episode || 0}/${crypto.randomUUID()}.pdf`;
  const up = await supabase.storage.from(BUCKET).upload(path, file, { contentType: "application/pdf", upsert: false });
  if (up.error) throw new Error(up.error.message);
  const beats = markChanged(parsed.beats, prev?.beats);
  if (prev) await supabase.from("studio_scripts").update({ is_current: false }).eq("id", prev.id);
  const { data, error } = await supabase.from("studio_scripts").insert({
    project_id: projectId, episode, version: (prev?.version || 0) + 1,
    title: [parsed.title, parsed.subtitle].filter(Boolean).join(" — ") || file.name, file_name: file.name, file_path: PREFIX + path, pages,
    profile: parsed.profile, status: "ready", page_text: pageText, beats, cast_list: parsed.cast, notes: parsed.notes, source: "upload",
  }).select("*").single();
  if (error) throw new Error(error.message);
  return { ...(data as ScriptRow), meta: { subtitle: parsed.subtitle, revised: parsed.revised } };
}
const sig = (b: ScriptBeat) => `${b.direction}|${b.vo}`.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
function markChanged(beats: ScriptBeat[], prev?: ScriptBeat[]) {
  if (!prev?.length) return beats;
  const old = new Map(prev.map((b) => [b.id, sig(b)]));
  return beats.map((b) => ({ ...b, changed: old.get(b.id) !== sig(b) }));
}

/* ---------- small bits ---------- */
const TREAT: Record<Treatment, { label: string; bg: string; fg: string }> = {
  generate: { label: "Generate", bg: "var(--sos-violet-soft)", fg: "var(--sos-primary)" },
  recreate: { label: "Recreate", bg: "var(--sos-soft-grad)", fg: "var(--sos-brand)" },
  stock: { label: "Stock / archival", bg: "#FFF3E0", fg: "#B45309" },
  skip: { label: "On camera · Joshua", bg: "var(--sos-surface-2)", fg: "var(--sos-text-3)" },
};
const Tag: React.FC<{ bg: string; fg: string; children: React.ReactNode; title?: string }> = ({ bg, fg, children, title }) => (
  <span title={title} className="inline-flex items-center gap-1 h-[22px] px-2 rounded-full text-[11px] font-semibold whitespace-nowrap" style={{ background: bg, color: fg }}>{children}</span>
);

/* ---------- PDF page view ---------- */
const PdfPages: React.FC<{ path: string; jump: number | null }> = ({ path, jump }) => {
  const [doc, setDoc] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let off = false;
    (async () => {
      try {
        const { data, error } = await supabase!.storage.from(BUCKET).createSignedUrl(path.slice(PREFIX.length), 3600);
        if (error || !data) throw new Error(error?.message || "Couldn't open the PDF");
        const lib = await pdfjs();
        const d = await lib.getDocument({ url: data.signedUrl }).promise;
        if (!off) setDoc(d);
      } catch (e: any) { if (!off) setErr(e?.message || "Couldn't open the PDF"); }
    })();
    return () => { off = true; };
  }, [path]);
  useEffect(() => {
    if (!jump || !box.current) return;
    box.current.querySelector(`[data-page="${jump}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [jump, doc]);
  if (err) return <p className="p-6 text-[13px]" style={{ color: "var(--sos-danger-text, #B42318)" }}>{err}</p>;
  if (!doc) return <div className="p-6 grid gap-3">{[0, 1].map((i) => <div key={i} className="aspect-[8.5/11] rounded-xl sos-shimmer" />)}</div>;
  return (
    <div ref={box} className="p-3 sm:p-4 grid gap-4">
      {Array.from({ length: doc.numPages }, (_, i) => <PdfPage key={i} doc={doc} n={i + 1} />)}
    </div>
  );
};
const PdfPage: React.FC<{ doc: any; n: number }> = ({ doc, n }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [done, setDone] = useState(false);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const io = new IntersectionObserver(async ([e]) => {
      if (!e.isIntersecting || done) return;
      io.disconnect();
      const page = await doc.getPage(n);
      const w = el.clientWidth || 400;
      const vp0 = page.getViewport({ scale: 1 });
      const scale = (w / vp0.width) * Math.min(2, window.devicePixelRatio || 1);
      const vp = page.getViewport({ scale });
      const c = ref.current!;
      c.width = vp.width; c.height = vp.height;
      await page.render({ canvasContext: c.getContext("2d")!, viewport: vp }).promise;
      setDone(true);
    }, { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [doc, n, done]);
  return (
    <div ref={wrap} data-page={n} className="relative rounded-xl overflow-hidden shadow-sm" style={{ background: "#fff", border: "1px solid var(--sos-border)" }}>
      {!done && <div className="absolute inset-0 sos-shimmer" />}
      <canvas ref={ref} className="block w-full h-auto" style={{ aspectRatio: done ? undefined : "8.5 / 11" }} />
      <span className="absolute top-2 left-2 text-[10.5px] font-bold px-1.5 py-0.5 rounded-md sos-tabular" style={{ background: "rgba(16,24,40,.7)", color: "#fff" }}>p.{n}</span>
    </div>
  );
};

/* ---------- the panel ---------- */
export const ScriptPanel: React.FC<{
  open: boolean; onClose: () => void;
  projectId: string; projectCode: string; episode: number | null; series: boolean;
  script: ScriptRow | null; loading: boolean; onChanged: (s: ScriptRow | null) => void;
  prompts: ScriptPromptLink[];
  beatFilter: string | null; onBeatFilter: (id: string | null) => void;
  onGoToPrompt: (id: string) => void;
  onLink?: (links: Record<string, string>) => void;
  focusBeat?: string | null;
  focusPage?: { page: number; at: number } | null;
  toast?: (m: string, kind?: "success" | "error") => void;
}> = ({ open, onClose, projectId, projectCode, episode, series, script, loading, onChanged, prompts, beatFilter, onBeatFilter, onGoToPrompt, onLink, focusBeat, focusPage, toast }) => {
  const reduce = useReducedMotion();
  const [tab, setTab] = useState<"beats" | "pdf" | "cast">("beats");
  const [jump, setJump] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [hideSkip, setHideSkip] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const drawer = useWorkspaceDrawer(open);
  const readingPositions = useRef(new Map<string, number>());
  const readingKey = `${projectId}:${episode ?? "all"}:${tab}`;
  const attachList = useCallback((node: HTMLDivElement | null) => {
    listRef.current = node;
    if (node) node.scrollTop = readingPositions.current.get(readingKey) ?? 0;
  }, [readingKey]);

  const byBeat = useMemo(() => {
    const m = new Map<string, ScriptPromptLink[]>();
    for (const p of prompts) if (p.script_beat) m.set(p.script_beat, [...(m.get(p.script_beat) || []), p]);
    return m;
  }, [prompts]);
  const cov = useMemo(() => coverage(script?.beats || [], new Set(byBeat.keys())), [script, byBeat]);
  const stale = useMemo(() => {
    if (!script) return new Set<string>();
    const ch = new Set(script.beats.filter((b) => b.changed).map((b) => b.id));
    return new Set(prompts.filter((p) => p.script_beat && ch.has(p.script_beat) && (p.script_version || 0) < script.version).map((p) => p.id));
  }, [script, prompts]);

  const unlinkedShots = useMemo(() => prompts.filter((p) => !p.script_beat && isShotPrompt(p as any)), [prompts]);
  const matchPrompts = () => {
    if (!script || !onLink) return;
    const m = autoMatch(script.beats, prompts as any, { onlyUnlinked: true });
    const n = Object.keys(m).length;
    if (!n) return toast?.("Nothing to match — every shot prompt is already linked", "success");
    onLink(m);
    toast?.(`Linked ${n} prompt${n === 1 ? "" : "s"} to the script — check them and change any on the prompt card`, "success");
  };
  useEffect(() => {
    if (!open || !focusBeat || tab !== "beats") return;
    setTimeout(() => listRef.current?.querySelector(`[data-beat="${focusBeat}"]`)?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" }), 120);
  }, [focusBeat, open, tab, reduce]);

  // Opened from a finding: show the original page, or the beat.
  useEffect(() => { if (open && focusPage) { setJump(null); setTab("pdf"); const t = setTimeout(() => setJump(focusPage.page), 60); return () => clearTimeout(t); } }, [open, focusPage]);
  useEffect(() => { if (open && focusBeat) setTab("beats"); }, [open, focusBeat]);
  const upload = async (file?: File | null) => {
    if (!file) return;
    if (script && !(await askConfirm({ title: `Replace with a new version?`, message: `${file.name} becomes v${script.version + 1}. v${script.version} is kept, and prompts on beats that changed get a "Script changed" badge.`, confirmLabel: "Upload new version", icon: "info", tone: "primary" }))) return;
    setBusy(true);
    try {
      const s = await uploadScript(file, projectId, series ? episode : null, script);
      onChanged(s);
      setTab("beats");
      const changed = s.beats.filter((b) => b.changed).length;
      toast?.(script ? `Script v${s.version} saved — ${changed} beat${changed === 1 ? "" : "s"} changed` : `Script saved — ${s.beats.length} beats found`, "success");
    } catch (e: any) { toast?.(e?.message || "Couldn't read that PDF", "error"); }
    setBusy(false);
  };
  const setTreatment = async (b: ScriptBeat, t: Treatment) => {
    if (!script || !supabase) return;
    const beats = script.beats.map((x) => (x.id === b.id ? { ...x, treatment: t } : x));
    onChanged({ ...script, beats });
    await supabase.from("studio_scripts").update({ beats, updated_at: new Date().toISOString() }).eq("id", script.id);
  };

  const beats = (script?.beats || []).filter((b) => !hideSkip || b.treatment !== "skip");
  const totalSec = (script?.beats || []).filter((b) => b.treatment !== "skip").reduce((s, b) => s + (b.est_seconds || 0), 0);
  const label = series && episode ? `Ep ${episode}` : projectCode;

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[60]" key="script">
        <div className="sos-ws-drawer-backdrop absolute inset-0" aria-hidden="true" onClick={onClose} />
        <motion.aside
          id="sos-ws-script-panel"
          initial={reduce ? { opacity: 0 } : { x: "100%" }} animate={reduce ? { opacity: 1 } : { x: 0 }} exit={reduce ? { opacity: 0 } : { x: "100%" }}
          transition={{ type: "spring", stiffness: 380, damping: 38 }}
          className="sos-ws-drawer sos-ws-script-drawer absolute top-0 right-0 bottom-0 flex flex-col"
          style={{ background: "var(--sos-canvas, var(--sos-surface))", borderLeft: "1px solid var(--sos-border)", boxShadow: "-24px 0 60px -30px rgba(16,24,40,.45)" }}
          aria-label="Script" role="dialog" aria-modal="true" tabIndex={-1} {...drawer}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); upload(e.dataTransfer.files?.[0]); }}
        >
          {/* header */}
          <div className="px-4 pt-[max(12px,env(safe-area-inset-top))] pb-3 border-b" style={{ borderColor: "var(--sos-border)" }}>
            <div className="flex items-center gap-2">
              <span className="w-9 h-9 rounded-xl grid place-items-center shrink-0" style={{ background: "var(--sos-violet-soft)", color: "var(--sos-primary)" }}><ScrollText className="w-[18px] h-[18px]" /></span>
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-bold uppercase tracking-wide" style={{ color: "var(--sos-text-3)" }}>Script · {label}{script ? ` · v${script.version}` : ""}</p>
                <p className="text-[14px] font-semibold truncate" style={{ color: "var(--sos-text-1)" }}>{script?.title || "No script yet"}</p>
              </div>
              <input ref={fileRef} type="file" accept="application/pdf,.pdf" className="hidden" onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ""; }} />
              {script && (
                <button type="button" onClick={() => fileRef.current?.click()} disabled={busy} className="h-8 px-2.5 rounded-full text-[12px] font-semibold inline-flex items-center gap-1" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }} title="Upload a revised version">
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />} New version
                </button>
              )}
              <button type="button" onClick={onClose} data-workspace-drawer-close className="w-8 h-8 rounded-full grid place-items-center" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }} aria-label="Close script (S)" title="Close (S)"><X className="w-4 h-4" /></button>
            </div>
            {script && (
              <>
                <div className="mt-3">
                  <div className="flex items-center justify-between text-[11.5px] font-semibold mb-1" style={{ color: "var(--sos-text-2)" }}>
                    <span>{cov.done} of {cov.need} beats have prompts</span>
                    <span className="sos-tabular" style={{ color: "var(--sos-text-3)" }}>~{Math.floor(totalSec / 60)}:{String(totalSec % 60).padStart(2, "0")} of visuals</span>
                  </div>
                  <div className="h-1.5 rounded-full overflow-hidden" style={{ background: "var(--sos-surface-2)" }}>
                    <motion.div className="h-full rounded-full" initial={false} animate={{ width: `${cov.need ? (cov.done / cov.need) * 100 : 0}%` }} transition={{ duration: 0.5, ease: EASE }} style={{ background: cov.done === cov.need && cov.need ? "var(--sos-ok-text, #12B76A)" : "var(--sos-grad-x)" }} />
                  </div>
                  {stale.size > 0 && <p className="mt-1.5 text-[11.5px] font-semibold inline-flex items-center gap-1" style={{ color: "var(--sos-warn-text)" }}><AlertTriangle className="w-3.5 h-3.5" /> {stale.size} prompt{stale.size === 1 ? "" : "s"} written for an older version</p>}
                </div>
                <div className="mt-3 inline-flex p-1 rounded-full gap-0.5" style={{ background: "var(--sos-surface-2)" }} role="tablist">
                  {([["beats", "Breakdown", Film], ["pdf", "Original", FileText], ["cast", "Cast & notes", Users]] as const).map(([id, l, I]) => (
                    <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className="relative h-8 px-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5" style={{ color: tab === id ? "var(--sos-text-1)" : "var(--sos-text-3)" }}>
                      {tab === id && <motion.span layoutId="script-tab" className="absolute inset-0 rounded-full" style={{ background: "var(--sos-surface)", boxShadow: "0 2px 8px -3px rgba(16,24,40,.25)" }} transition={{ type: "spring", stiffness: 500, damping: 40 }} />}
                      <I className="relative w-3.5 h-3.5" /><span className="relative">{l}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>

          {/* body */}
          <div data-copy className="flex-1 overflow-y-auto sos-scroll-thin overscroll-contain" ref={attachList} onScroll={(e) => readingPositions.current.set(readingKey, e.currentTarget.scrollTop)}>
            {series && !episode ? (
              <div className="p-8 text-center">
                <span className="w-14 h-14 rounded-2xl mx-auto grid place-items-center mb-3" style={{ background: "var(--sos-violet-soft)", color: "var(--sos-primary)" }}><Film className="w-6 h-6" /></span>
                <p className="text-[14px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Pick an episode tab</p>
                <p className="text-[12.5px] mt-1" style={{ color: "var(--sos-text-2)" }}>Each episode has its own script. Choose Episode 1, 2, 3… above to see or add it.</p>
              </div>
            ) : loading && !script ? (
              <div className="p-4 grid gap-3">{[0, 1, 2].map((i) => <div key={i} className="h-28 rounded-2xl sos-shimmer" />)}</div>
            ) : !script ? (
              <button type="button" onClick={() => fileRef.current?.click()} disabled={busy}
                className="m-4 w-[calc(100%-2rem)] rounded-2xl border-2 border-dashed p-8 text-center transition-colors"
                style={{ borderColor: drag ? "var(--sos-primary)" : "var(--sos-border)", background: drag ? "var(--sos-violet-soft)" : "transparent" }}>
                <input ref={fileRef} type="file" accept="application/pdf,.pdf" className="hidden" onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ""; }} />
                <span className="w-14 h-14 rounded-2xl mx-auto grid place-items-center mb-3" style={{ background: "var(--sos-violet-soft)", color: "var(--sos-primary)" }}>{busy ? <Loader2 className="w-6 h-6 animate-spin" /> : <BookOpen className="w-6 h-6" />}</span>
                <p className="text-[14px] font-semibold" style={{ color: "var(--sos-text-1)" }}>{busy ? "Reading the script…" : `Add the client's script for ${label}`}</p>
                <p className="text-[12.5px] mt-1 leading-relaxed" style={{ color: "var(--sos-text-2)" }}>Drop the PDF here or tap to choose. It's broken into beats (each visual + the V.O. over it), with cast, director notes and timing. Claude can also push it with the prompts.</p>
              </button>
            ) : tab === "pdf" ? (
              script.file_path ? <PdfPages path={script.file_path} jump={jump} /> : <p className="p-6 text-[13px]" style={{ color: "var(--sos-text-2)" }}>Claude sent this breakdown without the PDF. Upload the PDF to see the original pages.</p>
            ) : tab === "cast" ? (
              <div className="p-4 space-y-4">
                {script.notes.length > 0 && (
                  <section>
                    <p className="text-[11px] font-bold uppercase tracking-wide mb-2" style={{ color: "var(--sos-text-3)" }}>Director notes</p>
                    <div className="space-y-2">{script.notes.map((n, i) => (
                      <div key={i} className="rounded-xl p-3 text-[13px] leading-relaxed" style={{ background: "#FFF8E6", color: "#7A4B00", border: "1px solid #F5DFA8" }}>
                        <span className="font-bold mr-1">{n.beat}</span>{n.text}
                      </div>
                    ))}</div>
                  </section>
                )}
                <section>
                  <p className="text-[11px] font-bold uppercase tracking-wide mb-2" style={{ color: "var(--sos-text-3)" }}>Cast in this script</p>
                  <div className="space-y-2">{script.cast_list.map((c) => (
                    <div key={c.name} className="rounded-xl p-3" style={{ background: "var(--sos-surface)", border: "1px solid var(--sos-border)" }}>
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[14px] font-bold" style={{ color: "var(--sos-text-1)" }}>{c.name}</p>
                        <span className="text-[11px] font-semibold sos-tabular" style={{ color: "var(--sos-text-3)" }}>{c.beats.length} beat{c.beats.length === 1 ? "" : "s"}</span>
                      </div>
                      {c.traits.length > 0 && <ul className="mt-1 text-[12.5px] list-disc pl-4 space-y-0.5" style={{ color: "var(--sos-text-2)" }}>{c.traits.map((t) => <li key={t}>{t}</li>)}</ul>}
                      <div className="mt-2 flex flex-wrap gap-1">{c.beats.map((b) => (
                        <button key={b} type="button" onClick={() => { setTab("beats"); setTimeout(() => listRef.current?.querySelector(`[data-beat="${b}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 80); }} className="h-6 px-2 rounded-full text-[11px] font-bold sos-tabular" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }}>{b}</button>
                      ))}</div>
                    </div>
                  ))}</div>
                </section>
              </div>
            ) : (
              <div className="p-3 sm:p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="inline-flex items-center gap-2 text-[12px] font-semibold cursor-pointer" style={{ color: "var(--sos-text-2)" }}>
                    <input type="checkbox" checked={hideSkip} onChange={(e) => setHideSkip(e.target.checked)} className="accent-[var(--sos-primary)]" /> Hide on-camera parts
                  </label>
                  {unlinkedShots.length > 0 && onLink && (
                    <button type="button" onClick={matchPrompts} className="h-7 px-2.5 rounded-full text-[11.5px] font-bold inline-flex items-center gap-1" style={{ background: "var(--sos-primary-fill)", color: "#fff" }} title="Link the shot prompts to their beats by story order and content">
                      <ScrollText className="w-3 h-3" /> Match {unlinkedShots.length} prompt{unlinkedShots.length === 1 ? "" : "s"}
                    </button>
                  )}
                  {beatFilter && <button type="button" onClick={() => onBeatFilter(null)} className="h-7 px-2.5 rounded-full text-[11.5px] font-semibold inline-flex items-center gap-1" style={{ background: "var(--sos-primary-fill)", color: "#fff" }}>Showing {beatFilter} <X className="w-3 h-3" /></button>}
                </div>
                {beats.map((b, i) => {
                  const seg = i === 0 || beats[i - 1].segment !== b.segment;
                  const linked = byBeat.get(b.id) || [];
                  const t = TREAT[b.treatment];
                  const skip = b.treatment === "skip";
                  const missing = !skip && b.treatment !== "stock" && !linked.length;
                  const active = beatFilter === b.id || focusBeat === b.id;
                  return (
                    <React.Fragment key={b.id}>
                      {seg && <p className="pt-2 text-[10.5px] font-extrabold uppercase tracking-[.12em]" style={{ color: "var(--sos-text-3)" }}>{b.segment}</p>}
                      <motion.div data-beat={b.id} layout="position"
                        className="rounded-2xl p-3 transition-shadow"
                        style={{ background: skip ? "transparent" : "var(--sos-surface)", border: `1px solid ${active ? "var(--sos-primary)" : "var(--sos-border)"}`, boxShadow: active ? "0 0 0 3px color-mix(in srgb, var(--sos-primary) 18%, transparent)" : undefined, opacity: skip ? 0.72 : 1 }}>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {linked.length > 0 ? (
                            <span className="inline-flex items-center gap-1.5">
                              <span className="h-[22px] px-2 rounded-md text-[12px] font-extrabold sos-tabular inline-flex items-center" style={{ background: "var(--sos-ink, #101828)", color: "var(--sos-ink-text, #fff)" }} title={`Script beat ${b.id} — covered by ${linked.length} prompt${linked.length === 1 ? "" : "s"}`}>{coverLabel(linked)}</span>
                              <span className="text-[10.5px] font-bold sos-tabular" style={{ color: "var(--sos-text-3)" }}>{b.id}{linked.length > 1 ? ` · ${linked.length} prompts` : ""}</span>
                            </span>
                          ) : <span className="text-[12px] font-extrabold sos-tabular" style={{ color: "var(--sos-text-1)" }}>{b.id}</span>}
                          {b.kind === "archival" ? (
                            <span className="inline-flex p-0.5 rounded-full" style={{ background: "var(--sos-surface-2)" }}>
                              {(["stock", "recreate"] as const).map((k) => (
                                <button key={k} type="button" onClick={() => setTreatment(b, k)} className="h-[20px] px-2 rounded-full text-[10.5px] font-bold" style={b.treatment === k ? { background: TREAT[k].bg, color: TREAT[k].fg } : { color: "var(--sos-text-3)" }}>{k === "stock" ? "Stock" : "Recreate"}</button>
                              ))}
                            </span>
                          ) : <Tag bg={t.bg} fg={t.fg}>{skip ? <Camera className="w-3 h-3" /> : null}{t.label}</Tag>}
                          {b.est_seconds > 0 && !skip && <Tag bg="var(--sos-surface-2)" fg="var(--sos-text-2)"><Clock className="w-3 h-3" />~{b.est_seconds}s</Tag>}
                          {b.changed && <Tag bg="var(--sos-warn-bg)" fg="var(--sos-warn-text)">Changed in v{script.version}</Tag>}
                          {b.transition && <Tag bg="var(--sos-surface-2)" fg="var(--sos-text-3)">{b.transition}</Tag>}
                          <button type="button" onClick={() => { setJump(b.pages[b.pages.length - 1]); setTab("pdf"); }} className="ml-auto text-[11px] font-semibold sos-tabular" style={{ color: "var(--sos-primary)" }} title="See the reference on the original page">p.{b.pages.join("–")}</button>
                        </div>
                        {(b.location || b.time || b.characters.length > 0) && !skip && (
                          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px]" style={{ color: "var(--sos-text-2)" }}>
                            {(b.location || b.time) && <span className="inline-flex items-center gap-1 capitalize"><MapPin className="w-3 h-3" />{[b.location, b.time].filter(Boolean).join(" · ")}</span>}
                            {b.characters.map((c) => <span key={c} className="font-semibold" style={{ color: "var(--sos-text-1)" }}>{c}</span>)}
                          </div>
                        )}
                        {b.direction && <p className="mt-1.5 text-[13px] leading-relaxed" style={{ color: "var(--sos-text-1)" }}>{b.direction}</p>}
                        {b.vo && <p className={`mt-1.5 text-[12.5px] leading-relaxed ${skip ? "" : "pl-2.5 border-l-2"}`} style={{ color: "var(--sos-text-2)", borderColor: "var(--sos-border)" }}>{!skip && <span className="text-[10px] font-extrabold uppercase mr-1" style={{ color: "var(--sos-text-3)" }}>V.O.</span>}{skip ? b.vo.slice(0, 160) + (b.vo.length > 160 ? "…" : "") : b.vo}</p>}
                        {b.notes.map((n) => <p key={n} className="mt-2 rounded-lg px-2.5 py-1.5 text-[12px] font-medium" style={{ background: "#FFF8E6", color: "#7A4B00" }}>{n}</p>)}
                        {(b.continuity || []).map((n) => <p key={n} className="mt-1.5 text-[11.5px] font-semibold" style={{ color: "#B45309" }}>Continuity: {n}</p>)}
                        {!skip && (
                          <div className="mt-2 flex flex-wrap items-center gap-1">
                            {linked.map((p) => (
                              <button key={p.id} type="button" onClick={() => onGoToPrompt(p.id)} className="h-6 px-2 rounded-full text-[11px] font-semibold inline-flex items-center gap-1" style={stale.has(p.id) ? { background: "var(--sos-warn-bg)", color: "var(--sos-warn-text)" } : { background: "var(--sos-violet-soft)", color: "var(--sos-primary)" }} title={p.title}>
                                {p.status === "approved" && <Check className="w-3 h-3" />}{p.code}{stale.has(p.id) && " · review"}
                              </button>
                            ))}
                            {missing && <span className="text-[11px] font-semibold" style={{ color: "#D92D20" }}>No prompt yet</span>}
                            {linked.length > 0 && <button type="button" onClick={() => onBeatFilter(beatFilter === b.id ? null : b.id)} className="ml-auto text-[11px] font-semibold" style={{ color: "var(--sos-text-3)" }}>{beatFilter === b.id ? "Show all prompts" : "Only these prompts"}</button>}
                          </div>
                        )}
                      </motion.div>
                    </React.Fragment>
                  );
                })}
              </div>
            )}
          </div>
          {drag && script && <div className="absolute inset-0 grid place-items-center pointer-events-none" style={{ background: "color-mix(in srgb, var(--sos-primary) 14%, transparent)" }}><p className="px-4 py-2 rounded-full text-[13px] font-semibold" style={{ background: "var(--sos-surface)", color: "var(--sos-primary)" }}>Drop to upload a new version</p></div>}
        </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
};

/** Edge tab that opens the panel (always visible). */
export const ScriptHandle: React.FC<{ onOpen: () => void; has: boolean; missing: number; label: string; inline?: boolean }> = ({ onOpen, has, missing, label, inline }) => (
  <motion.button type="button" onClick={onOpen} initial={{ x: 40 }} animate={{ x: 0 }} transition={{ type: "spring", stiffness: 400, damping: 30 }}
    className={`${inline ? "relative flex flex-col" : "fixed z-[55] right-0 top-1/2 hidden lg:flex lg:flex-col"} items-center gap-1.5 px-2 py-3 rounded-l-2xl text-[12px] font-bold`}
    style={{ ...(inline ? {} : { y: "-50%" }), background: "var(--sos-primary-fill)", color: "var(--sos-on-primary, #fff)", boxShadow: "0 10px 30px -10px color-mix(in srgb, var(--sos-primary-fill) 60%, transparent)" }} title="Script (S)" aria-label="Open script">
    <ScrollText className="w-4 h-4" />
    <span className="[writing-mode:vertical-rl] rotate-180">{has ? `Script · ${label}` : "Add script"}</span>
    {has && missing > 0 && <span className="min-w-[18px] h-[18px] px-1 rounded-full grid place-items-center text-[10px] sos-tabular" style={{ background: "#fff", color: "var(--sos-primary)" }}>{missing}</span>}
  </motion.button>
);

/** Beat picker chip on a prompt card. */
export const BeatChip: React.FC<{ beat?: string | null; beats: ScriptBeat[]; stale?: boolean; onPick: (id: string | null) => void; onShow?: (id: string) => void }> = ({ beat, beats, stale, onPick, onShow }) => {
  if (!beats.length) return null;
  const b = beats.find((x) => x.id === beat);
  return (
    <span className="inline-flex shrink-0 items-center h-6 rounded-full overflow-hidden text-[11.5px] font-semibold whitespace-nowrap" style={stale ? { background: "var(--sos-warn-bg)", color: "var(--sos-warn-text)" } : b ? { background: "var(--sos-ok-bg)", color: "var(--sos-ok-text)" } : { background: "var(--sos-surface-2)", color: "var(--sos-text-3)" }}>
      {b && onShow && <button type="button" onClick={() => onShow(b.id)} className="h-6 pl-2.5 pr-1.5 inline-flex items-center gap-1 whitespace-nowrap" title={`${stale ? "The script changed since this prompt was written. " : ""}${b.direction || b.vo}`}><ScrollText className="w-3 h-3 shrink-0" />{b.id}{stale && <span className="opacity-80">· script changed</span>}</button>}
      <label className={`relative h-6 inline-flex items-center cursor-pointer whitespace-nowrap ${b ? "px-1.5 border-l" : "pl-2.5 pr-2.5"}`} style={b ? { borderColor: "color-mix(in srgb, currentColor 25%, transparent)" } : undefined} title="Which script beat this prompt makes">
        {!b && <><ScrollText className="w-3 h-3 mr-1" />Link to script</>}{b && <ChevronDown className="w-3 h-3" />}
        <select value={beat || ""} onChange={(e) => onPick(e.target.value || null)} className="absolute inset-0 opacity-0 cursor-pointer" aria-label="Script beat">
          <option value="">Not linked</option>
          {beats.filter((x) => x.treatment !== "skip").map((x) => <option key={x.id} value={x.id}>{x.id} · {(x.direction || x.vo).slice(0, 60)}</option>)}
        </select>
      </label>
    </span>
  );
};

export type { ParsedScript };

import { WorkspaceCount } from "./WorkspaceCount";
// Workspace sections — Prompt Studio · Files · Analytics · Settings.
// Standard in every theme; Signal Deck restyles them as a console (signal.css).
import React, { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion } from "motion/react";
import { differenceInCalendarDays, format, parseISO, subDays } from "date-fns";
import {
  AlertTriangle, ArrowUpRight, BarChart3, Check, Clapperboard, Download, Film, Folder, FolderOpen, Gauge, Image as ImageIcon, LayoutGrid, Link2, List, Lock, Plus,
  Bot, Radio, Search, Settings2, SlidersHorizontal, Sparkles, Trash2, Wand2, X, Zap,
} from "lucide-react";
import { supabase } from "../../lib/supabase";
import { applyDefaultsToPending, changedKinds } from "../applyDefaults";
import { AiControlPanel } from "./AiControlPanel";
import { nextKey, type PromptRef } from "../prompts/models";
import { isVideoUrl, type LibItem } from "./MediaLibrary";
import { useStudioOS } from "../StudioOSContext";
import { RX } from "../editSuite/groups";
import { PushToDrive, usePush } from "../editSuite/DriveSave";
import type { HubAsset } from "./WorkspaceHub";
import { modelsFor, useMcpCatalog } from "./PromptComposer";
import { EASE } from "../motion";
import { DECK_ASPECTS, DECK_DEFAULTS, DECK_RESOLUTIONS, kindDefaults, normalizeDeckPrefs, type DeckKind, type DeckPrefs, type DeckPreset, type GenDefaults } from "../workspacePrefs";

export type DeckSection = "studio" | "files" | "analytics" | "settings";

/* ---------- prefs: studio-wide in studio_settings.workspace_prefs (MCP-editable), cached locally ---------- */
export type { DeckPrefs, DeckPreset, GenDefaults } from "../workspacePrefs";
export { DECK_DEFAULTS } from "../workspacePrefs";
const KEY = "sos-ws-deck-prefs";
let cache: DeckPrefs | null = null;
let rowId: string | null = null;
let started = false;
const subs = new Set<() => void>();
const emit = (p: DeckPrefs) => { cache = p; try { localStorage.setItem(KEY, JSON.stringify(p)); } catch {} subs.forEach((f) => f()); };
const read = (): DeckPrefs => {
  if (cache) return cache;
  try { cache = normalizeDeckPrefs(JSON.parse(localStorage.getItem(KEY) || "{}")); } catch { cache = { ...DECK_DEFAULTS }; }
  return cache!;
};
/** Load the studio's saved settings once, then follow changes made in other tabs or by ChatGPT / Claude. */
function startSync() {
  if (started) return; started = true;
  supabase.from("studio_settings").select("id,workspace_prefs").is("archived_at", null).limit(1).maybeSingle().then(({ data, error }) => {
    if (error || !data) return; // column not migrated yet: stay on the local copy
    rowId = data.id;
    const remote = data.workspace_prefs && Object.keys(data.workspace_prefs).length ? normalizeDeckPrefs(data.workspace_prefs) : null;
    if (remote) emit(remote);
    else supabase.from("studio_settings").update({ workspace_prefs: read() }).eq("id", rowId).then(() => {}, () => {});
    supabase.channel("sos-ws-prefs").on("postgres_changes", { event: "UPDATE", schema: "public", table: "studio_settings", filter: `id=eq.${rowId}` }, (m: any) => {
      const w = m.new?.workspace_prefs;
      if (w && JSON.stringify(normalizeDeckPrefs(w)) !== JSON.stringify(cache)) emit(normalizeDeckPrefs(w));
    }).subscribe();
  }, () => {});
}
export const setDeckPrefs = (p: DeckPrefs) => {
  const clean = normalizeDeckPrefs(p);
  emit(clean);
  if (rowId) supabase.from("studio_settings").update({ workspace_prefs: clean }).eq("id", rowId).then(() => {}, () => {});
};
/** The latest saved settings, outside React. */
export const readDeckPrefs = () => read();
export const useDeckPrefs = () => { startSync(); return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, read, read); };
/** Starting values for a new prompt from Settings → Generation matrix (per kind). */
export const composerDefaults = (p: DeckPrefs) => kindDefaults(p, p.kind);
export const composerKindDefaults = (p: DeckPrefs) => ({ image: kindDefaults(p, "image"), video: kindDefaults(p, "video") });

const download = (name: string, body: string, type: string) => {
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([body], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};

/* ---------- minimal prompt shape the sections read ---------- */
export interface DeckPrompt {
  id: string; code: string; title: string; kind: "image" | "video"; status: string; tags: string[]; episode?: number | null; revision?: number;
  settings: Record<string, any>; references: PromptRef[]; results: { url: string; at?: string; model?: string; tool?: string; label?: string }[];
  generation?: { status?: string; server?: string; server_id?: string; started_at?: string; updated_at?: string; percent?: number | null; percent_live?: boolean; progress?: string | null; credits_used?: number } | null;
  updated_at: string; created_at: string;
}
const done = (p: DeckPrompt) => p.status === "generated" || p.status === "approved";

/* ---------- section tabs (top right of the workspace) ---------- */
export const DeckTabs: React.FC<{ value: DeckSection; onChange: (s: DeckSection) => void; files: number; pct: number; ready?: boolean; pending?: boolean }> = ({ value, onChange, files, pct, ready = true, pending }) => {
  const tabs: { id: DeckSection; n: string; label: string; icon: React.ReactNode; extra?: string }[] = [
    { id: "studio", n: "01", label: "Prompt Studio", icon: <Wand2 className="w-3.5 h-3.5" /> },
    { id: "files", n: "02", label: "Files", icon: value === "files" ? <FolderOpen className="w-3.5 h-3.5" /> : <Folder className="w-3.5 h-3.5" />, extra: String(files) },
    { id: "analytics", n: "03", label: "Analytics", icon: <BarChart3 className="w-3.5 h-3.5" />, extra: `${pct}%` },
    { id: "settings", n: "04", label: "Settings", icon: <Settings2 className="w-3.5 h-3.5" /> },
  ];
  return (
    <div role="tablist" aria-label="Workspace sections" className="flex items-center gap-1.5 overflow-x-auto max-w-full py-1 px-0.5" style={{ scrollbarWidth: "none" }}>
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={value === t.id} onClick={() => onChange(t.id)} className="deck-tab deck-tab-slide">
          {value === t.id && <motion.span layoutId="deck-tab-pill" className="deck-tab-pill" transition={{ type: "spring", stiffness: 420, damping: 36, mass: 0.8 }} aria-hidden />}
          <span className="deck-tab-in"><span className="deck-n deck-num">{t.n}.</span>{t.icon}<span>{t.label}</span>{t.extra != null && <WorkspaceCount value={ready ? `(${t.extra})` : null} pending={pending} className="deck-n" width="3.4ch" />}</span>
        </button>
      ))}
    </div>
  );
};

export const SECTION_NOTE: Record<DeckSection, string> = {
  studio: "Prompt Studio · Pick a project, work its prompts, generate through your MCPs.",
  files: "Files · Manage plates, patch @references into prompts, and approve to Hub.",
  analytics: "Analytics · Episode velocity, MCP throughput and the live render queue.",
  settings: "Settings · MCP connectors, generation defaults, presets and studio automation.",
};

/* ================= FILES ================= */
type Coll = "all" | "frames" | "chars" | "plates" | "props" | "videos" | "refs" | "hub";
const COLLS: { id: Coll; label: string; chip?: string }[] = [
  { id: "all", label: "All assets", chip: "All" }, { id: "frames", label: "Master frames", chip: "Master" }, { id: "chars", label: "Character refs", chip: "Char" },
  { id: "plates", label: "Location plates", chip: "Loc" }, { id: "props", label: "Prop plates", chip: "Props" }, { id: "videos", label: "Video takes", chip: "Video" },
  { id: "refs", label: "Marked references" }, { id: "hub", label: "Approved to Hub" },
];

export const FilesView: React.FC<{
  projectId: string; items: LibItem[]; prompts: DeckPrompt[]; hub: HubAsset[]; projectCode: string; episodeLabel: string; activePrompt: DeckPrompt | null;
  onSetRefs: (promptId: string, refs: PromptRef[]) => Promise<boolean>; onMarkRef: (it: LibItem, on?: boolean) => void; onOpen: (it: LibItem) => void;
  onApprove: (it: LibItem) => void; onAddSample: (promptId: string, url: string, label: string) => Promise<boolean>; toast?: (m: string, k?: any) => void;
}> = ({ projectId, items, prompts, hub, projectCode, episodeLabel, activePrompt, onSetRefs, onMarkRef, onOpen, onApprove, onAddSample, toast }) => {
  const prefs = useDeckPrefs();
  const { isOwner } = useStudioOS() as any, drive = usePush(projectId);
  const [coll, setColl] = useState<Coll>("all");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [layout, setLayout] = useState<"grid" | "list">(() => { try { return (localStorage.getItem("sos-files-layout") as any) || "grid"; } catch { return "grid"; } });
  const [slot, setSlot] = useState<string>("new");
  const [adding, setAdding] = useState(false);
  const [link, setLink] = useState(""); const [linkLabel, setLinkLabel] = useState("");
  useEffect(() => { try { localStorage.setItem("sos-files-layout", layout); } catch {} }, [layout]);

  const byId = useMemo(() => new Map(prompts.map((p) => [p.id, p])), [prompts]);
  const hubPrompts = useMemo(() => new Set(hub.map((a) => a.source_prompt_id).filter(Boolean) as string[]), [hub]);
  const idOf = (it: LibItem) => `${it.promptId}:${it.index}`;
  const text = (it: LibItem) => { const p = byId.get(it.promptId); return `${it.label || ""} ${it.promptTitle} ${(p?.tags || []).join(" ")}`; };
  const isVid = (it: LibItem) => it.kind === "video" || isVideoUrl(it.url);
  const inColl = (it: LibItem, c: Coll) => {
    const p = byId.get(it.promptId);
    if (c === "all") return true;
    if (c === "videos") return isVid(it);
    if (c === "refs") return !!it.ref;
    if (c === "hub") return p?.status === "approved" || hubPrompts.has(it.promptId);
    return !isVid(it) && RX[c].test(text(it));
  };
  const typeChip = (it: LibItem) => (isVid(it) ? "Video" : RX.chars.test(text(it)) ? "Character" : RX.plates.test(text(it)) ? "Location" : RX.props.test(text(it)) ? "Prop" : RX.frames.test(text(it)) ? "Master" : null);
  const counts = useMemo(() => Object.fromEntries(COLLS.map((c) => [c.id, items.filter((it) => inColl(it, c.id)).length])), [items, byId, hubPrompts]); // eslint-disable-line react-hooks/exhaustive-deps
  const ql = q.trim().toLowerCase();
  const shown = items.filter((it) => inColl(it, coll) && (!ql || (ql.startsWith("@")
    ? (byId.get(it.promptId)?.tags || []).some((t) => t.toLowerCase().includes(ql.slice(1))) || prompts.some((p) => (p.references || []).some((r) => r.url === it.url && ("@" + r.key).includes(ql)))
    : `${text(it)} ${it.promptCode} ${it.model || ""}`.toLowerCase().includes(ql))));
  const cur = shown.find((it) => idOf(it) === sel) || shown[0] || null;
  const curP = cur ? byId.get(cur.promptId) : null;
  const vids = items.filter(isVid).length;
  const activeRefs = activePrompt?.references || [];
  const refOf = (url: string) => activeRefs.find((r) => r.url === url);
  const withResults = prompts.filter((p) => (p.results || []).length).length;
  const vaultPct = prompts.length ? Math.round((withResults / prompts.length) * 100) : 0;

  // reset slot choice when the inspected file or active prompt changes
  useEffect(() => { setSlot(cur && refOf(cur.url) ? refOf(cur.url)!.key : "new"); }, [cur?.url, activePrompt?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const patchIn = async (list: LibItem[], target = "new") => {
    if (!activePrompt || !list.length) return;
    let refs = [...activeRefs]; const keys: string[] = [];
    for (const it of list) {
      if (refs.some((r) => r.url === it.url)) continue;
      const type = isVid(it) ? "video" : "image";
      const base = { type, url: it.url, label: it.label || `${it.promptCode} result`, source: "library" } as const;
      if (target !== "new" && list.length === 1) { refs = refs.map((r) => (r.key === target ? { ...r, ...base, key: r.key, type: r.type, role: r.role, media_id: undefined, mirror_url: undefined, mcp_ids: undefined } : r)); keys.push(target); }
      else { const key = nextKey(refs, type); refs.push({ key, ...base }); keys.push(key); }
    }
    if (!keys.length) { toast?.("Already patched into " + activePrompt.code, "info"); return; }
    if (await onSetRefs(activePrompt.id, refs)) {
      toast?.(`Patched ${keys.map((k) => "@" + k).join(", ")} into ${activePrompt.code}`, "success");
      if (prefs.autoLock) list.forEach((it) => !it.ref && onMarkRef(it, true));
    }
  };
  const unpatch = async (key: string) => { if (activePrompt && (await onSetRefs(activePrompt.id, activeRefs.filter((r) => r.key !== key)))) toast?.(`Removed @${key} from ${activePrompt.code}`, "info"); };
  const pickedItems = items.filter((it) => picked.has(idOf(it)));
  const toggle = (it: LibItem) => setPicked((s) => { const n = new Set(s); n.has(idOf(it)) ? n.delete(idOf(it)) : n.add(idOf(it)); return n; });

  // linked prompts (who uses this file) + versions (the origin prompt's other results)
  const linked = cur ? prompts.filter((p) => p.id === cur.promptId || (p.references || []).some((r) => r.url === cur.url)) : [];
  const versions = cur ? items.filter((it) => it.promptId === cur.promptId).sort((a, b) => a.index - b.index) : [];

  const card = (it: LibItem) => {
    const id = idOf(it); const p = byId.get(it.promptId); const rk = refOf(it.url)?.key; const tc = typeChip(it); const on = picked.has(id);
    if (layout === "list") return (
      <div key={id} className="deck-asset flex items-center gap-3 p-2" aria-selected={cur === it} role="button" tabIndex={0} onClick={() => setSel(id)} onKeyDown={(e) => e.key === "Enter" && setSel(id)}>
        <input type="checkbox" checked={on} onChange={() => toggle(it)} onClick={(e) => e.stopPropagation()} aria-label="Select file" className="accent-[var(--deck-acc)]" />
        <div className="w-16 h-11 rounded-[8px] overflow-hidden bg-black/30 shrink-0">{isVid(it) ? <video src={it.url} poster={it.thumb} muted preload="metadata" className="w-full h-full object-cover" /> : <img src={it.thumb || it.url} alt="" loading="lazy" className="w-full h-full object-cover" />}</div>
        <div className="min-w-0 flex-1"><p className="text-[12.5px] font-semibold truncate" style={{ color: "var(--sos-text-1)" }}>{it.label || it.promptTitle}</p><p className="deck-mono text-[10.5px] truncate" style={{ color: "var(--sos-text-3)" }}>{it.promptCode} · {it.model || p?.settings?.model || "—"}</p></div>
        {rk && <span className="deck-chip y">@{rk}</span>}{p?.status === "approved" && <span className="deck-chip g">Approved</span>}{tc && <span className="deck-chip hidden sm:inline-flex">{tc}</span>}
      </div>
    );
    return (
      <div key={id} className="deck-asset cursor-pointer" aria-selected={cur === it} role="button" tabIndex={0} onClick={() => setSel(id)} onKeyDown={(e) => e.key === "Enter" && setSel(id)}>
        <div className="relative aspect-[4/3] bg-black/30">
          {isVid(it) ? <video src={it.url} poster={it.thumb} muted playsInline preload="metadata" className="absolute inset-0 w-full h-full object-cover" />
            : <img src={it.thumb || it.url} alt="" loading="lazy" className="absolute inset-0 w-full h-full object-cover" />}
          <div className="absolute top-1.5 left-1.5 flex gap-1 flex-wrap pr-8">
            {p?.status === "approved" && <span className="deck-chip g">Approved</span>}
            {rk && <span className="deck-chip y">@{rk}</span>}
          </div>
          <button type="button" aria-label={on ? "Unselect" : "Select"} aria-pressed={on} onClick={(e) => { e.stopPropagation(); toggle(it); }}
            className="absolute top-1.5 right-1.5 w-6 h-6 rounded-[7px] grid place-items-center" style={{ background: on ? "var(--deck-acc)" : "rgba(0,0,0,.55)", color: on ? "var(--deck-on)" : "#fff", boxShadow: "0 0 0 1px rgba(255,255,255,.35)" }}>
            {on && <Check className="w-3.5 h-3.5" />}
          </button>
          <span className="deck-chip absolute bottom-1.5 right-1.5" style={{ background: "rgba(0,0,0,.62)", color: "#fff" }}>{tc || (it.aspect || p?.settings?.aspect || "—")}</span>
        </div>
        <div className="p-2.5 flex items-end gap-2">
          <div className="min-w-0 flex-1"><p className="text-[12.5px] font-semibold truncate" style={{ color: "var(--sos-text-1)" }}>{it.label || it.promptTitle}</p>
            <p className="deck-mono text-[10.5px] truncate" style={{ color: "var(--sos-text-3)" }}>{it.promptCode} · {it.model || p?.settings?.model || "—"}</p></div>
          {it.ref ? <Lock className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--sos-text-3)" }} /> : rk ? <Link2 className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--deck-acc-text)" }} /> : null}
        </div>
      </div>
    );
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[230px_minmax(0,1fr)] xl:grid-cols-[230px_minmax(0,1fr)_290px] 2xl:grid-cols-[260px_minmax(0,1fr)_320px] gap-4 items-start">
      <div className="space-y-4 lg:sticky lg:top-[88px]">
        <aside className="deck-card p-4">
          <div className="flex items-center justify-between"><p className="deck-cap">Studio vault</p><span className="deck-mono text-[12px] font-bold" style={{ color: "var(--deck-acc-text)" }}>{vaultPct}%</span></div>
          <div className="deck-meter mt-2.5"><i style={{ width: `${vaultPct}%` }} /></div>
          <p className="mt-2 deck-mono text-[11px]" style={{ color: "var(--sos-text-3)" }}>{items.length} files · {items.length - vids} img · {vids} vid · {withResults}/{prompts.length} prompts filled</p>
        </aside>
        <aside className="deck-card p-3">
          <div className="flex items-center justify-between px-2 pb-1"><p className="deck-cap">Collections</p><span className="deck-cap !text-[10px]">{COLLS.length} banks</span></div>
          {COLLS.map((c) => (
            <button key={c.id} type="button" className="deck-row text-[13px]" aria-current={coll === c.id} onClick={() => setColl(c.id)}>
              <span className="inline-flex items-center gap-2 min-w-0"><Folder className="w-3.5 h-3.5 shrink-0" /><span className="truncate">{c.label}</span></span>
              <span className="deck-mono text-[11px] sos-tabular">{counts[c.id]}</span>
            </button>
          ))}
        </aside>
        <aside className="deck-card p-3.5">
          <div className="flex items-center justify-between gap-2"><p className="deck-cap">Patchbay{activePrompt ? ` · ${activePrompt.code}` : ""}</p>{activePrompt && <span className="deck-chip g">{activeRefs.length} slots</span>}</div>
          {!activePrompt ? <p className="mt-2 text-[12px]" style={{ color: "var(--sos-text-3)" }}>Open a prompt in Prompt Studio — its reference slots show here.</p> : (
            <>
              <p className="mt-1 text-[11.5px] truncate" style={{ color: "var(--sos-text-3)" }}>Active slots on {activePrompt.title}</p>
              <div className="mt-2.5 grid grid-cols-4 gap-1.5">
                {activeRefs.map((r) => (
                  <div key={r.key} className="relative group rounded-[9px] overflow-hidden aspect-square" style={{ background: "var(--sos-surface-2)", boxShadow: slot === r.key ? "0 0 0 1.5px var(--deck-acc)" : "0 0 0 1px var(--deck-ln)" }} title={r.label || r.key}>
                    {r.url && r.type === "image" ? <img src={r.url} alt="" className="absolute inset-0 w-full h-full object-cover opacity-70" /> : null}
                    <button type="button" onClick={() => setSlot(r.key)} className="absolute inset-0 grid place-items-center"><span className="deck-mono text-[10.5px] font-bold px-1 rounded" style={{ background: "rgba(0,0,0,.6)", color: "#ffd23f" }}>@{(r.key || "file").replace("image", "img").replace("video", "vid").replace("audio", "aud")}</span></button>
                    <button type="button" onClick={() => unpatch(r.key)} aria-label={`Remove @${r.key}`} className="absolute top-0.5 right-0.5 w-4 h-4 rounded grid place-items-center opacity-0 group-hover:opacity-100 focus:opacity-100" style={{ background: "rgba(0,0,0,.7)", color: "#fff" }}><X className="w-3 h-3" /></button>
                  </div>
                ))}
                <button type="button" onClick={() => { setSlot("new"); if (cur) patchIn([cur]); }} disabled={!cur} className="aspect-square rounded-[9px] grid place-items-center deck-mono text-[11px]" style={{ border: "1px dashed var(--sos-border)", color: "var(--sos-text-2)" }} title="Patch the inspected file into a new slot"><Plus className="w-4 h-4" /></button>
              </div>
            </>
          )}
        </aside>
      </div>

      <section className="min-w-0 space-y-3">
        <div className="deck-card p-3 space-y-2.5">
          <div className="flex gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4" style={{ color: "var(--sos-text-3)" }} />
              <input className="deck-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search files, @tags, or prompt IDs" aria-label="Search files" />
            </div>
            <button type="button" className="deck-btn y shrink-0" onClick={() => setAdding((v) => !v)} disabled={!activePrompt} title={activePrompt ? `Add a file to ${activePrompt.code} by link` : "Open a prompt first"}><Plus className="w-4 h-4" /><span className="hidden sm:inline">Add sample</span></button>
          </div>
          <AnimatePresence initial={false}>
            {adding && activePrompt && (
              <motion.form initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden"
                onSubmit={async (e) => { e.preventDefault(); if (!/^https:\/\//.test(link.trim())) { toast?.("Paste a public https link", "warn"); return; } if (await onAddSample(activePrompt.id, link.trim(), linkLabel.trim())) { setLink(""); setLinkLabel(""); setAdding(false); toast?.(`Added to ${activePrompt.code} as a reference file`, "success"); } }}>
                <div className="flex flex-col sm:flex-row gap-2 pt-0.5">
                  <input className="deck-input !pl-3 flex-[2]" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://… image or video link (Drive, CDN, MCP result)" />
                  <input className="deck-input !pl-3 flex-1" value={linkLabel} onChange={(e) => setLinkLabel(e.target.value)} placeholder="Label (e.g. CHAR_nimai)" />
                  <button type="submit" className="deck-btn g shrink-0">Save to {activePrompt.code}</button>
                </div>
              </motion.form>
            )}
          </AnimatePresence>
          <div className="flex items-center gap-1.5 overflow-x-auto" style={{ scrollbarWidth: "none" }}>
            {COLLS.filter((c) => c.chip).map((c) => <button key={c.id} type="button" className="deck-tab !h-8 !px-2.5" aria-selected={coll === c.id} onClick={() => setColl(c.id)}>{c.chip} ({counts[c.id]})</button>)}
            <span className="flex-1" />
            <span className="deck-chip g shrink-0">{episodeLabel}</span>
            <button type="button" className="deck-tab !h-8 !w-8 !px-0 justify-center" aria-selected={layout === "grid"} aria-label="Grid" onClick={() => setLayout("grid")}><LayoutGrid className="w-3.5 h-3.5" /></button>
            <button type="button" className="deck-tab !h-8 !w-8 !px-0 justify-center" aria-selected={layout === "list"} aria-label="List" onClick={() => setLayout("list")}><List className="w-3.5 h-3.5" /></button>
          </div>
        </div>

        <AnimatePresence initial={false}>
          {picked.size > 0 && (
            <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} className="deck-card p-3 flex items-center gap-2 flex-wrap" style={{ boxShadow: "0 0 0 1px color-mix(in srgb, var(--deck-acc) 55%, transparent), 0 0 24px -10px var(--deck-acc)" }}>
              <span className="deck-chip y">{picked.size} selected</span>
              <span className="text-[12px] mr-auto" style={{ color: "var(--sos-text-2)" }}>Batch patch or approve</span>
              <button type="button" className="deck-btn g !h-8" disabled={!activePrompt} onClick={() => { patchIn(pickedItems); setPicked(new Set()); }}>Patch to {activePrompt?.code || "prompt"}</button>
              <button type="button" className="deck-btn !h-8" disabled={picked.size !== 1} title={picked.size !== 1 ? "Approve one file at a time" : undefined} onClick={() => { onApprove(pickedItems[0]); setPicked(new Set()); }}>Approve to Hub</button>
              {isOwner && <button type="button" className="deck-btn !h-8" disabled={drive.busy} onClick={async () => { const n = pickedItems.length; if (await drive.push(pickedItems.map((it) => it.url))) { toast?.(`${n} ${n === 1 ? "file is" : "files are"} on the way to Drive`, "success"); setPicked(new Set()); } }}>Push to Drive</button>}
              <button type="button" className="deck-btn !h-8" onClick={() => { pickedItems.forEach((it) => !it.ref && onMarkRef(it, true)); toast?.(`Marked ${pickedItems.length} as reference`, "success"); setPicked(new Set()); }}>Tag @ref</button>
              <button type="button" className="deck-btn !h-8 !px-2.5" aria-label="Clear selection" onClick={() => setPicked(new Set())}><X className="w-4 h-4" /></button>
            </motion.div>
          )}
        </AnimatePresence>

        {drive.dialog}
        <div className="deck-card p-3 md:p-4">
          <div className="flex items-center justify-between gap-2 flex-wrap mb-3">
            <p className="text-[15px] font-semibold" style={{ color: "var(--sos-text-1)" }}>{COLLS.find((c) => c.id === coll)?.label} · {projectCode}</p>
            <span className="deck-chip">{shown.length} shown</span>
          </div>
          {shown.length === 0 ? (
            <div className="py-14 text-center">
              <ImageIcon className="w-7 h-7 mx-auto mb-2" style={{ color: "var(--sos-text-3)" }} />
              <p className="text-[13px]" style={{ color: "var(--sos-text-2)" }}>{items.length ? "Nothing matches this collection or search." : "No files yet — results saved to prompts appear here."}</p>
            </div>
          ) : layout === "grid" ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 2xl:grid-cols-4 gap-3">{shown.slice(0, 200).map(card)}</div>
          ) : <div className="space-y-1.5">{shown.slice(0, 300).map(card)}</div>}
        </div>
      </section>

      <div className="space-y-4 lg:col-span-2 xl:col-span-1 xl:sticky xl:top-[88px]">
        <aside className="deck-card p-4 space-y-3">
          <div className="flex items-center justify-between"><p className="deck-cap">Asset inspector</p>{cur && <span className="deck-chip g">Active</span>}</div>
          {!cur ? <p className="text-[13px]" style={{ color: "var(--sos-text-3)" }}>Select a file.</p> : (
            <>
              <div className="rounded-[12px] overflow-hidden bg-black/40 aspect-video relative">
                {isVid(cur) ? <video key={cur.url} src={cur.url} controls playsInline className="absolute inset-0 w-full h-full object-contain" />
                  : <img src={cur.url} alt="" className="absolute inset-0 w-full h-full object-contain" />}
              </div>
              <div>
                <p className="text-[15px] font-semibold break-words" style={{ color: "var(--sos-text-1)" }}>{cur.label || cur.promptTitle}</p>
                <p className="deck-mono text-[11.5px]" style={{ color: "var(--sos-text-3)" }}>Linked to {cur.promptCode}{curP?.episode ? ` · Episode ${curP.episode}` : ""}</p>
              </div>
              <div className="rounded-[12px] px-3 py-1" style={{ background: "var(--sos-surface-2)" }}>
                {[["Resolution", `${curP?.settings?.resolution || "—"} (${cur.aspect || curP?.settings?.aspect || "—"})`], ["Source", cur.model || curP?.settings?.model || "—"],
                  ["Saved", cur.at ? format(parseISO(cur.at), "d MMM, HH:mm") : "—"],
                  ["Hub status", curP?.status === "approved" ? "Approved" : hubPrompts.has(cur.promptId) ? "In Hub" : "Not sent"]].map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-3 py-1.5 text-[12px]">
                    <span style={{ color: "var(--sos-text-3)" }}>{k}</span><span className="deck-mono truncate" style={{ color: k === "Hub status" && v === "Approved" ? "var(--sos-ok-text)" : k === "Source" ? "var(--deck-acc-text)" : "var(--sos-text-1)" }}>{v}</span>
                  </div>
                ))}
              </div>
              <label className="block">
                <span className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>Assign to reference slot</span>
                <select value={slot} onChange={(e) => setSlot(e.target.value)} disabled={!activePrompt} className="deck-input !pl-3 mt-1 appearance-auto">
                  <option value="new">New slot · @{nextKey(activeRefs, isVid(cur) ? "video" : "image")}</option>
                  {activeRefs.filter((r) => r.type === (isVid(cur) ? "video" : "image")).map((r) => <option key={r.key} value={r.key}>@{r.key} · {r.label || "slot"} (replace)</option>)}
                </select>
              </label>
              <button type="button" className="deck-btn y w-full" disabled={!activePrompt || !!refOf(cur.url)} onClick={() => patchIn([cur], slot)}>
                {refOf(cur.url) ? <><Check className="w-4 h-4" /> Patched as @{refOf(cur.url)!.key}</> : <><Link2 className="w-4 h-4" /> Patch to active prompt{activePrompt ? ` · ${activePrompt.code}` : ""}</>}
              </button>
              <PushToDrive project={projectId} url={cur.url} className="deck-btn w-full" />
              <button type="button" className="deck-btn w-full" onClick={() => onOpen(cur)}><ArrowUpRight className="w-4 h-4" /> Open in prompt card</button>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" className="deck-btn" onClick={() => onMarkRef(cur, !cur.ref)}><Lock className="w-3.5 h-3.5" /> {cur.ref ? "Unlock" : "Lock ref"}</button>
                <button type="button" className="deck-btn" onClick={() => onApprove(cur)}><Clapperboard className="w-3.5 h-3.5" /> To Hub</button>
              </div>
            </>
          )}
        </aside>
        {cur && (
          <aside className="deck-card p-4 space-y-3">
            <p className="deck-cap">Linked prompts &amp; versions</p>
            <div className="flex flex-wrap gap-1.5">{linked.map((p) => <span key={p.id} className={`deck-chip ${p.id === cur.promptId ? "y" : ""}`}>{p.code}</span>)}</div>
            <div className="space-y-0.5">
              {versions.slice().reverse().map((v) => (
                <button key={v.index} type="button" onClick={() => setSel(idOf(v))} className="deck-row !py-1.5 text-[12px]" aria-current={v.index === cur.index}>
                  <span className="deck-mono truncate">v{v.index + 1} · {v.label || v.model || "result"}{v.index === versions.length - 1 ? " (latest)" : ""}</span>
                  <span className="deck-mono text-[10.5px] shrink-0" style={{ color: "var(--sos-text-3)" }}>{v.at ? format(parseISO(v.at), "d MMM") : ""}</span>
                </button>
              ))}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};

/* ================= ANALYTICS ================= */
export const AnalyticsView: React.FC<{
  prompts: DeckPrompt[]; epPrompts: DeckPrompt[]; ep: number | "all"; epCount: number; series: boolean; hub: HubAsset[]; tasks: number;
  project: { title: string; code: string; hard_deadline?: string; promised_date?: string } | null; onOpenEpisode: (ep: number | "all") => void; onOpenPrompt: (id: string) => void;
}> = ({ prompts, epPrompts, ep, epCount, series, hub, tasks, project, onOpenEpisode, onOpenPrompt }) => {
  const { servers } = useMcpCatalog();
  const [range, setRange] = useState<"eps" | "7d">(series ? "eps" : "7d");
  const [inspect, setInspect] = useState<number | "all">(ep);
  useEffect(() => setInspect(ep), [ep]);
  const total = prompts.length;
  const weekAgo = Date.now() - 7 * 864e5;
  const newWeek = prompts.filter((p) => Date.parse(p.created_at) > weekAgo).length;
  const epDone = epPrompts.filter(done).length;
  const epPct = epPrompts.length ? Math.round((epDone / epPrompts.length) * 100) : 0;
  const approved = prompts.filter((p) => p.status === "approved").length;
  const generated = prompts.filter(done).length;
  const timed = prompts.filter((p) => p.generation?.started_at && p.generation?.updated_at && p.generation.status === "completed")
    .map((p) => ({ s: (Date.parse(p.generation!.updated_at!) - Date.parse(p.generation!.started_at!)) / 1000, c: p.generation!.credits_used || 0, srv: p.generation!.server || "" })).filter((x) => x.s > 0 && x.s < 6 * 3600);
  const avg = timed.length ? timed.reduce((a, b) => a + b.s, 0) / timed.length : null;
  const costed = timed.filter((t) => t.c > 0);
  const avgCost = costed.length ? costed.reduce((a, b) => a + b.c, 0) / costed.length : null;
  const topSrv = (() => { const m = new Map<string, number>(); timed.forEach((t) => t.srv && m.set(t.srv, (m.get(t.srv) || 0) + 1)); return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]; })();
  const fmtDur = (s: number) => (s >= 60 ? `${Math.floor(s / 60)}m ${Math.round(s % 60)}s` : `${s.toFixed(1)}s`);

  const bars = range === "eps" && series
    ? Array.from({ length: epCount }, (_, i) => { const list = prompts.filter((p) => p.episode === i + 1); return { key: i + 1 as number | string, label: `Ep ${i + 1}`, v: list.length, done: list.filter(done).length, hot: inspect === i + 1 }; })
    : Array.from({ length: 7 }, (_, i) => {
        const d = subDays(new Date(), 6 - i); const key = format(d, "yyyy-MM-dd");
        const v = prompts.reduce((n, p) => n + (p.results || []).filter((r) => (r.at || "").slice(0, 10) === key).length, 0);
        return { key, label: format(d, "EEE"), v, done: v, hot: i === 6 };
      });
  const max = Math.max(1, ...bars.map((b) => b.v));
  const insp = inspect === "all" ? prompts : prompts.filter((p) => p.episode === inspect);
  const breakdown = [
    { k: "Drafted", v: insp.filter((p) => p.status === "draft" || p.status === "ready").length, c: "var(--sos-text-1)" },
    { k: "Generated", v: insp.filter((p) => p.status === "generated").length, c: "var(--deck-acc-text)" },
    { k: "Revised", v: insp.filter((p) => (p.revision || 0) > 0).length, c: "var(--deck-warm)" },
    { k: "Approved", v: insp.filter((p) => p.status === "approved").length, c: "var(--sos-ok-text)" },
  ];

  const share = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of prompts) for (const r of p.results || []) {
      const name = [p.generation?.server || servers.find((s) => s.id === p.settings?.mcp)?.name || r.tool || "Manual", r.model || p.settings?.model].filter((x) => x && x !== "any").join(" · ");
      m.set(name, (m.get(name) || 0) + 1);
    }
    const all = [...m.values()].reduce((a, b) => a + b, 0) || 1;
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => ({ k, v, pct: Math.round((v / all) * 100) }));
  }, [prompts, servers]);
  const queue = prompts.filter((p) => p.generation && (["submitting", "queued", "processing", "finalizing"].includes(p.generation.status || "") || (p.generation.status && Date.parse(p.generation.updated_at || "") > Date.now() - 864e5)))
    .sort((a, b) => (b.generation?.updated_at || "").localeCompare(a.generation?.updated_at || "")).slice(0, 6);
  const active = queue.filter((p) => ["submitting", "queued", "processing", "finalizing"].includes(p.generation?.status || "")).length;

  const deadline = project?.hard_deadline || project?.promised_date;
  const days = deadline ? differenceInCalendarDays(parseISO(deadline), new Date()) : null;
  const remaining = epPrompts.filter((p) => !done(p)).length;
  const epName = ep === "all" ? "this project" : `Episode ${ep}`;
  const exportCsv = () => {
    const esc = (v: any) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = [["code", "title", "episode", "kind", "status", "model", "aspect", "resolution", "mcp", "results", "references", "revision", "created_at", "updated_at"]]
      .concat(prompts.map((p) => [p.code, p.title, p.episode ?? "", p.kind, p.status, p.settings?.model || "", p.settings?.aspect || "", p.settings?.resolution || "", p.generation?.server || "", (p.results || []).length, (p.references || []).length, p.revision || 0, p.created_at, p.updated_at] as any));
    download(`${project?.code || "workspace"}-analytics-${format(new Date(), "yyyyMMdd")}.csv`, rows.map((r) => r.map(esc).join(",")).join("\n"), "text/csv");
  };

  const stat = (label: string, value: React.ReactNode, side: React.ReactNode, icon: React.ReactNode, tone: string) => (
    <div className="deck-card deck-stat p-4" style={{ ["--tone" as any]: tone }}>
      <div className="flex items-center justify-between"><p className="deck-cap">{label}</p><span style={{ color: tone }}>{icon}</span></div>
      <div className="mt-2.5 flex items-end justify-between gap-2"><p className="text-[30px] font-semibold sos-tabular leading-none" style={{ color: tone === "var(--sos-text-1)" ? tone : tone }}>{value}</p><div className="text-right">{side}</div></div>
    </div>
  );
  return (
    <div className="space-y-4">
      <div className="flex justify-end"><button type="button" className="deck-btn" onClick={exportCsv}><Download className="w-4 h-4" /> Export CSV</button></div>
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        {stat("Total prompts", total, newWeek > 0 ? <span className="deck-chip g">+{newWeek} wk</span> : <span className="deck-mono text-[11px]" style={{ color: "var(--sos-text-3)" }}>{generated} generated</span>, <Zap className="w-4 h-4" />, "var(--sos-text-1)")}
        {stat(ep === "all" ? "Completion" : `Ep ${String(ep).padStart(2, "0")} completion`, `${epPct}%`, <span className="deck-mono text-[11.5px]" style={{ color: "var(--sos-text-2)" }}>{epDone} / {epPrompts.length} shots</span>, <ArrowUpRight className="w-4 h-4" />, "var(--deck-acc-text)")}
        {stat("Hub approvals", approved, <span className="deck-chip g">{generated ? Math.round((approved / generated) * 100) : 0}% pass</span>, <Check className="w-4 h-4" />, "var(--sos-ok-text)")}
        {stat("Avg render / cost", avg == null ? "—" : fmtDur(avg), <span className="deck-mono text-[11px]" style={{ color: "var(--sos-text-3)" }}>{topSrv || "No timed renders"}{avgCost != null ? ` · ${Math.round(avgCost)} cr/shot` : ""}</span>, <Gauge className="w-4 h-4" />, "var(--sos-text-1)")}
      </div>
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] gap-4 items-stretch">
        <section className="deck-card p-4 flex flex-col">
          <div className="flex items-start justify-between gap-2 flex-wrap">
            <div><p className="text-[16px] font-semibold" style={{ color: "var(--sos-text-1)" }}>{range === "eps" ? "Episode generation velocity" : "Results saved · last 7 days"}</p>
              <p className="deck-mono text-[11.5px] mt-0.5" style={{ color: "var(--sos-text-3)" }}>{range === "eps" ? "Click an episode bar to inspect its shot breakdown" : "Files saved to prompts per day"}</p></div>
            <div className="flex gap-1">
              {series && <button type="button" className="deck-tab !h-8" aria-selected={range === "eps"} onClick={() => setRange("eps")}>All episodes</button>}
              <button type="button" className="deck-tab !h-8" aria-selected={range === "7d"} onClick={() => setRange("7d")}>Last 7d</button>
            </div>
          </div>
          <div className="mt-5 flex-1 min-h-[200px] rounded-[12px] p-3 flex items-end gap-2" style={{ background: "color-mix(in srgb, var(--sos-text-1) 3%, transparent)" }}>
            {bars.map((b) => (
              <button key={String(b.key)} type="button" disabled={range !== "eps"} onClick={() => setInspect(b.key as number)} className="flex-1 min-w-0 h-full flex flex-col items-center justify-end gap-1.5 disabled:cursor-default" title={range === "eps" ? `${b.done} of ${b.v} generated` : `${b.v} results`}>
                <span className="deck-mono text-[11px] sos-tabular" style={{ color: b.hot ? "var(--deck-acc-text)" : "var(--sos-text-2)" }}>{b.v}</span>
                <div className="w-full max-w-[52px] relative flex items-end" style={{ height: "150px" }}>
                  <div className={`w-full deck-bar ${b.hot ? "hot" : "ok"}`} style={{ height: `${Math.max(2, (b.v / max) * 100)}%` }} />
                </div>
                <span className="deck-cap !text-[10px]" style={b.hot ? { color: "var(--deck-acc-text)" } : undefined}>{b.label}</span>
              </button>
            ))}
          </div>
          <div className="mt-4 rounded-[12px] px-3.5 py-2.5 flex items-center justify-between gap-2 flex-wrap" style={{ boxShadow: "0 0 0 1px color-mix(in srgb, var(--deck-acc) 45%, transparent)" }}>
            <p className="deck-mono text-[12px]" style={{ color: "var(--sos-text-1)" }}>{inspect === "all" ? "All episodes" : `Ep ${inspect}`} · {insp.length} prompts ({breakdown[1].v + breakdown[3].v} generated, {breakdown[0].v} pending, {tasks} tasks)</p>
            <button type="button" className="deck-mono text-[12px] font-bold inline-flex items-center gap-1" style={{ color: "var(--deck-acc-text)" }} onClick={() => onOpenEpisode(inspect)}>Open {inspect === "all" ? "Prompt Studio" : `Ep ${inspect} deck`} <ArrowUpRight className="w-3.5 h-3.5" /></button>
          </div>
          <div className="mt-2.5 grid grid-cols-4 gap-2">
            {breakdown.map((b) => <div key={b.k} className="rounded-[10px] py-2.5 text-center" style={{ boxShadow: "0 0 0 1px var(--deck-ln)" }}><p className="text-[18px] font-semibold sos-tabular" style={{ color: b.c }}>{b.v}</p><p className="deck-cap !text-[9.5px]">{b.k}</p></div>)}
          </div>
        </section>
        <section className="deck-card p-4 flex flex-col gap-4" style={{ boxShadow: "0 0 0 1px color-mix(in srgb, #7c6cff 55%, var(--deck-ln))" }}>
          <div><p className="text-[16px] font-semibold" style={{ color: "var(--sos-text-1)" }}>MCP &amp; model throughput</p><p className="deck-mono text-[11.5px] mt-0.5" style={{ color: "var(--sos-text-3)" }}>Results across connected engines</p></div>
          <div className="space-y-3">
            {share.length === 0 ? <p className="text-[13px]" style={{ color: "var(--sos-text-3)" }}>No results yet.</p> : share.map((s, i) => (
              <div key={s.k}>
                <div className="flex justify-between gap-3 text-[12.5px]"><span className="deck-mono truncate" style={{ color: "var(--sos-text-1)" }}>{s.k}</span><span className="deck-mono sos-tabular shrink-0" style={{ color: ["var(--deck-acc-text)", "var(--sos-ok-text)", "var(--deck-warm)"][i % 3] }}>{s.pct}%</span></div>
                <div className="deck-meter mt-1.5"><i style={{ width: `${s.pct}%`, background: ["var(--deck-acc)", "var(--sos-ok-text)", "var(--deck-warm)"][i % 3] }} /></div>
              </div>
            ))}
          </div>
          <div className="rounded-[12px] p-3.5 mt-auto" style={{ background: "color-mix(in srgb, var(--sos-text-1) 3%, transparent)", boxShadow: "0 0 0 1px var(--deck-ln)" }}>
            <div className="flex justify-between"><p className="deck-cap">Live render queue</p><span className="deck-mono text-[11px] font-bold" style={{ color: "var(--sos-ok-text)" }}>{active} active</span></div>
            {queue.length === 0 ? <p className="mt-2 text-[12px]" style={{ color: "var(--sos-text-3)" }}>Nothing rendering in the last 24 h.</p> : (
              <div className="mt-2 space-y-1">
                {queue.map((p) => {
                  const g = p.generation!; const st = g.status || "";
                  const label = st === "completed" ? `Done${g.started_at && g.updated_at ? " " + fmtDur((Date.parse(g.updated_at) - Date.parse(g.started_at)) / 1000) : ""}` : st === "failed" ? "Failed" : st === "processing" ? `Processing${g.percent_live && g.percent != null ? " " + Math.round(g.percent) + "%" : ""}` : st === "finalizing" ? "Finalizing" : "Queued";
                  const col = st === "completed" ? "var(--sos-ok-text)" : st === "failed" ? "var(--sos-danger-text)" : st === "processing" ? "var(--deck-acc-text)" : "var(--sos-text-3)";
                  return (
                    <button key={p.id} type="button" onClick={() => onOpenPrompt(p.id)} className="w-full flex justify-between gap-3 py-1 deck-mono text-[12px] text-left hover:opacity-80">
                      <span className="truncate" style={{ color: "var(--sos-text-1)" }}>{p.code} · {p.settings?.model || g.server || "—"}</span><span className="shrink-0 uppercase" style={{ color: col }}>{label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          {days != null && (days < 0 || days <= 7) && remaining > 0 && (
            <div className="rounded-[12px] p-3 flex items-center gap-3 flex-wrap" style={{ background: "var(--sos-danger-bg)", boxShadow: "0 0 0 1px color-mix(in srgb, var(--sos-danger-text) 45%, transparent), 0 0 26px -10px var(--sos-danger-text)" }}>
              <span className="deck-chip r !h-7 !text-[11px]"><AlertTriangle className="w-3.5 h-3.5" />{days < 0 ? `Due ${-days}d late` : days === 0 ? "Due today" : `Due in ${days}d`}</span>
              <div className="min-w-0 flex-1"><p className="text-[13px] font-semibold truncate" style={{ color: "var(--sos-text-1)" }}>{project?.title}{ep !== "all" ? ` · Ep ${ep}` : ""}</p><p className="deck-mono text-[11.5px]" style={{ color: "var(--sos-text-2)" }}>{remaining} prompt{remaining === 1 ? "" : "s"} remaining in {epName}</p></div>
              <button type="button" className="deck-btn o !h-8" onClick={() => onOpenEpisode(ep)}>Fix now <ArrowUpRight className="w-3.5 h-3.5" /></button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

/* ================= SETTINGS ================= */
const ASPECTS = DECK_ASPECTS;
const RESOS = DECK_RESOLUTIONS;
export const SettingsView: React.FC<{ toast?: (m: string, k?: any) => void; mcpPanel: React.ReactNode }> = ({ toast, mcpPanel }) => {
  const saved = useDeckPrefs();
  const { servers, rows } = useMcpCatalog();
  const [d, setD] = useState<DeckPrefs>(saved);
  const [sec, setSec] = useState(() => { try { return localStorage.getItem("sos-ws-settings-sec") || "sync"; } catch { return "sync"; } });
  const [ping, setPing] = useState<Record<string, number | "down" | "…">>({});
  const [presetName, setPresetName] = useState("");
  // AI control saves instantly on its own; it must never reset (or be reverted by) the unsaved draft.
  const strip = (x: DeckPrefs) => JSON.stringify({ ...x, aiControl: null });
  const lastSaved = React.useRef(saved);
  useEffect(() => {
    setD((prev) => (strip(prev) === strip(lastSaved.current) ? saved : { ...prev, aiControl: saved.aiControl }));
    lastSaved.current = saved;
  }, [saved]);
  const dirty = strip(d) !== strip(saved);
  useEffect(() => {
    const on = (e: Event) => { const s = String((e as CustomEvent).detail || ""); if (s) { setSec(s); try { localStorage.setItem("sos-ws-settings-sec", s); } catch {} } };
    window.addEventListener("sos:ws-settings-sec", on); return () => window.removeEventListener("sos:ws-settings-sec", on);
  }, []);
  const g = d[d.kind];
  const setG = (patch: Partial<GenDefaults>) => setD({ ...d, [d.kind]: { ...g, ...patch }, preset: "" });
  const server = servers.find((s) => s.id === g.engine);
  const models = server ? modelsFor(server, rows, d.kind) : [];
  const model = models.find((m) => m.id === g.model);
  const resos = model?.resolutions?.length ? model.resolutions : RESOS;
  const engineName = (id: string) => servers.find((s) => s.id === id)?.name || "Any MCP";

  const pingAll = async () => {
    setPing(Object.fromEntries(servers.map((s) => [s.id, "…"])));
    await Promise.all(servers.map(async (s) => {
      const t0 = performance.now(); const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 6000);
      try { await fetch(s.url, { method: "GET", mode: "no-cors", cache: "no-store", signal: ctl.signal }); setPing((p) => ({ ...p, [s.id]: Math.round(performance.now() - t0) })); }
      catch { setPing((p) => ({ ...p, [s.id]: "down" })); } finally { clearTimeout(to); }
    }));
  };
  const Toggle = ({ k, title, body }: { k: "autoSync" | "halos" | "autoLock" | "motion" | "aiCursor" | "aiGlow" | "aiFollow"; title: string; body: string }) => (
    <div className="flex items-center justify-between gap-4 px-3.5 py-3 rounded-[12px]" style={{ boxShadow: "0 0 0 1px var(--deck-ln)" }}>
      <div><p className="text-[13.5px] font-semibold deck-up" style={{ color: "var(--sos-text-1)" }}>{title}</p><p className="text-[12.5px] mt-0.5 max-w-xl" style={{ color: "var(--sos-text-2)" }}>{body}</p></div>
      <button type="button" role="switch" aria-checked={d[k]} aria-label={title} className="deck-toggle" onClick={() => setD({ ...d, [k]: !d[k] })} />
    </div>
  );
  const nav = [
    { id: "sync", label: "MCP sync & AI control", icon: <Radio className="w-3.5 h-3.5" /> },
    { id: "gen", label: "Generation matrix", icon: <SlidersHorizontal className="w-3.5 h-3.5" /> },
    { id: "mcp", label: "MCP connectors", icon: <Zap className="w-3.5 h-3.5" /> },
    { id: "glow", label: "Glow & halos", icon: <Sparkles className="w-3.5 h-3.5" /> },
    { id: "ai", label: "AI presence", icon: <Bot className="w-3.5 h-3.5" /> },
  ];
  const go = (id: string) => { setSec(id); try { localStorage.setItem("sos-ws-settings-sec", id); } catch {} };
  const applyPreset = (p: DeckPreset) => setD({ ...d, kind: p.kind, [p.kind]: { engine: p.engine, model: p.model, aspect: p.aspect, resolution: p.resolution }, preset: p.id });
  const savePreset = () => {
    const name = presetName.trim() || `${d.kind === "image" ? "Image" : "Video"} · ${model?.label || engineName(g.engine)} ${g.aspect}`;
    const p: DeckPreset = { id: Math.random().toString(36).slice(2, 9), name, kind: d.kind, ...g };
    const next = { ...d, presets: [...d.presets, p], preset: p.id }; setD(next); setDeckPrefs({ ...next, aiControl: readDeckPrefs().aiControl }); setPresetName(""); toast?.(`Preset “${name}” saved`, "success");
  };
  const curPreset = d.presets.find((p) => p.id === d.preset);
  const Pill: React.FC<{ on: boolean; onClick: () => void; children: React.ReactNode; tone?: "o" }> = ({ on, onClick, children, tone }) => (
    <button type="button" className={`deck-tab !h-9 ${tone === "o" && on ? "deck-tab-o" : ""}`} aria-selected={on} onClick={onClick}>{children}</button>
  );
  return (
    <div className="grid grid-cols-1 lg:grid-cols-[240px_minmax(0,1fr)] xl:grid-cols-[240px_minmax(0,1fr)_290px] 2xl:grid-cols-[260px_minmax(0,1fr)_310px] gap-4 items-start">
      <div className="space-y-4 lg:sticky lg:top-[88px]">
        <aside className="deck-card p-3">
          <p className="deck-cap px-2 pb-1.5">Settings sections</p>
          <div className="space-y-1">{nav.map((n) => <button key={n.id} type="button" className="deck-row text-[13px]" aria-current={sec === n.id} onClick={() => go(n.id)}><span className="inline-flex items-center gap-2">{n.icon}{n.label}</span></button>)}</div>
        </aside>
        <aside className="deck-card p-3.5">
          <p className="deck-cap">Quick studio presets</p>
          <p className="text-[12px] mt-1" style={{ color: "var(--sos-text-3)" }}>Load a complete generation setup in one tap.</p>
          <div className="mt-2.5 space-y-1.5">
            {d.presets.length === 0 && <p className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>No presets yet — set the generation matrix, then save it here.</p>}
            {d.presets.map((p) => (
              <div key={p.id} className="group relative">
                <button type="button" onClick={() => applyPreset(p)} className="deck-row !block !py-2.5" aria-current={d.preset === p.id}>
                  <p className="text-[13px] font-semibold" style={{ color: d.preset === p.id ? "var(--deck-acc-text)" : "var(--sos-text-1)" }}>{p.name}</p>
                  <p className="deck-mono text-[11px]" style={{ color: "var(--sos-text-3)" }}>{p.kind === "image" ? "Image" : "Video"} · {engineName(p.engine)}{p.model ? ` · ${p.model}` : ""} · {p.aspect} · {p.resolution}</p>
                </button>
                <button type="button" aria-label={`Delete ${p.name}`} onClick={() => { const next = { ...d, presets: d.presets.filter((x) => x.id !== p.id), preset: d.preset === p.id ? "" : d.preset }; setD(next); setDeckPrefs({ ...next, aiControl: readDeckPrefs().aiControl }); }}
                  className="absolute top-2 right-2 w-6 h-6 rounded grid place-items-center opacity-0 group-hover:opacity-100 focus:opacity-100" style={{ color: "var(--sos-danger-text)" }}><Trash2 className="w-3.5 h-3.5" /></button>
              </div>
            ))}
          </div>
          <div className="mt-2.5 flex gap-1.5">
            <input className="deck-input !pl-3 !h-9" value={presetName} onChange={(e) => setPresetName(e.target.value)} placeholder="Preset name" />
            <button type="button" className="deck-btn !h-9 shrink-0" onClick={savePreset}><Plus className="w-4 h-4" /> Save</button>
          </div>
        </aside>
      </div>

      <AnimatePresence mode="wait" initial={false}>
      <motion.section key={sec} className="min-w-0 space-y-4" initial={d.motion ? { opacity: 0, y: 10, filter: "blur(4px)" } : false} animate={{ opacity: 1, y: 0, filter: "blur(0px)" }} exit={d.motion ? { opacity: 0, y: -6, filter: "blur(3px)" } : undefined} transition={{ duration: 0.24, ease: EASE }}>
        <div id="deck-set-sync" hidden={sec !== "sync"} data-ai-target="settings" className="deck-card p-4 md:p-5 scroll-mt-4 space-y-2.5">
          <div className="flex items-start justify-between gap-3">
            <div><p className="text-[16px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Workflow automation</p><p className="deck-mono text-[11.5px] mt-0.5" style={{ color: "var(--sos-text-3)" }}>Switches apply across the whole workspace</p></div>
            <span className="deck-chip g">{saved.autoSync ? "Live" : "Manual"}</span>
          </div>
          <Toggle k="autoSync" title="Live sync (real time)" body="Prompts, revisions and settings that Nova, Claude or Gemini write through the Studio OS connector appear instantly, checked every second. Off: updates arrive when you press Refresh." />
          <Toggle k="autoLock" title="Auto-lock composition references" body="Files you patch into a prompt from Files are also locked as references, so @image slots stay pickable across revision rounds." />
          <div className="pt-3">
            <p className="text-[15px] font-semibold" style={{ color: "var(--sos-text-1)" }}>What AI can control</p>
            <p className="text-[12.5px] mt-0.5 mb-2.5" style={{ color: "var(--sos-text-2)" }}>Choose, per AI, what Nova, Claude and Gemini may do through the Studio OS connector: revise prompts, start renders, change settings, move around the app, press buttons and every Studio OS section. Open a group to see each switch.</p>
            <AiControlPanel compact />
          </div>
        </div>

        <div id="deck-set-gen" hidden={sec !== "gen"} data-ai-target="settings settings:image settings:video" className="deck-card p-4 md:p-5 scroll-mt-4 space-y-4">
          <div><p className="text-[16px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Default generation matrix</p><p className="deck-mono text-[11.5px] mt-0.5" style={{ color: "var(--sos-text-3)" }}>Image and video keep separate defaults. New prompts start with the set for their kind — change them per prompt any time.</p></div>
          <div><p className="deck-cap mb-2">Editing defaults for</p><div className="flex gap-1.5">
            <Pill on={d.kind === "image"} onClick={() => setD({ ...d, kind: "image" })}><ImageIcon className="w-3.5 h-3.5" /> Image</Pill>
            <Pill on={d.kind === "video"} onClick={() => setD({ ...d, kind: "video" })}><Film className="w-3.5 h-3.5" /> Video</Pill>
          </div><p className="text-[11.5px] mt-1.5" style={{ color: "var(--sos-text-3)" }}>The kind selected here is also what a new prompt starts as.</p></div>
          <AnimatePresence mode="wait" initial={false}>
          <motion.div key={d.kind} initial={d.motion ? { opacity: 0, x: d.kind === "image" ? -14 : 14, filter: "blur(3px)" } : false} animate={{ opacity: 1, x: 0, filter: "blur(0px)" }} exit={d.motion ? { opacity: 0, x: d.kind === "image" ? 14 : -14, filter: "blur(3px)" } : undefined} transition={{ duration: 0.22, ease: EASE }} className="space-y-4">
          <div><p className="deck-cap mb-2">Primary engine</p><div className="flex flex-wrap gap-1.5">
            <Pill on={!g.engine} onClick={() => setG({ engine: "", model: "" })}>Any MCP</Pill>
            {servers.map((s) => <Pill key={s.id} on={g.engine === s.id} onClick={() => setG({ engine: s.id, model: "" })}>{s.name}</Pill>)}
          </div></div>
          <div className="grid sm:grid-cols-2 gap-4 pt-3 border-t" style={{ borderColor: "var(--sos-border)" }}>
            <div><p className="deck-cap mb-2">Model</p>
              <select className="deck-input !pl-3 appearance-auto" value={g.model} onChange={(e) => setG({ model: e.target.value })} disabled={!server}>
                <option value="">{server ? "Prompt decides" : "Pick an engine first"}</option>
                {models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
            </div>
            <div><p className="deck-cap mb-2">Aspect ratio</p><div className="flex flex-wrap gap-1.5">{ASPECTS.map((a) => <Pill key={a} tone="o" on={g.aspect === a} onClick={() => setG({ aspect: a })}>{a}</Pill>)}</div></div>
            <div><p className="deck-cap mb-2">Resolution</p><div className="flex flex-wrap gap-1.5">{resos.map((r) => <Pill key={r} on={g.resolution === r} onClick={() => setG({ resolution: r })}>{r}</Pill>)}</div></div>
          </div>
          </motion.div>
          </AnimatePresence>
        </div>

        <div id="deck-set-mcp" hidden={sec !== "mcp"} data-ai-target="mcp" className="deck-card p-4 md:p-5 scroll-mt-4 space-y-3">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div><p className="text-[16px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Connected MCP endpoints ({servers.length})</p><p className="deck-mono text-[11.5px] mt-0.5" style={{ color: "var(--sos-text-3)" }}>Add, edit, pause and sync your generation MCPs.</p></div>
            <button type="button" className="deck-btn" onClick={pingAll} disabled={!servers.length}><Radio className="w-4 h-4" /> Ping all</button>
          </div>
          {servers.length > 0 && (
            <div className="grid sm:grid-cols-2 gap-2">
              {servers.map((s) => {
                const p = ping[s.id];
                return (
                  <div key={s.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-[12px]" style={{ boxShadow: `0 0 0 1px ${p === "down" ? "color-mix(in srgb, var(--sos-danger-text) 50%, transparent)" : "color-mix(in srgb, var(--sos-ok-text) 40%, var(--deck-ln))"}` }}>
                    <div className="min-w-0"><p className="text-[13px] font-semibold truncate deck-mono" style={{ color: "var(--sos-text-1)" }}>{s.name}</p>
                      <p className="deck-mono text-[11px] truncate" style={{ color: "var(--sos-text-3)" }}>{s.url.replace(/^https?:\/\//, "").split("/")[0]}{typeof p === "number" ? ` · ${p}ms` : p === "…" ? " · pinging" : ""}</p></div>
                    <span className={`deck-chip ${p === "down" ? "r" : "g"}`}>{p === "down" ? "No answer" : typeof p === "number" ? "Reachable" : "Ready"}</span>
                  </div>
                );
              })}
            </div>
          )}
          <div className="pt-1">{mcpPanel}</div>
        </div>

        <div id="deck-set-glow" hidden={sec !== "glow"} className="deck-card p-4 md:p-5 scroll-mt-4 space-y-2.5">
          <p className="text-[16px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Glow &amp; halos</p>
          <Toggle k="halos" title="Status glow & halos" body="Glow on buttons, tabs, chips and status badges across the workspace. Off for a flat, quiet look." />
          <Toggle k="motion" title="Fluid section transitions" body="Animate between Prompt Studio, Files, Analytics and Settings." />
        </div>

        <div id="deck-set-ai" hidden={sec !== "ai"} data-ai-target="settings" className="deck-card p-4 md:p-5 scroll-mt-4 space-y-2.5">
          <p className="text-[16px] font-semibold" style={{ color: "var(--sos-text-1)" }}>AI presence</p>
          <p className="text-[12.5px] -mt-1" style={{ color: "var(--sos-text-2)" }}>See Nova, Claude and Gemini work in Studio OS as it happens. Follows your Glow and Motion settings, and your device's reduce-motion setting.</p>
          <Toggle k="aiCursor" title="AI cursors" body="A labelled cursor in each AI's colour glides to the prompt, project or setting it is touching. An edge arrow points to work happening off screen." />
          <Toggle k="aiGlow" title="Working glow" body="The item an AI is changing shimmers while it works, flashes with a check when done and shakes red if it failed." />
          <Toggle k="aiFollow" title="Follow mode" body="Scroll to whatever an AI is working on. Off: only the edge arrow shows it." />
        </div>
      </motion.section>
      </AnimatePresence>

      <aside className="deck-card p-4 space-y-3 lg:col-span-2 xl:col-span-1 xl:sticky xl:top-[88px]" style={{ boxShadow: "0 0 0 1px color-mix(in srgb, var(--deck-acc) 40%, var(--deck-ln))" }}>
        <div className="flex items-center justify-between"><p className="text-[15px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Active config</p><span className={`deck-chip ${dirty ? "o" : "y"}`}>{dirty ? "Unsaved" : "Saved"}</span></div>
        <div className="rounded-[12px] p-3 deck-mono text-[12px] space-y-1.5" style={{ boxShadow: "0 0 0 1px var(--deck-ln)" }}>
          {curPreset && <p className="font-bold" style={{ color: "var(--deck-acc-text)" }}>{curPreset.name}</p>}
          {(["image", "video"] as DeckKind[]).map((k) => <p key={k} style={{ color: d.kind === k ? "var(--deck-acc-text)" : "var(--sos-text-2)", fontWeight: d.kind === k ? 700 : 400 }}>{k === "image" ? "Image" : "Video"}{d.kind === k ? " ▸" : ""} {engineName(d[k].engine)}{d[k].model ? ` · ${d[k].model}` : ""} · {d[k].aspect} · {d[k].resolution}</p>)}
          <p style={{ color: "var(--sos-text-2)" }}>Ref lock: {d.autoLock ? "on" : "off"} · Auto-sync: {d.autoSync ? "on" : "off"}</p>
          <p style={{ color: "var(--sos-text-2)" }}>Halos: {d.halos ? "on" : "off"} · Motion: {d.motion ? "on" : "off"}</p>
        </div>
        <button type="button" className="deck-btn y w-full !h-11" disabled={!dirty} onClick={() => {
          const kinds = changedKinds(saved, normalizeDeckPrefs(d));
          setDeckPrefs({ ...d, aiControl: readDeckPrefs().aiControl });
          if (!kinds.length) { toast?.("Settings applied", "success"); return; }
          toast?.("Settings applied — updating prompts that aren't generated yet…", "success");
          applyDefaultsToPending(supabase, normalizeDeckPrefs(d), kinds).then((n) => toast?.(n ? `${n} prompt${n === 1 ? "" : "s"} not generated yet now use the new ${kinds.join(" and ")} defaults` : "No prompts waiting to be generated needed a change", "success"), () => toast?.("Couldn't update the waiting prompts", "error"));
        }}><Check className="w-4 h-4" /> Apply settings</button>
        <button type="button" className="deck-btn w-full" onClick={() => download(`studio-os-workspace-settings.json`, JSON.stringify({ ...saved, version: 1 }, null, 2), "application/json")}><Download className="w-4 h-4" /> Export settings JSON</button>
        <label className="deck-btn w-full cursor-pointer">Import settings JSON
          <input type="file" accept="application/json" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; try { const j = JSON.parse(await f.text()); setD(normalizeDeckPrefs(j)); toast?.("Loaded — press Apply to keep it", "info"); } catch { toast?.("That file isn't a settings export", "warn"); } e.target.value = ""; }} />
        </label>
        <button type="button" className="deck-btn w-full" onClick={() => setD({ ...DECK_DEFAULTS, presets: d.presets })}>Reset to defaults</button>
        <p className="text-[11px]" style={{ color: "var(--sos-text-3)" }}>Saved for the whole studio and used in every theme. Nova and Claude can change these through the Studio OS connector.</p>
      </aside>
    </div>
  );
};

/* ---------- animated switch between sections ---------- */
export const DeckPane: React.FC<{ id: string; children: React.ReactNode }> = ({ id, children }) => {
  const { motion: on } = useDeckPrefs();
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div key={id} initial={on ? { opacity: 0, y: 6 } : false} animate={{ opacity: 1, y: 0, transition: { duration: 0.22, ease: [0.2, 0.8, 0.2, 1] } }} exit={on ? { opacity: 0, transition: { duration: 0.12, ease: "easeIn" } } : undefined}>
        {children}
      </motion.div>
    </AnimatePresence>
  );
};

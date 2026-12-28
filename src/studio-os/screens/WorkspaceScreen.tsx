import { createPortal } from "react-dom";
import { formatResultSpec, normalizedModelLabel, resolveResultSpec, type ResultSpec } from "../prompts/resultSpec";
import { PremiereProject, usePremiereLinkedWorkspace } from "../premiereBridge";
/**
 * Workspace — where the actual production work happens.
 * Left: clients → projects (with prompt + open-task counts).
 * Right: the selected project — its prompts (pushed by Claude through the Studio OS connector,
 * or written here) and its pending tasks. Generate sends the prompt straight to its MCP on the
 * account signed in under MCP Connectors; status and previews are read back from the MCP.
 */
import React, { startTransition, useCallback, useEffect, useMemo, useState, useRef } from "react";
import { confirmStudioDestruction } from "../components/StudioActionOverflow";
import { askConfirm } from "../../components/ConfirmDialog";
import { StopRun, askGen } from "../components/StopRun";
import { AnimatePresence, motion, useDragControls, useReducedMotion, animate, useMotionValue, useTransform } from "motion/react";
import { differenceInCalendarDays, format, parseISO } from "date-fns";
import { MoreHorizontal, AlignLeft, ImagePlus, SlidersHorizontal,
  Archive, ArrowUpRight, Bot, Check, ChevronDown, Copy, ExternalLink, Film, FolderKanban, Image as ImageIcon,
  ChevronLeft, ChevronRight, LayoutList, Link2, Pencil, Plus, RefreshCw, Search, Sparkles, SquareStack, FolderOpen, Wand2, X,
  AlertTriangle, Coins, Loader2, Play, RotateCcw, Upload, BookImage,
  Infinity as InfinityIcon, Lock as LockIcon, Moon, ScrollText, Plug, Send, Layers, Trash2,
} from "lucide-react";
import { useStudioOS } from "../StudioOSContext";
import { ActivePill, EASE, useCoarsePointer } from "../motion";
import { RunGlance, RunSettings } from "../components/RunSettings";
import { useMedia } from "../useMedia";
import { useRunQuote } from "../components/useRunQuote";
import { Btn, CopyTextButton, MentionEditor, MentionText, Pills, PromptComposer, ReferenceTray, modelsFor, toolFor, useMcpCatalog, type ComposerValue } from "../components/PromptComposer";
import { creditsFor, higgsfieldPayload, modelById, nextKey, remapMentions, type PromptRef, type RefType } from "../prompts/models";
import { studioApi } from "../api";
import { Sheet, SheetRow, useTouch } from "../touch/touch";
import { usePhoneWorkspacePrefs } from "../components/WorkspaceSettings";
import { aimSettings } from "../components/SettingsIndex";
import { aimConnectors } from "../connectors/Connectors";
import { fmtCredits, refreshBalance, useMcpBalances } from "../components/mcpBalance";
import { ThemedSelect } from "../components/ThemedSelect";
import { splitPromptTitle, MediaPicker, mediaName, MediaTab, EditableTitle, ResultsGallery, aspectCss, aspectNum, StudioPreviewLink, VideoPoster, type LibItem, type MediaResult } from "../components/MediaLibrary";
import { supabase } from "../../lib/supabase";
import { studioVideoPreview } from "../components/studioVideoPreview";
import { readStoredUidSync, useAuthUid, readSelection, saveSelection, readDraft, writeDraft, clearDraft, hasDraft, purgeOldDrafts, type ProjectSel } from "../prompts/workspaceRestore";
import { EpisodeFolders } from "../editSuite/EpisodeFolders";
import { AutoSave, PushToDrive } from "../editSuite/DriveSave";
import { CATS, catsOf, type Cat } from "../editSuite/groups";
import { ApproveToHub, EpisodeBar, HubChip, useHubAssets, type EpisodeSel, type HubAsset } from "../components/WorkspaceHub";
import { RefNeeds, type RefNeed } from "../components/RefNeeds";
import { BeatChip, ScriptPanel, ensurePageText, useScript } from "../components/ScriptPanel";
import { CallAiPanel } from "../components/CallAiPanel";
import { needsMe, useAiFix } from "../components/useAiFix";
import { coverage as scriptCoverage } from "../scripts/parseScript";
import { GenMeter, GenTypical, useGenView } from "../components/GenProgress";
import { sharedTypical } from "../prompts/genEstimate";
import { checkGen, isGenLive, watchGen, type GenAnswer } from "../prompts/genWatch";
import { STAGES, STAGE_LABEL, acceptGen, type GenStage as GenStageId } from "../prompts/genProgress";
import { binItems, binResult, undoBinnedResult, restoreBinnedResult, type BinIdentity, type BinChange, type BinPrompt, type Binned } from "../prompts/resultBin";
import { CLAUDE_REV, RevisionBadge, VersionBar, actorName, aiOf, revisionLabel, type RevisionRequest } from "../components/PromptRevisions";
import type { StudioProject, StudioTask } from "../types";
import { useWorkspaceDrawer } from "../components/useWorkspaceDrawer";
import { revealWorkspaceChip } from "../components/workspaceNavigation";
import "./WorkspaceScreen.css";
import { nextGeneratedIndex } from "../prompts/promptMarkers";
import "./WorkspaceStage.css";
import "./WorkspaceShot.css";
import "./WorkspaceSolid.css";
import { WorkspaceFilters } from "../components/WorkspaceFilters";
import { AnalyticsView, DeckPane, DeckTabs, FilesView, SECTION_NOTE, composerDefaults, composerKindDefaults, useDeckPrefs, type DeckPrompt, type DeckSection } from "../components/WorkspaceDeck";
import { CutReel, CutSheet, CutShots, PencilCircle, ShotFrame, groupShots, visibleOrder, type CutShot, type CutSort } from "../components/CuttingRoom";
import { isMatte, useTheme } from "../aura";
import { WorkspaceCount, useWorkspaceCountBudget } from "../components/WorkspaceCount";
import { copyMark, noteLive, serverCopy, serverMark, setServerCopy, syncPrompts } from "../prompts/promptSync";
import { peekWorkspacePromptCache, readWorkspacePromptCache, writeWorkspacePromptCache, readWorkspaceInParallel, workspaceCountRollups, readWorkspaceCountRollups, writeWorkspaceCountRollups, type WorkspaceCountRollup, type WorkspaceCountSlice } from "../prompts/workspaceCountCache";
import { isVideoUrl } from "../components/MediaLibrary";

/* ---------- data ---------- */
type GenStatus = "submitting" | "queued" | "processing" | "finalizing" | "completed" | "failed" | "cancelled";
interface Generation { cancel?: { at: string; from: string; stopped: boolean; note: string } | null; adjusted?: string | null; server_id: string; server: string; status: GenStatus; job_ids?: string[]; previews?: string[]; error?: string | null; started_at?: string; updated_at?: string; params?: Record<string, any>; credits_used?: number; project_url?: string | null; share_url?: string | null; progress?: string | null; percent?: number | null; percent_live?: boolean }
type Kind = "image" | "video";
type Tool = "higgsfield" | "pixverse" | "any";
type PStatus = "draft" | "ready" | "generating" | "generated" | "approved";
interface PromptResult { url: string; thumb?: string; tool?: string; model?: string; note?: string; at?: string; kind?: string; label?: string; ref?: boolean }

interface PromptRow {
  id: string; code: string; project_id: string; title: string; kind: Kind; tool: Tool; prompt: string; negative: string | null;
  settings: Record<string, any>; tags: string[]; status: PStatus; results: PromptResult[]; position: number; references: PromptRef[];
  generation?: Generation | null;
  results_bin?: Binned[];
  source: string; created_at: string; updated_at: string;
  archived_at?: string | null; revision?: number; revised_at?: string | null; revised_by?: string | null; revision_note?: string | null; revision_request?: RevisionRequest | null;
  episode?: number | null;
  script_beat?: string | null; script_version?: number | null;
  ref_needs?: RefNeed[] | null;
}

const TOOLS: Record<Exclude<Tool, "any">, { label: string; href: string }> = {
  higgsfield: { label: "Higgsfield", href: "https://higgsfield.ai" },
  pixverse: { label: "PixVerse", href: "https://app.pixverse.ai" },
};
const STATUS: Record<PStatus, { label: string; bg: string; fg: string }> = {
  draft: { label: "Draft", bg: "var(--sos-surface-2)", fg: "var(--sos-text-2)" },
  ready: { label: "Ready", bg: "var(--sos-violet-soft)", fg: "var(--sos-primary)" },
  generating: { label: "Generating", bg: "var(--sos-warn-bg)", fg: "var(--sos-warn-text)" },
  generated: { label: "Generated", bg: "color-mix(in srgb, var(--sos-accent-2) 15%, var(--sos-surface-solid, var(--sos-surface)))", fg: "var(--sos-text-hc)" },
  approved: { label: "Approved", bg: "var(--sos-ok-bg)", fg: "var(--sos-ok-text)" },
};
/** What the status chip shows: the live generation first, then what the prompt has (a result means Generated). */
type ShownStatus = PStatus | "queued" | "processing" | "finalizing" | "failed";
const RUNNING_CHIP = { bg: "color-mix(in srgb, var(--sos-accent-2) 14%, var(--sos-surface-solid, var(--sos-surface)))", fg: "var(--sos-text-hc)" };
const STATUS_SHOWN: Record<"queued" | "processing" | "finalizing" | "failed", { label: string; bg: string; fg: string }> = {
  queued: { label: "Queued", ...RUNNING_CHIP },
  processing: { label: "Processing", ...RUNNING_CHIP },
  finalizing: { label: "Finalizing", ...RUNNING_CHIP },
  failed: { label: "Failed", bg: "var(--sos-danger-bg)", fg: "var(--sos-danger-text)" },
};
function shownStatus(p: { status: PStatus; results?: unknown[] | null; generation?: Generation | null }, gen?: Generation | null): ShownStatus {
  if (p.status === "approved") return "approved";
  const g = gen === undefined ? p.generation : gen;
  if (g?.status === "submitting") return "generating";
  if (g?.status === "queued") return "queued";
  if (g?.status === "processing") return "processing";
  if (g?.status === "finalizing") return "finalizing";
  if (g?.status === "failed") return "failed";
  if (p.status === "generating") return "generating";
  if ((p.results || []).length > 0 || p.status === "generated") return "generated";
  return p.status === "draft" ? "draft" : "ready";
}
const statusView = (v: ShownStatus) => (v === "queued" || v === "processing" || v === "finalizing" || v === "failed" ? STATUS_SHOWN[v] : STATUS[v] || STATUS.ready);
const STATUS_ORDER: PStatus[] = ["draft", "ready", "generating", "generated", "approved"];
const PRIORITY: Record<string, { label: string; color: string }> = {
  urgent: { label: "Urgent", color: "#E5484D" }, high: { label: "High", color: "#F59E0B" },
  normal: { label: "Normal", color: "#8B93A1" }, low: { label: "Low", color: "#C3C8D0" },
};
const LIVE: StudioProject["status"][] = ["active", "on_hold", "quoted", "lead"];
const JELLY = { type: "spring" as const, stiffness: 520, damping: 14, mass: 0.6 };
const toComposer = (p: PromptRow): ComposerValue => ({ title: p.title, kind: p.kind, tool: p.tool, prompt: p.prompt, negative: p.negative || "", model: p.settings?.model || "any", aspect: p.settings?.aspect || "16:9", duration: p.settings?.duration || "5s", resolution: p.settings?.resolution || "720p", references: p.references || [], mcp: p.settings?.mcp || "", free: !!p.settings?.free });
/** Comparable snapshot of the fields the editor changes (title, text, references, generation settings). */
type Words = { prompt: string; negative: string };
const snapOf = (v: ComposerValue) => JSON.stringify([v.title, v.kind, v.tool, v.prompt, v.negative, v.model, v.aspect, v.duration, v.resolution, v.mcp || "", !!v.free, (v.references || []).map((r: any) => [r.key, r.type, r.url, r.media_id, r.label])]);
const fromComposer = (v: ComposerValue) => ({ title: v.title.trim().slice(0, 300), kind: v.kind, tool: v.tool, prompt: v.prompt.trim(), negative: v.negative.trim() || null, references: v.references, settings: { model: v.model, aspect: v.aspect, resolution: v.resolution, ...(v.mcp ? { mcp: v.mcp } : {}), ...(v.free ? { free: true } : {}), ...(v.kind === "video" ? { duration: v.duration } : {}) } });

const fullText = (p: PromptRow) => (p.negative ? `${p.prompt}\n\nNegative: ${p.negative}` : p.prompt);
// Built-in list first; synced MCP models (e.g. PixVerse "seedream-5.5") fall back to a tidied id instead of "Any model".
const modelName = (id: string) => {
  const normalized = normalizedModelLabel(id);
  if (normalized) return normalized;
  const m = modelById(id);
  return m.id === id || (m as any).hf === id ? m.label : id.replace(/[_-]+/g, " ").replace(/\b([a-z])/g, (c) => c.toUpperCase()).replace(/ (\d)/g, " $1");
};
const settingsLine = (settings: Record<string, any> = {}) => formatResultSpec(resolveResultSpec(settings));
type ShotTab = "result" | "words" | "refs" | "run";
/** The tab you were on stays open from shot to shot. */
let lastShotTab: ShotTab = "result";
/** Phone: tags and "Add references" sit under the settings bar. */
const PhoneExtras: React.FC<{ tags: string[]; onAddFromMedia?: () => void }> = ({ tags, onAddFromMedia }) => {
  const [open, setOpen] = useState(false);
  const listId = React.useId();
  return (
    <div className="sos-ws-extras">
      {tags.length > 0 && <button type="button" aria-expanded={open} aria-controls={listId} onClick={() => setOpen((v) => !v)}>{tags.length} tag{tags.length === 1 ? "" : "s"}<ChevronDown size={13} style={{ transform: open ? "rotate(180deg)" : undefined }} /></button>}
      {onAddFromMedia && <button type="button" className="is-add" onClick={onAddFromMedia}><Plus size={14} />Add references</button>}
      {tags.length > 0 && <div id={listId} hidden={!open}>{tags.map((tag) => <span key={tag}>#{tag}</span>)}</div>}
    </div>
  );
};
const claudeGenerate = (p: PromptRow) => {
  const m = modelById(p.settings?.model);
  const via = p.tool === "pixverse" ? "PixVerse" : "Higgsfield";
  const refs = (p.references || []).length ? ` It has ${p.references.length} reference${p.references.length === 1 ? "" : "s"} (${p.references.map((r) => "@" + r.key).join(", ")}).` : "";
  const unlim = via === "Higgsfield" && p.settings?.free ? " Use my Higgsfield Unlimited: keep use_unlim: true in the params so it costs no credits — if Unlimited isn't available for this model, stop and tell me instead of spending credits." : "";
  const relax = via === "PixVerse" && p.settings?.free ? " Use Relax mode (off_peak: true) so it runs in the off-peak queue." : "";
  return via === "Higgsfield"
    ? `Generate Studio OS prompt ${p.code} with the Higgsfield MCP (${m.label}).${refs}${unlim} Call list_prompts with prompt_code ${p.code}, follow its "higgsfield" instructions exactly — import any reference links with media_import_url, save their media_id back with update_prompt, then call ${p.kind === "image" ? "generate_image" : "generate_video"} with the given params — and save the result with save_prompt_result.`
    : `Generate Studio OS prompt ${p.code} with the PixVerse MCP.${refs} Call list_prompts with prompt_code ${p.code}, pass the prompt and its references in order (@image1 first) using PixVerse's own tool schema, then save the result with save_prompt_result.${relax}`;
};
const dueLabel = (d?: string) => {
  if (!d) return null;
  try {
    const n = differenceInCalendarDays(parseISO(d.slice(0, 10)), new Date());
    return { text: n === 0 ? "Today" : n === 1 ? "Tomorrow" : n < 0 ? `${-n}d late` : format(parseISO(d.slice(0, 10)), "d MMM"), late: n < 0, soon: n >= 0 && n <= 2 };
  } catch { return null; }
};

/* ---------- building blocks (shared with the composer) ---------- */
function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = useCallback(async (key: string, text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(key); setTimeout(() => setCopied((c) => (c === key ? null : c)), 1500); } catch { /* blocked */ }
  }, []);
  return { copied, copy };
}

const Chip: React.FC<{ bg: string; fg: string; children: React.ReactNode }> = ({ bg, fg, children }) => (
  <span className="inline-flex items-center gap-1 h-6 px-2.5 rounded-full text-[11.5px] font-semibold whitespace-nowrap" style={{ background: bg, color: fg }}>{children}</span>
);

const inputCls = "w-full rounded-xl px-3.5 py-2.5 text-[13.5px] outline-none border";
const inputStyle: React.CSSProperties = { background: "var(--sos-surface)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" };

/* ---------- screen ---------- */
export const WorkspaceScreen: React.FC<{ workspaceOnly?: boolean }> = ({ workspaceOnly = false }) => {
  const uid = useAuthUid();
  return <WorkspaceForAccount key={uid || "no-account"} uid={uid} workspaceOnly={workspaceOnly} />;
};

const WorkspaceForAccount: React.FC<{ workspaceOnly: boolean; uid: string | null }> = ({ workspaceOnly, uid }) => {
  const { projects, clients, tasks, openProject: openStudioProject, toggleTaskDone, pushToast, isOwner, initialStudioDataPending } = useStudioOS();
  const countsStartedAt = React.useRef(performance.now());
  const { copied, copy } = useCopy();
  const [timingMode] = useState(() => {
    const mode = new URLSearchParams(window.location.search).get("countTiming");
    return mode === "cold" || mode === "warm" ? mode : null;
  });
  const [countCache] = useState<Record<string, WorkspaceCountRollup> | null>(() => timingMode === "cold" ? null : readWorkspaceCountRollups(uid));
  const [cached] = useState(() => timingMode === "cold" ? null : countCache
    ? peekWorkspacePromptCache<PromptRow>(uid)
    : readWorkspacePromptCache<PromptRow>(uid));
  const [diskRowsReady, setDiskRowsReady] = useState(false);
  const serverRowsReady = React.useRef(false);
  const diskRowsHydrated = React.useRef(false);
  const [prompts, setPrompts] = useState<PromptRow[]>(() => cached ?? []);
  const [loading, setLoading] = useState(() => cached == null);
  const [partialProjectId, setPartialProjectId] = useState<string | null>(null);
  const countBudget = useWorkspaceCountBudget(countsStartedAt.current);
  const requestEpoch = React.useRef(0);
  const requestsActive = React.useRef(true);
  useEffect(() => {
    requestsActive.current = true;
    try { localStorage.removeItem("sos-ws-prompts-v1"); } catch { /* old unscoped cache must never be read */ }
    return () => { requestsActive.current = false; requestEpoch.current++; };
  }, []);
  const [clientId, setClientId] = useState<string>("all");
  const [q, setQ] = useState("");
  // URL is the source of truth for what's open (?project=&prompt=&result=); then this account's saved choice; then defaults.
  const [urlSel] = useState(() => { try { const q = new URLSearchParams(window.location.search); return { project: q.get("project"), prompt: q.get("prompt"), result: q.get("result") != null ? Number(q.get("result")) : null }; } catch { return { project: null, prompt: null, result: null }; } });
  const [projectId, setProjectId] = useState<string | null>(() => {
    if (urlSel.project) return urlSel.project;
    try { const u = readStoredUidSync(); const st = u ? readSelection(u) : null; return st?.projectId || localStorage.getItem("sos-workspace-project"); } catch { return null; }
  });
  const [tab, setTab] = useState<"prompts" | "media" | "tasks" | "archived" | "bin">("prompts");
  const [section, setSectionRaw] = useState<DeckSection>(() => { try { const s = localStorage.getItem("sos-ws-section") as DeckSection; return ["studio", "files", "analytics"].includes(s) ? s : "studio"; } catch { return "studio"; } });
  const [aiFocus, setAiFocus] = useState<{ id: string; project: string } | null>(null); // AI-feed jump in progress
  const setSection = (s: DeckSection) => { setSectionRaw(s); try { localStorage.setItem("sos-ws-section", s); } catch {} };
  const deckPrefs = useDeckPrefs();
  const { theme: visualTheme } = useTheme();
  const deck = visualTheme === "signal";
  const cut = isMatte(visualTheme); // this theme brings its own Workspace layout (components/CuttingRoom)
  const [cutSort, setCutSortRaw] = useState<CutSort>(() => { try { return localStorage.getItem("sos-cut-sort") === "order" ? "order" : "needs"; } catch { return "needs"; } });
  const setCutSort = (s: CutSort) => { setCutSortRaw(s); try { localStorage.setItem("sos-cut-sort", s); } catch { /* private mode */ } };
  const [cat, setCat] = useState<Cat | "all">("all");
  const [tagF, setTagF] = useState<string>("");
  const [kind, setKind] = useState<"all" | Kind>("all");
  const [view, setView] = useState<"pages" | "list">(() => { try { return (localStorage.getItem("sos-workspace-view") as "pages" | "list") || "pages"; } catch { return "pages"; } });
  const [page, setPage] = useState(0);
  const [dir, setDir] = useState(1);
  useEffect(() => { try { localStorage.setItem("sos-workspace-view", view); } catch { /* */ } }, [view]);
  const [adding, setAdding] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(null);
  // Refresh / re-sign-in recovery: the prompt to reopen (by id) for this account, applied once data has loaded.
  const restoreRef = React.useRef<(ProjectSel & { pid: string; filtersDone?: boolean; checking?: boolean; fromUrl?: boolean }) | null>((() => {
    if (urlSel.prompt && projectId) return { pid: projectId, promptId: urlSel.prompt, fromUrl: true } as any;
    try { const u = readStoredUidSync(); const sel = u && projectId ? readSelection(u).byProject[projectId] : null; return sel?.promptId ? { ...sel, pid: projectId! } : null; } catch { return null; }
  })());
  const [restoreTick, setRestoreTick] = useState(0);
  const restoredTo = React.useRef<string | null>(null);
  const lastPid = React.useRef<string | null>(null);
  useEffect(() => { purgeOldDrafts(); }, []);

  // fresh: true once rows came from the server this visit (cached rows can be stale — never judge "deleted" from them)
  const [fresh, setFresh] = useState(false);
  const [syncedAt, setSyncedAt] = useState<number | null>(null);
  const load = useCallback(async (quiet = false, selectedId?: string | null) => {
    if (!supabase || !uid) { setLoading(false); return false; }
    if (!quiet && cached == null) setLoading(true);
    const epoch = ++requestEpoch.current;
    const active = () => requestsActive.current && epoch === requestEpoch.current;
    const db = supabase;
    const rows = async (pid?: string) => {
      let query = db.from("studio_prompts").select("*").is("archived_at", null);
      if (pid) query = query.eq("project_id", pid);
      const { data, error } = await query.order("position").order("created_at");
      return !error && data ? data as PromptRow[] : null;
    };
    const live = () => db.from("studio_prompts");
    if (!serverCopy(uid) && timingMode !== "cold") { const disk = readWorkspacePromptCache<PromptRow>(uid); if (disk) setServerCopy(uid, disk); }
    const ok = await readWorkspaceInParallel(
      // Only prompts that changed are downloaded again; the whole list is over 2 MB.
      () => syncPrompts<PromptRow>(uid, {
        all: () => rows(),
        marks: async () => { const { data, error } = await live().select("id,updated_at").is("archived_at", null).order("position").order("created_at"); return error ? null : data; },
        some: async (ids) => { const { data, error } = await live().select("*").in("id", ids).is("archived_at", null); return error ? null : data as PromptRow[]; },
      }),
      selectedId && cached == null && !serverCopy(uid) ? () => rows(selectedId) : undefined,
      (all) => {
        if (!active()) return;
        serverRowsReady.current = true;
        setPrompts(all);
        setFresh(true);
        setLoading(false);
        setSyncedAt(Date.now());
      },
      (selected) => {
        if (!active() || !selectedId) return;
        if (diskRowsHydrated.current) return; // full cached rows are already displayed; don't swap them for a partial response
        serverRowsReady.current = true;
        setPrompts(selected);
        setPartialProjectId(selectedId);
        setLoading(false);
      },
    );
    if (active()) setLoading(false);
    return ok;
  }, [uid, cached, timingMode]);
  const firstProject = React.useRef(projectId || projects.find((p) => p.status === "active")?.id);
  useEffect(() => { void load(cached != null || countCache != null, firstProject.current); }, [load, cached, countCache]);
  useEffect(() => {
    if (!uid || !countCache || cached != null || timingMode === "cold") return;
    // Paint the compact summary first, then parse/render the full prompt snapshot off the initial commit.
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        if (serverRowsReady.current) return;
        const disk = readWorkspacePromptCache<PromptRow>(uid);
        if (!disk) return;
        diskRowsHydrated.current = true;
        startTransition(() => {
          setPrompts(disk);
          setDiskRowsReady(true);
          setLoading(false);
        });
      });
    });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, [uid, countCache, cached, timingMode]);
  useEffect(() => {
    if (!uid || !fresh) return;
    // Keep disk writes off the first paint; update the cache for optimistic/realtime edits too.
    const timer = window.setTimeout(() => writeWorkspacePromptCache(uid, prompts, Date.now(), [...(serverCopy<PromptRow>(uid)?.values() || prompts)]), 0);
    return () => window.clearTimeout(timer);
  }, [uid, fresh, prompts]);
  // ChatGPT / Claude / Gemini push prompts from outside — keep the panel live in real time:
  // each change is applied the moment it arrives, and a 1-second check catches anything the socket missed.
  useEffect(() => {
    if (!deckPrefs.autoSync || !supabase || !uid) return; // Settings → Live sync off: refresh by hand
    let queued: ReturnType<typeof setTimeout> | null = null;
    const bump = () => { if (queued) return; queued = setTimeout(() => { queued = null; load(true); }, 120); };
    const apply = (m: any) => {
      const row = m.new as PromptRow | undefined;
      const gone = m.eventType === "DELETE" || (row && (row as any).archived_at);
      const id = (m.old as any)?.id || row?.id;
      if (!id) return bump();
      noteLive(uid, id, gone ? null : row || null, Boolean(row?.prompt));
      setPrompts((list) => {
        if (gone) return list.filter((x) => x.id !== id);
        if (!row?.prompt && m.eventType !== "INSERT") { bump(); return list; } // partial payload: fetch it
        const i = list.findIndex((x) => x.id === id);
        const next = i >= 0 ? list.map((x) => (x.id === id ? { ...x, ...row } : x)) : [...list, row as PromptRow];
        return i >= 0 ? next : next.sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || String(a.created_at).localeCompare(String(b.created_at)));
      });
      setSyncedAt(Date.now());
    };
    // a fresh channel per mount — reusing one name while the old one is still closing stalls the subscribe
    const ch = supabase.channel(`studio-prompts-live-${Math.random().toString(36).slice(2, 8)}`).on("postgres_changes", { event: "*", schema: "public", table: "studio_prompts" }, apply).subscribe();
    let mark = "";
    let busy = false;
    let shown = Date.now();
    const tick = async () => {
      if (busy || document.visibilityState !== "visible") return;
      busy = true;
      try {
        const { data, count } = await supabase.from("studio_prompts").select("updated_at", { count: "exact" }).is("archived_at", null).order("updated_at", { ascending: false }).limit(1);
        const now = serverMark(count, (data as any)?.[0]?.updated_at);
        if (mark && now !== mark && now !== copyMark(uid)) await load(true); else if (Date.now() - shown > 15000) { shown = Date.now(); setSyncedAt(shown); } // checked, nothing new
        mark = now;
      } finally { busy = false; }
    };
    // Realtime delivers changes instantly; this is only a safety net, so it runs every 10s (not every second).
    const t = setInterval(tick, 10_000);
    return () => { supabase.removeChannel(ch); clearInterval(t); if (queued) clearTimeout(queued); };
  }, [load, deckPrefs.autoSync, uid]);

  const typicalOf = useCallback((g: any) => sharedTypical(g, prompts.find((x) => x.generation?.started_at === g.started_at)?.kind === "image" || /image/i.test(g.tool || "") ? "image" : "video", prompts), [prompts]);
  const allProjects: StudioProject[] = projects || [];
  const clientName = useCallback((id?: string) => (clients || []).find((c: any) => c.id === id)?.name || "", [clients]);
  const openTasks = useCallback((pid: string) => (tasks || []).filter((t: StudioTask) => t.project_id === pid && t.status !== "done"), [tasks]);
  const taskCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const p of allProjects) counts[p.id] = 0;
    for (const task of tasks) if (task.status !== "done") counts[task.project_id] = (counts[task.project_id] || 0) + 1;
    return counts;
  }, [allProjects, tasks]);
  const promptCount = useMemo(() => {
    const m: Record<string, number> = {};
    if (cached == null && !diskRowsReady && !fresh && countCache) for (const [id, value] of Object.entries<WorkspaceCountRollup>(countCache)) m[id] = value.all.all;
    if (partialProjectId) m[partialProjectId] = 0;
    const rows: Record<string, number> = {};
    prompts.forEach((p) => { rows[p.project_id] = (rows[p.project_id] || 0) + 1; });
    return { ...m, ...rows };
  }, [prompts, countCache, cached, diskRowsReady, fresh, partialProjectId]);
  useEffect(() => {
    if (!uid || !fresh) return;
    const timer = window.setTimeout(() => {
      const knownTasks = initialStudioDataPending && countCache
        ? Object.fromEntries(Object.entries<WorkspaceCountRollup>(countCache).flatMap(([id, p]) => p.tasks == null ? [] : [[id, p.tasks]]))
        : initialStudioDataPending ? null : taskCounts;
      writeWorkspaceCountRollups(uid, workspaceCountRollups<PromptRow>(prompts, catsOf, knownTasks));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [uid, fresh, prompts, initialStudioDataPending, taskCounts, countCache]);

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return allProjects
      .filter((p) => LIVE.includes(p.status) || promptCount[p.id])
      .filter((p) => clientId === "all" || p.client_id === clientId)
      .filter((p) => !s || `${p.code} ${p.title} ${clientName(p.client_id)}`.toLowerCase().includes(s))
      .sort((a, b) => Number(b.status === "active") - Number(a.status === "active") || (promptCount[b.id] || 0) - (promptCount[a.id] || 0) || a.code.localeCompare(b.code));
  }, [allProjects, clientId, q, promptCount, clientName]);
  const clientOptions = useMemo(() => {
    const ids = new Set(allProjects.filter((p) => LIVE.includes(p.status)).map((p) => p.client_id));
    return (clients || []).filter((c: any) => ids.has(c.id));
  }, [allProjects, clients]);

  const choosePremiereProject = useCallback((id: string) => {
    if (allProjects.some((p) => p.id === id)) setProjectId(id);
  }, [allProjects]);
  usePremiereLinkedWorkspace(choosePremiereProject);
  const current = allProjects.find((p) => p.id === projectId) || list[0] || null;
  useEffect(() => { if (current) try { localStorage.setItem("sos-workspace-project", current.id); } catch { /* */ } }, [current]);
  // Series: prompts belong to episodes. The episode tab scopes everything in the centre column.
  const openProject = (id: string, options?: {tab?:string; focus?:string}) => {
    if (!workspaceOnly) return openStudioProject(id,options);
    setProjectId(id);
    if (options?.tab === "assets") setTab("media");
    else if (options?.focus) setTab("tasks");
  };
  const currentId = current?.id;
  const fullCountsKnown = cached != null || diskRowsReady || fresh;
  const projectRowsKnown = fullCountsKnown || (currentId != null && currentId === partialProjectId);
  const cachedRollup = currentId ? countCache?.[currentId] : undefined;
  const usingRollup = !projectRowsKnown && cachedRollup != null;
  const projectCountsKnown = projectRowsKnown || usingRollup;
  const reportedCounts = React.useRef(new Set<string>());
  const timing = React.useRef<{ first?: number; source?: string; network?: number; skeletonEnded?: number }>({});
  const timingOutput = React.useRef<HTMLOutputElement>(null);
  React.useLayoutEffect(() => {
    if (!currentId || !projectCountsKnown) return;
    const source = fresh ? "network" : cached != null || diskRowsReady || usingRollup ? "cache" : "selected";
    if (reportedCounts.current.has(source)) return;
    reportedCounts.current.add(source);
    performance.mark(`workspace-counts:${source}-committed`);
    const elapsed = Math.round(performance.now() - countsStartedAt.current);
    timing.current.first ??= elapsed;
    timing.current.source ??= source;
    if (source === "network") timing.current.network = elapsed;
  }, [currentId, projectCountsKnown, cached, diskRowsReady, fresh, usingRollup]);
  React.useLayoutEffect(() => {
    if (!timingMode || !timingOutput.current) return;
    const raw = timing.current;
    if (!countBudget || projectCountsKnown) raw.skeletonEnded ??= Math.round(performance.now() - countsStartedAt.current);
    timingOutput.current.textContent = [
      `Workspace count timing (${timingMode})`,
      `first count: ${raw.first == null ? "waiting" : `${raw.first} ms ${raw.source}`}`,
      `prompt skeleton ended: ${raw.source === "cache" ? "not shown" : raw.skeletonEnded == null ? "waiting" : `${raw.skeletonEnded} ms`}`,
      `background refresh: ${raw.network == null ? "waiting" : `${raw.network} ms`}`,
    ].join(" · ");
  });
  const projectAll = useMemo(() => currentId ? prompts.filter((p) => p.project_id === currentId) : [], [prompts, currentId]);
  const epCount = useMemo(() => projectAll.reduce((max, p) => Math.max(max, p.episode || 0), Math.max(current?.episode_count || 0, usingRollup ? cachedRollup.maxEpisode : 0)), [current?.episode_count, projectAll, usingRollup, cachedRollup]);
  const series = epCount > 1;
  const [ep, setEpRaw] = useState<EpisodeSel>("all");
  useEffect(() => {
    if (!current) return;
    let saved: EpisodeSel = "all";
    try { const v = localStorage.getItem(`sos-ws-ep-${current.id}`); if (v && v !== "all") saved = Number(v); } catch { /* */ }
    if (saved === "all" && series) { // open on the episode with the most recent work
      const latest = [...projectAll].sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""))[0];
      if (latest?.episode) saved = latest.episode;
    }
    setEpRaw(series ? saved : "all");
  }, [current?.id, series]); // eslint-disable-line react-hooks/exhaustive-deps
  const inEp = useCallback((p: PromptRow) => !series || ep === "all" || (ep === 0 ? !p.episode : p.episode === ep), [series, ep]);
  const epCounts = useMemo(() => { if (usingRollup) return Object.fromEntries(Object.entries<WorkspaceCountSlice>(cachedRollup.episodes).map(([e, counts]) => [e, counts.all])); const m: Record<number, number> = {}; projectAll.forEach((p) => { const k = p.episode || 0; m[k] = (m[k] || 0) + 1; }); return m; }, [projectAll, usingRollup, cachedRollup]);
  const hub = useHubAssets(current?.id || null);
  const hubByEp = useMemo(() => { const m: Record<number, number> = {}; hub.assets.forEach((a) => (a.episodes || []).forEach((e) => { m[e] = (m[e] || 0) + 1; })); return m; }, [hub.assets]);
  const [approveFor, setApproveFor] = useState<{ id: string; index?: number } | null>(null);
  // Client script for this project / episode (side panel)
  const scriptEp = series ? (typeof ep === "number" && ep > 0 ? ep : null) : null;
  const sc = useScript(current?.id, scriptEp);
  const [scriptOpen, setScriptOpenRaw] = useState<boolean>(() => { try { return localStorage.getItem("sos-ws-script") === "1"; } catch { return false; } });
  const setScriptOpen = (v: boolean) => { setScriptOpenRaw(v); try { localStorage.setItem("sos-ws-script", v ? "1" : "0"); } catch { /* */ } };
  // Scripts from before page text was kept: read it once, so an AI can check against the original words.
  const readFor = useRef(new Set<string>());
  useEffect(() => {
    const s = sc.script;
    if (!s?.file_path || s.page_text || readFor.current.has(s.id)) return;
    readFor.current.add(s.id);
    ensurePageText(s).then((page_text) => { if (page_text) sc.setScript({ ...s, page_text }); }).catch(() => { /* unreadable PDF: the AI is told, and gets a short-lived link */ });
  }, [sc.script]); // eslint-disable-line react-hooks/exhaustive-deps
  const aiFix = useAiFix(current?.id || null, Boolean(isOwner));
  const [focusPage, setFocusPage] = useState<{ page: number; at: number } | null>(null);
  const [beatFilter, setBeatFilter] = useState<string | null>(null);
  const [focusBeat, setFocusBeat] = useState<string | null>(null);
  useEffect(() => { setBeatFilter(null); setFocusBeat(null); }, [currentId]);
  const setEp = (v: EpisodeSel) => {
    if (v === ep) return;
    // Reset dependent selection in the same commit: never mount the new episode at the old index.
    setPage(0); setFocusId(null); setBeatFilter(null); setFocusBeat(null); setDir(1); setEpRaw(v);
    if (currentId) try { localStorage.setItem(`sos-ws-ep-${currentId}`, String(v)); } catch { /* */ }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.defaultPrevented) return;
      if (e.key === "Escape") { setScriptOpen(false); return; }
      if (e.metaKey || e.ctrlKey || e.altKey || (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable))) return;
      if (e.key === "s" || e.key === "S") { e.preventDefault(); setFocusBeat(null); setScriptOpenRaw((v) => { try { localStorage.setItem("sos-ws-script", v ? "0" : "1"); } catch { /* */ } return !v; }); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const scriptBeats = useMemo(() => sc.script?.beats || [], [sc.script?.beats]);
  const allForProject = useMemo(() => projectAll.filter(inEp), [projectAll, inEp]);
  const scriptMissing = useMemo(() => scriptCoverage(scriptBeats, new Set(allForProject.map((p) => p.script_beat || "").filter(Boolean))).missing.length, [scriptBeats, allForProject]);
  const pPrompts = useMemo(() => allForProject.filter((p) => (!beatFilter || p.script_beat === beatFilter) && (kind === "all" || p.kind === kind) && (cat === "all" || catsOf(p).includes(cat)) && (!tagF || (p.tags || []).includes(tagF))), [allForProject, beatFilter, kind, cat, tagF]);
  useEffect(() => { if (!restoreRef.current) setPage(0); }, [currentId, kind, cat, tagF, beatFilter]);
  useEffect(() => { if (!restoreRef.current) { setCat("all"); setTagF(""); } }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (page > 0 && page >= pPrompts.length) setPage(Math.max(0, pPrompts.length - 1)); }, [page, pPrompts.length]);
  const pTasks = current ? openTasks(current.id).sort((a: StudioTask, b: StudioTask) => (a.due_date || "9999").localeCompare(b.due_date || "9999")) : [];
  // The prompt the right panel works on: the open page in page view, else the last one picked.
  const focusedId = (view === "pages" ? pPrompts[page]?.id : null) || (focusId && allForProject.some((x) => x.id === focusId) ? focusId : null) || pPrompts[0]?.id || allForProject[0]?.id || null;
  // After a refresh the last prompt is reopened in a moment; the fix panel goes straight to it, not to the first prompt.
  const reopening = restoreRef.current && restoreRef.current.pid === currentId ? restoreRef.current.promptId : null;
  const fixFocusId = (reopening && projectAll.find((x) => (x.id === reopening || x.code === reopening) && inEp(x))?.id) || focusedId;
  const focusPrompt = (id: string) => {
    setFocusId(id);
    const i = pPrompts.findIndex((x) => x.id === id);
    if (view === "pages" && i >= 0) { setDir(i > page ? 1 : -1); setPage(i); }
    if (i < 0) { setKind("all"); setCat("all"); setTagF(""); }
  };
  // finish an AI-feed jump once the prompt's project is the open one
  useEffect(() => {
    if (!aiFocus || current?.id !== aiFocus.project) return;
    const id = aiFocus.id;
    setAiFocus(null);
    focusPrompt(id);
    setTimeout(() => {
      const el = document.getElementById(`prompt-${id}`);
      if (!el) return;
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      el.classList.remove("sos-ai-flash"); void el.offsetWidth; el.classList.add("sos-ai-flash");
    }, 180);
  }, [aiFocus, current?.id, pPrompts.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // AI activity feed → open the prompt an AI touched (handed over by code, then glow the card).
  const [pendingTick, setPendingTick] = useState(0);
  useEffect(() => {
    const bump = () => setPendingTick((n) => n + 1);
    const sec = (e: Event) => { const s = (e as CustomEvent).detail; if (["studio", "files", "analytics"].includes(s)) setSection(s); };
    window.addEventListener("sos:pending-focus", bump); window.addEventListener("sos:ws-section", sec);
    return () => { window.removeEventListener("sos:pending-focus", bump); window.removeEventListener("sos:ws-section", sec); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let code: string | null = null;
    try { code = localStorage.getItem("sos-ws-pending-focus"); } catch { /* */ }
    if (!code || !prompts.length) return;
    const hit = prompts.find((x) => String(x.code).toUpperCase() === code);
    try { localStorage.removeItem("sos-ws-pending-focus"); } catch { /* */ }
    if (!hit) { pushToast?.(`${code} isn't in the workspace (archived or removed)`, "warn"); return; }
    setSection("studio");
    if (projectId !== hit.project_id) setProjectId(hit.project_id);
    setAiFocus({ id: hit.id, project: hit.project_id });
  }, [pendingTick, prompts.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // 1) Account known → which project and prompt to reopen. Switching project later reopens that project's last prompt.
  useEffect(() => {
    if (!uid) return;
    if (restoreRef.current?.fromUrl) { lastPid.current = restoreRef.current.pid; return; }
    const stored = readSelection(uid);
    const pid = stored.projectId && allProjects.some((x) => x.id === stored.projectId) ? stored.projectId : projectId;
    if (pid && pid !== projectId) setProjectId(pid);
    if (pid && stored.byProject[pid]?.promptId) { restoreRef.current = { ...stored.byProject[pid], pid }; setRestoreTick((n) => n + 1); }
    lastPid.current = pid;
  }, [uid, allProjects.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!uid || !current || lastPid.current === current.id) return;
    // A URL restore for another project is still waiting for that project to load: leave it alone.
    if (restoreRef.current?.fromUrl && restoreRef.current.pid !== current.id) return;
    lastPid.current = current.id;
    const sel = readSelection(uid).byProject[current.id];
    restoreRef.current = sel?.promptId ? { ...sel, pid: current.id } : null;
    setRestoreTick((n) => n + 1);
  }, [uid, current?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // 2) Apply it only after the server rows are in, so the "first prompt" default can't win.
  useEffect(() => {
    const r = restoreRef.current;
    if (!r || !current || r.pid !== current.id) return;
    if (!r.filtersDone) {
      r.filtersDone = true;
      setTab((r.tab as any) === "archived" || !r.tab ? "prompts" : (r.tab as any));
      setKind((r.kind as any) || "all"); setCat((r.cat as any) || "all"); setTagF(r.tag || "");
      setRestoreTick((n) => n + 1);
      return;
    }
    const target = projectAll.find((x) => x.id === r.promptId || x.code === r.promptId);
    if (!target) {
      if (!fresh || r.checking) return;
      r.checking = true;
      // explain why it can't be reopened, then fall back to the list as it is
      (async () => {
        const { data } = await supabase.from("studio_prompts").select("id,code,archived_at,project_id").eq("id", r.promptId!).maybeSingle();
        const code = (data as any)?.code || r.code || "The prompt you were on";
        const draft = uid && r.promptId && hasDraft(uid, r.promptId) ? " Your unsaved draft for it is kept on this device and won't be applied to any other prompt." : "";
        const why = !data ? "was deleted or is no longer shared with this account" : (data as any).archived_at ? "was archived — restore it from the Archived tab to keep working on it" : (data as any).project_id !== current.id ? "moved to another project" : "isn't available";
        pushToast?.(`Couldn't reopen ${code}: it ${why}.${draft}`, "warn");
        if (restoreRef.current === r) { restoreRef.current = null; setPage(0); }
      })();
      return;
    }
    if (series && !inEp(target)) { setEp(target.episode || 0); return; }
    const i = pPrompts.findIndex((x) => x.id === target.id);
    if (i < 0) { setKind("all"); setCat("all"); setTagF(""); setBeatFilter(null); return; }
    setDir(1); setPage(i); setFocusId(target.id);
    restoredTo.current = target.id;
    restoreRef.current = null;
  }, [restoreTick, fresh, current?.id, projectAll, pPrompts, ep, series]); // eslint-disable-line react-hooks/exhaustive-deps
  // URL follows the open project and prompt (replaceState: no history spam).
  useEffect(() => {
    if (!current || restoreRef.current || !focusedId) return;
    // The pass that finishes a restore still sees the old focus; wait until the restored prompt is the one shown.
    if (restoredTo.current) { if (focusedId !== restoredTo.current) return; restoredTo.current = null; }
    try {
      const u = new URL(window.location.href);
      if (u.searchParams.get("project") === current.id && u.searchParams.get("prompt") === focusedId) return;
      u.searchParams.set("project", current.id); u.searchParams.set("prompt", focusedId); u.searchParams.delete("result");
      window.history.replaceState(window.history.state, "", u.pathname + u.search + u.hash);
    } catch { /* */ }
  }, [current?.id, focusedId, restoreTick]); // eslint-disable-line react-hooks/exhaustive-deps
  // 3) Remember where you are (never while a restore is still pending).
  useEffect(() => {
    if (!uid || !current || !fresh || restoreRef.current || !focusedId) return;
    const fp = projectAll.find((x) => x.id === focusedId);
    saveSelection(uid, current.id, { promptId: focusedId, code: fp?.code || null, episode: ep, kind, cat, tag: tagF, tab });
  }, [uid, current?.id, fresh, focusedId, ep, kind, cat, tagF, tab]); // eslint-disable-line react-hooks/exhaustive-deps

  const countSlice = usingRollup ? series && ep !== "all" ? cachedRollup.episodes[ep] : cachedRollup.all : undefined;
  const catCounts = useMemo(() => {
    if (usingRollup) return countSlice?.categories[kind] ?? {};
    const c: Record<string, number> = {};
    for (const p of allForProject) if (kind === "all" || p.kind === kind) for (const k of catsOf(p)) c[k] = (c[k] || 0) + 1;
    return c;
  }, [allForProject, kind, usingRollup, countSlice]);
  const allTags = useMemo(() => Array.from(new Set(allForProject.flatMap((p) => p.tags || []))).sort(), [allForProject]);
  // Every episode's media: references are picked from the whole project, whatever the filters above show.
  const projectLibrary: LibItem[] = useMemo(() => projectAll.flatMap((p) => (p.results || []).map((r, i) => ({
    ...r, kind: r.kind || (p.kind === "video" ? "video" : undefined), promptId: p.id, promptCode: p.code, promptTitle: p.title, index: i, promptAspect: p.settings?.aspect, episode: p.episode,
  }))).sort((a, b) => (b.at || "").localeCompare(a.at || "")), [projectAll]);
  const library: LibItem[] = useMemo(() => allForProject.flatMap((p) => (p.results || []).map((r, i) => ({
    ...r, kind: r.kind || (p.kind === "video" ? "video" : undefined), promptId: p.id, promptCode: p.code, promptTitle: p.title, index: i, promptAspect: p.settings?.aspect,
  }))).sort((a, b) => (b.at || "").localeCompare(a.at || "")), [allForProject]);
  const updateResult = (it: LibItem, change: Partial<MediaResult>) => {
    const p = prompts.find((x) => x.id === it.promptId); if (!p) return;
    const results = (p.results || []).map((r, i) => (i === it.index && r.url === it.url ? { ...r, ...change } : r));
    patch(p.id, { results });
    if (change.ref !== undefined) pushToast?.(change.ref ? "Marked as reference — pick it from any prompt's references" : "Removed from references", "info");
  };
  type ResultState = BinPrompt & { id: string; code: string; project_id: string; archived_at: string | null; updated_at: string };
  const resultLocks = React.useRef(new Set<string>());
  const mutateResults = async (id: string, transform: (row: ResultState) => BinChange | null) => {
    if (resultLocks.current.has(id) || !supabase) return null;
    resultLocks.current.add(id);
    try {
      const { data, error } = await supabase.from("studio_prompts")
        .select("id,code,project_id,archived_at,updated_at,status,results,results_bin,generation").eq("id", id).maybeSingle();
      if (error || !data) throw new Error(error?.message || "This prompt is no longer available.");
      const row = data as ResultState;
      const change = transform(row);
      if (!change) throw new Error("That result has already changed. Refresh and try again.");
      const { data: saved, error: saveError } = await supabase.from("studio_prompts").update(change)
        .eq("id", id).eq("updated_at", row.updated_at).select("updated_at").maybeSingle();
      if (saveError || !saved) throw new Error(saveError?.message || "The prompt changed while saving. Refresh and try again.");
      const fields = { ...change, updated_at: saved.updated_at } as unknown as Partial<PromptRow>;
      setPrompts((ps) => ps.map((p) => p.id === id ? { ...p, ...fields } : p));
      setArchivedRows((prev) => prev?.pid === row.project_id ? { ...prev, rows: prev.rows.map((p) => p.id === id ? { ...p, ...fields } : p) } : prev);
      return { row, change, at: saved.updated_at };
    } catch (error) {
      pushToast?.(error instanceof Error ? error.message : "Couldn't update the result.", "warn");
      return null;
    } finally { resultLocks.current.delete(id); }
  };

  const removeResult = async (it: LibItem) => {
    const saved = await mutateResults(it.promptId, (row) => {
      // A moved duplicate URL is ambiguous; never delete another copy by guessing.
      const source = row.results || [];
      if (source[it.index]?.url !== it.url && source.filter((r) => r.url === it.url).length !== 1) return null;
      return binResult(row, it.index, it.url);
    });
    if (!saved) return;
    const item = saved.change.results_bin.at(-1)!;
    const identity = { url: item.url, binned_at: item.binned_at };
    pushToast?.(`Moved to Bin${saved.change.results.length ? "" : ` · ${saved.row.code} has no results now`}`, "info", {
      label: "Undo", duration: 15_000, onClick: () => { void restoreBinned(saved.row.id, identity, saved); },
    });
  };
  const restoreBinned = async (promptId: string, identity: BinIdentity, undo?: { row: ResultState; at: string }) => {
    const saved = await mutateResults(promptId, (row) => undo
      ? undoBinnedResult(row, identity, undo.row, row.updated_at === undo.at)
      : restoreBinnedResult(row, identity));
    if (saved) pushToast?.(`Result restored to ${saved.row.code}`, "success");
  };
  const emptyBin = async (items?: { prompt_id: string; binned_at: string; url: string }[]) => {
    if (!current) return;
    try {
      const r = await studioApi<{ removed: number; removed_items: { prompt_id: string; binned_at: string; url: string }[]; files_deleted: number; kept_in_use: number; skipped_changed: number; cleanup_failed: boolean }>("/api/studio-os/bin/empty", { body: { project_id: current.id, ...(items ? { items } : {}) } });
      const gone = (pid: string, b: Binned) => (r.removed_items || []).some((x) => x.prompt_id === pid && x.binned_at === b.binned_at && x.url === b.url);
      setPrompts((ps) => ps.map((p) => (p.project_id === current.id && p.results_bin?.length ? { ...p, results_bin: p.results_bin.filter((b) => !gone(p.id, b)) } : p)));
      loadArchived(current.id);
      pushToast?.(`Removed ${r.removed} from the Bin${r.files_deleted ? ` · ${r.files_deleted} removed from storage` : ""}${r.kept_in_use ? ` · ${r.kept_in_use} files still in use` : ""}${r.skipped_changed ? ` · ${r.skipped_changed} changed and were left alone` : ""}${r.cleanup_failed ? " · Some storage files could not be safely removed" : ""}`, r.skipped_changed || r.cleanup_failed ? "warn" : "success");
    } catch (e: any) { pushToast?.(e.message || "Couldn't empty the Bin", "warn"); }
  };
  const goToPrompt = (it: LibItem) => {
    setTab("prompts"); setKind("all"); setCat("all"); setTagF("");
    const i = allForProject.findIndex((p) => p.id === it.promptId);
    if (i >= 0) setTimeout(() => { setDir(1); setPage(i); }, 0);
  };

  const patch = async (id: string, change: Partial<PromptRow>): Promise<boolean> => {
    setPrompts((ps) => ps.map((p) => (p.id === id ? { ...p, ...change } : p)));
    const { error } = await supabase.from("studio_prompts").update(change).eq("id", id);
    if (error) { pushToast?.("Couldn't save — " + error.message, "warn"); load(true); return false; }
    return true;
  };
  const [archivedRows, setArchivedRows] = useState<{ pid: string; rows: PromptRow[] } | null>(null);
  const archiveKnown = archivedRows != null && archivedRows.pid === currentId;
  const archived = useMemo(() => archivedRows && archivedRows.pid === currentId ? archivedRows.rows : [], [archivedRows, currentId]);
  const setArchived = (change: (rows: PromptRow[]) => PromptRow[]) => {
    if (!currentId) return;
    setArchivedRows((prev) => ({ pid: currentId, rows: change(prev?.pid === currentId ? prev.rows : []) }));
  };
  const archiveRequest = React.useRef(0);
  const loadArchived = useCallback(async (pid?: string | null) => {
    const request = ++archiveRequest.current;
    if (!pid || !supabase || !uid) return;
    const { data, error } = await supabase.from("studio_prompts").select("*").eq("project_id", pid).not("archived_at", "is", null).order("archived_at", { ascending: false }).limit(200);
    if (request === archiveRequest.current && !error && data) setArchivedRows({ pid, rows: data as PromptRow[] });
  }, [uid]);
  useEffect(() => { loadArchived(current?.id); }, [current?.id, loadArchived]);
  // The project's Bin: deleted results from every prompt (archived ones too), newest first.
  const binList = useMemo(() => binItems([...projectAll, ...archived] as any[]) as unknown as BinRow[], [projectAll, archived]);
  const restore = async (row: PromptRow, quiet = false) => {
    const q = supabase.from("studio_prompts").update({ archived_at: null }).eq("id", row.id);
    const { data, error } = await (row.archived_at ? q.eq("archived_at", row.archived_at) : q.not("archived_at", "is", null)).select("*").maybeSingle();
    if (error || !data) { pushToast?.("Couldn't restore: " + (error?.message || "The archive entry changed. Refresh first."), "warn"); return; }
    setArchivedRows((prev) => prev?.pid === row.project_id ? { ...prev, rows: prev.rows.filter((x) => x.id !== row.id) } : prev);
    setPrompts((ps) => [...ps.filter((x) => x.id !== row.id), data as PromptRow].sort((a, b) => (a.position ?? 0) - (b.position ?? 0)));
    pushToast?.(`${row.code} restored`, quiet ? "info" : "success");
  };
  const archive = async (id: string) => {
    const row = prompts.find((p) => p.id === id);
    if (!row || !await askConfirm({ title: `Archive ${row.code}?`, message: "This removes the prompt from the active list. Its results and history stay with it. You can undo or restore it from Archived.", confirmLabel: "Archive prompt", tone: "danger" })) return;
    const at = new Date().toISOString();
    const { data, error } = await supabase.from("studio_prompts").update({ archived_at: at }).eq("id", id).is("archived_at", null).select("*").maybeSingle();
    if (error || !data) { pushToast?.("Couldn't archive: " + (error?.message || "This prompt is no longer active."), "warn"); return; }
    const archivedPrompt = data as PromptRow;
    setPrompts((ps) => ps.filter((p) => p.id !== id));
    setArchived((a) => [archivedPrompt, ...a.filter((p) => p.id !== id)]);
    pushToast?.(`${row.code} archived · find it under Archived`, "info", { label: "Undo", duration: 15_000, onClick: () => { void restore(archivedPrompt, true); } });
  };
  const deleteForever = async (row: PromptRow) => {
    if (!await confirmStudioDestruction(`Delete ${row.code} permanently?`, `This permanently removes “${row.title}” and its prompt history. Restore it instead to bring it back.`, row.code)) return;
    const q = supabase.from("studio_prompts").delete().eq("id", row.id);
    const { data, error } = await (row.archived_at ? q.eq("archived_at", row.archived_at) : q.not("archived_at", "is", null)).select("id").maybeSingle();
    if (error || !data) { pushToast?.("Couldn't delete: " + (error?.message || "The archive entry changed. Refresh first."), "warn"); loadArchived(row.project_id); return; }
    setArchivedRows((prev) => prev?.pid === row.project_id ? { ...prev, rows: prev.rows.filter((x) => x.id !== row.id) } : prev);
    pushToast?.(`${row.code} permanently deleted`, "success");
  };
  const create = async (v: ComposerValue) => {
    if (!current) return;
    const nums = projectAll.map((p) => Number(p.code.split("-P").pop()) || 0);
    const code = `${current.code}-P${(nums.length ? Math.max(...nums) : 0) + 1}`;
    const { data, error } = await supabase.from("studio_prompts").insert({
      ...fromComposer(v), code, project_id: current.id, title: v.title.trim() || code, status: "ready", source: "studio", position: projectAll.length,
      episode: series && typeof ep === "number" && ep > 0 ? ep : null,
    }).select("*").single();
    if (error) { pushToast?.("Couldn't add — " + error.message, "warn"); return; }
    setPrompts((ps) => [...ps, data as PromptRow]);
    setAdding(false);
    setKind("all"); setDir(1); setTimeout(() => setPage(allForProject.length), 0);
    pushToast?.(`${code} added`, "success");
  };

  const counts = usingRollup ? { all: countSlice?.all ?? 0, image: countSlice?.image ?? 0, video: countSlice?.video ?? 0 } : { all: allForProject.length, image: allForProject.filter((p) => p.kind === "image").length, video: allForProject.filter((p) => p.kind === "video").length };
  const mediaCount = usingRollup ? countSlice?.media ?? 0 : library.length;
  const taskCount = initialStudioDataPending ? cachedRollup?.tasks : pTasks.length;
  const countBadge = (value: number, known = projectCountsKnown, className?: string) =>
    <WorkspaceCount value={known ? value : null} pending={countBudget} className={className} />;
  const done = usingRollup ? countSlice?.done ?? 0 : allForProject.filter((p) => p.status === "generated" || p.status === "approved").length;
  const progress = counts.all ? Math.round((done / counts.all) * 100) : 0;

  const projectPanel = (fixSectionId: string) => current && (
    <AnimatePresence mode="wait">
      <motion.div key={current.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.26, ease: EASE }} className="space-y-4">
        {/* Project */}
        <section className="sos-card sos-aurora relative overflow-hidden p-4">
          <span className="sos-orb" style={{ width: 180, height: 180, right: -70, top: -80, background: "color-mix(in srgb, var(--sos-primary-fill) 32%, transparent)" }} />
          <p className="text-[10.5px] font-bold uppercase tracking-[0.12em] mb-2" style={{ color: "var(--sos-text-3)" }}>Project</p>
          <div className="flex flex-wrap items-center gap-2 mb-1.5">
            <Chip bg="var(--sos-surface-2)" fg="var(--sos-text-2)">{current.code}</Chip>
            {clientName(current.client_id) && <Chip bg="var(--sos-violet-soft)" fg="var(--sos-primary)">{clientName(current.client_id)}</Chip>}
            {(() => { const d = dueLabel(current.promised_date || current.hard_deadline); return d ? <Chip bg={d.late ? "var(--sos-danger-bg)" : d.soon ? "var(--sos-warn-bg)" : "var(--sos-surface-2)"} fg={d.late ? "var(--sos-danger-text)" : d.soon ? "var(--sos-warn-text)" : "var(--sos-text-2)"}>Due {d.text}</Chip> : null; })()}
          </div>
          <h2 className="sos-ws-proj-title sos-display font-semibold" data-size={current.title.length <= 22 ? "l" : current.title.length <= 34 ? "m" : "s"} title={current.title} style={{ color: "var(--sos-text-1)" }}>{current.title}</h2>
          <div className="mt-3">
            <div className="flex items-center justify-between text-[11.5px] font-semibold sos-tabular mb-1.5" style={{ color: "var(--sos-text-2)" }}>
              <span>{projectCountsKnown ? `${done}/${counts.all} generated` : "Generation progress"}</span><WorkspaceCount value={projectCountsKnown ? `${progress}%` : null} pending={countBudget} width="3ch" />
            </div>
            <div className="sos-bar h-2 rounded-full overflow-hidden" style={{ background: "var(--sos-surface-2)" }}>
              <span className="block h-full rounded-full" style={{ width: `${progress}%`, background: "var(--sos-grad-x)" }} />
            </div>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <button type="button" onClick={() => openProject(current.id)} className="sos-jelly sos-jelly-ghost inline-flex items-center justify-center gap-1.5 h-10 px-3 text-[13px]">
              Open <ArrowUpRight className="w-4 h-4" />
            </button>
            <button type="button" onClick={() => { setTab("prompts"); setAdding(true); }} className="sos-jelly inline-flex items-center justify-center gap-1.5 h-10 px-3 text-[13px]">
              <Plus className="w-4 h-4" /> New prompt
            </button>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2 text-center">
            {[{ l: "Prompts", n: counts.all }, { l: "Video", n: counts.video }, { l: "Tasks", n: taskCount ?? 0 }].map((x) => (
              <div key={x.l} className="rounded-xl py-2" style={{ background: "var(--sos-surface-2)" }}>
                <p className="text-[16px] font-bold sos-tabular" style={{ color: "var(--sos-text-1)" }}>{countBadge(x.n, x.l === "Tasks" ? taskCount != null : projectCountsKnown)}</p>
                <p className="text-[10.5px] font-semibold" style={{ color: "var(--sos-text-3)" }}>{x.l}</p>
              </div>
            ))}
          </div>
        </section>
        {allForProject.length > 0 && (
          <CallAiPanel fix={aiFix} sectionId={fixSectionId} isOwner={Boolean(isOwner)} prompts={allForProject} focusId={fixFocusId} setFocusId={focusPrompt}
            script={sc.script} scriptLoading={sc.loading} episode={scriptEp}
            onShowBeat={(id) => { setFocusPage(null); setFocusBeat(null); setClaudeOpen(false); setScriptOpen(true); setTimeout(() => setFocusBeat(id), 0); }}
            onShowPage={(page) => { setFocusBeat(null); setClaudeOpen(false); setScriptOpen(true); setFocusPage({ page, at: Date.now() }); }}
            onOpenScript={openScript}
            onLinkBeat={(id, beat) => { void patch(id, { script_beat: beat, script_version: sc.script?.version || null }); }}
            onChanged={() => { void load(true); }}
            onCloseOld={(id) => { const old = projectAll.find((x) => x.id === id)?.revision_request; if (old) void patch(id, { revision_request: { ...old, status: "cancelled" } }); }}
            toast={(m, k) => pushToast?.(m, k)} />
        )}
      </motion.div>
    </AnimatePresence>
  );

  const [mView, setMView] = useState<"prompts" | "project" | "tools">("prompts");
  const [sheet, setSheet] = useState(false);
  const toConnectors = () => { aimSettings("connectors"); aimConnectors("media"); window.dispatchEvent(new CustomEvent("sos:route", { detail: "settings" })); };
  const [claudeOpen, setClaudeOpen] = useState(false);
  // Horizontal scrollers fade at the edge that has more to scroll (like the episode bar).
  useEffect(() => {
    const upd = (el: Element) => {
      const e = el as HTMLElement;
      e.toggleAttribute("data-fl", e.scrollLeft > 4);
      e.toggleAttribute("data-fr", e.scrollLeft + e.clientWidth < e.scrollWidth - 4);
    };
    const all = () => document.querySelectorAll(".sos-fade-x").forEach(upd);
    const onScroll = (ev: Event) => { const t = ev.target as Element; if (t instanceof Element && t.classList.contains("sos-fade-x")) upd(t); };
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", all);
    const iv = window.setInterval(all, 700);
    all();
    return () => { document.removeEventListener("scroll", onScroll, true); window.removeEventListener("resize", all); window.clearInterval(iv); };
  }, []);
  const claudeDrawer = useWorkspaceDrawer(claudeOpen);
  const openScript = () => { setFocusPage(null); setFocusBeat(null); setClaudeOpen(false); setScriptOpen(true); };
  const openClaude = () => { setScriptOpen(false); setClaudeOpen(true); };
  /** Straight to "Fix a prompt with AI": in the side column on desktop, in the drawer on tablet and phone. */
  const openFix = (promptId?: string) => {
    if (promptId) focusPrompt(promptId);
    const desktop = !cut && window.matchMedia("(min-width: 1400px)").matches;
    if (!desktop) openClaude();
    setTimeout(() => document.getElementById(desktop ? "ws-fix" : "ws-fix-drawer")?.scrollIntoView({ behavior: "auto", block: "start" }), 80);
  };
  const fixWaiting = aiFix.requests.filter(needsMe).length;
  useEffect(() => {
    if (!claudeOpen) return;
    const closeOnEscape = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) setClaudeOpen(false); };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [claudeOpen]);
  const IconAct: React.FC<{ label: string; onClick: () => void; badge?: number; tone?: "primary"; children: React.ReactNode; className?: string }> = ({ label, onClick, badge, tone, children, className = "" }) => (
    <button type="button" onClick={onClick} aria-label={label} title={label}
      className={`relative w-9 h-9 sm:w-10 sm:h-10 shrink-0 rounded-[13px] grid place-items-center transition-transform active:scale-90 ${className}`}
      style={tone === "primary" ? { background: "var(--sos-primary-fill)", color: "var(--sos-on-primary, #fff)", boxShadow: "0 8px 18px -10px color-mix(in srgb, var(--sos-primary-fill) 85%, transparent)" } : { background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }}>
      {children}
      {!!badge && <span className="absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 rounded-full grid place-items-center text-[9.5px] font-bold sos-tabular" style={{ background: "var(--sos-primary-fill)", color: "var(--sos-on-primary, #fff)", boxShadow: "0 0 0 2px var(--sos-surface)" }}>{badge}</span>}
    </button>
  );
  const drawerAct = (drawer: "script" | "claude") => {
    const script = drawer === "script";
    const label = script ? (scriptEp ? `Script · Ep ${scriptEp}` : "Script") : "Project";
    const badge = script && sc.script ? scriptMissing : 0;
    return (
      <button type="button" className="sos-ws-drawer-action" onClick={script ? openScript : openClaude} aria-expanded={script ? scriptOpen : claudeOpen} aria-controls={script ? "sos-ws-script-panel" : "sos-ws-claude-panel"} aria-label={label} title={label}>
        {script ? <ScrollText className="w-4 h-4" /> : <FolderOpen className="w-4 h-4" />}
        <span className="sos-ws-drawer-label">{label}</span>
        {!!badge && <span className="sos-ws-drawer-badge" aria-hidden="true">{badge}</span>}
      </button>
    );
  };
  const fixAct = () => allForProject.length > 0 && (
    <button type="button" className="sos-ws-drawer-action" onClick={() => openFix()} aria-haspopup="dialog" aria-label={fixWaiting ? `Fix with AI, ${fixWaiting} waiting for you` : "Fix with AI"} title="Fix a prompt with AI">
      <Wand2 className="w-4 h-4" /><span className="sos-ws-drawer-label">Fix</span>
      {!!fixWaiting && <span className="sos-ws-drawer-badge" aria-hidden="true">{fixWaiting}</span>}
    </button>
  );
  /** Tablet / phone project bar: everything the project column said, in one line. */
  const compactBar = (where: "phone" | "tablet") => {
    if (!current) return null;
    const d = dueLabel(current.promised_date || current.hard_deadline);
    return (
      <div className="sos-card relative p-1.5 flex items-center gap-1 sm:gap-1.5">
        <button type="button" onClick={() => setSheet(true)} className="flex-1 min-w-0 flex items-center gap-2.5 p-1 pr-1.5 rounded-[14px] text-left active:scale-[0.99] transition-transform" aria-label="Switch project">
          <span className="w-9 h-9 sm:w-[38px] sm:h-[38px] rounded-xl grid place-items-center text-[10.5px] font-bold shrink-0" style={{ background: "var(--sos-grad)", color: "var(--sos-on-primary, #fff)" }}>{current.code.slice(0, 3)}</span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1 min-w-0"><span className="text-[13.5px] font-semibold truncate" style={{ color: "var(--sos-text-1)" }}>{current.title}</span><ChevronDown className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--sos-text-3)" }} /></span>
            <span className="flex items-center gap-1.5 text-[11px] min-w-0" style={{ color: "var(--sos-text-3)" }}>
              <span className="hidden sm:block truncate">{current.code}{clientName(current.client_id) ? ` · ${clientName(current.client_id)}` : ""}</span>
              <span className={`${d ? "hidden sm:inline" : ""} shrink-0 sos-tabular font-semibold`} style={{ color: "var(--sos-text-2)" }}><span className="hidden sm:inline">· </span>{done}/{allForProject.length}</span>
              {d && <span className="shrink-0 font-semibold" style={{ color: d.late ? "var(--sos-danger-text)" : d.soon ? "var(--sos-warn-text)" : "var(--sos-text-3)" }}><span className="hidden sm:inline">· </span>{d.text}</span>}
            </span>
          </span>
        </button>
        <IconAct label="New prompt" tone="primary" onClick={() => { if (where === "tablet") setSection("studio"); setTab("prompts"); setAdding(true); }}><Plus className="w-[18px] h-[18px]" /></IconAct>
        {where === "phone" && !tight && <IconAct label="MCP connectors" onClick={() => toConnectors()}><Plug className="w-[18px] h-[18px]" /></IconAct>}
        <div className="sos-ws-drawer-actions" role="group" aria-label="Workspace assistants">
          {section === "studio" && fixAct()}
          {section === "studio" && drawerAct("script")}
          {drawerAct("claude")}
          {where === "phone" && tight && <button type="button" className="sos-ws-drawer-action" onClick={() => setMore(true)} aria-haspopup="dialog" aria-label="More"><MoreHorizontal className="w-4 h-4" /></button>}
        </div>
        {where === "tablet" && <IconAct label="Open project" className="hidden lg:grid" onClick={() => openProject(current.id)}><ArrowUpRight className="w-[18px] h-[18px]" /></IconAct>}
        <span className="absolute left-4 right-4 bottom-0 h-[2px] rounded-full overflow-hidden" style={{ background: "color-mix(in srgb, var(--sos-border) 70%, transparent)" }} aria-hidden><span className="block h-full rounded-full" style={{ width: `${progress}%`, background: "var(--sos-grad-x)" }} /></span>
      </div>
    );
  };
  const projectFilters = (
          <div className="py-2 space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2" style={{ color: "var(--sos-text-3)" }} />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a project" className={`${inputCls} pl-9 !py-2 !rounded-full`} style={inputStyle} />
            </div>
            <div className="relative">
              <ThemedSelect bare value={clientId} onChange={(e) => setClientId(e.target.value)} className={`${inputCls} !py-2 !rounded-full pr-9 font-medium w-full`} style={inputStyle} aria-label="Client">
                <option value="all">All clients</option>
                {clientOptions.map((c: any) => <option key={c.id} value={c.id}>{c.name}{c.organisation && c.organisation !== c.name ? ` · ${c.organisation}` : ""}</option>)}
              </ThemedSelect>
              <ChevronDown className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: "var(--sos-text-3)" }} />
            </div>
          </div>
  );
  // Desktop: a long list shows its first few (and the open one); the header folds it down to just the open project.
  const LIST_SHORT = 6;
  const [listOpen, setListOpen] = useState(() => { try { return localStorage.getItem("sos-ws-projects-open") !== "0"; } catch { return true; } });
  const [listAll, setListAll] = useState(false);
  const toggleList = () => setListOpen((v) => { try { localStorage.setItem("sos-ws-projects-open", v ? "0" : "1"); } catch { /* */ } return !v; });
  const deskList = !listOpen ? list.filter((p) => p.id === current?.id)
    : listAll || q.trim() || list.length <= LIST_SHORT + 1 ? list
    : list.filter((p, i) => i < LIST_SHORT || p.id === current?.id);
  const projectList = (where: "desk" | "sheet") => (
          <div className={where === "desk" ? "mt-1 max-h-[46vh] xl:max-h-[calc(100vh/var(--sos-zoom,1)-430px)] overflow-y-auto space-y-0.5" : "space-y-0.5"}>
            {list.length === 0 && (where === "sheet" || listOpen) && <p className="px-3 py-6 text-[13px] text-center" style={{ color: "var(--sos-text-3)" }}>No live projects{clientId !== "all" ? " for this client" : ""}.</p>}
            {(where === "desk" ? deskList : list).map((p, i) => {
              const active = current?.id === p.id;
              const open = initialStudioDataPending ? countCache?.[p.id]?.tasks ?? 0 : taskCounts[p.id] || 0;
              const pc = promptCount[p.id] || 0;
              return (
                <motion.button
                  key={p.id} type="button" data-ai-target={`project:${String(p.code || "").toUpperCase()}`} onClick={() => { setProjectId(p.id); setAdding(false); setSheet(false); setMView("prompts"); }}
                  initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.24, ease: EASE, delay: Math.min(i, 10) * 0.025 }}
                  className="relative w-full text-left px-3 py-2.5 rounded-[14px] group"
                >
                  {active && <ActivePill layoutId={`ws-project-pill-${where}`} className="!rounded-[14px]" style={{ background: "var(--sos-violet-soft)", borderRadius: 14 }} />}
                  <span className="relative z-[1] flex items-center gap-3">
                    <span className="w-[34px] h-[34px] rounded-[11px] grid place-items-center text-[10.5px] font-bold shrink-0 transition-transform group-hover:scale-105"
                      style={active ? { background: "var(--sos-grad)", color: "var(--sos-on-primary, #fff)", boxShadow: "0 6px 16px -8px color-mix(in srgb, var(--sos-primary-fill) 80%, transparent)" } : { background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }}>
                      {p.code.slice(0, 3)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13.5px] font-semibold truncate" style={{ color: active ? "var(--sos-primary)" : "var(--sos-text-1)" }}>{p.title}</span>
                      <span className="block text-[11.5px] truncate" style={{ color: "var(--sos-text-3)" }}>{p.code} · {clientName(p.client_id) || "—"}</span>
                    </span>
                    <span className="flex flex-col items-end gap-0.5 text-[10.5px] font-semibold sos-tabular" style={{ color: "var(--sos-text-3)" }}>
                      {pc > 0 && <span className="inline-flex items-center gap-0.5"><Sparkles className="w-3 h-3" />{pc}</span>}
                      {open > 0 && <span className="inline-flex items-center gap-0.5"><FolderKanban className="w-3 h-3" />{open}</span>}
                    </span>
                  </span>
                </motion.button>
              );
            })}
          </div>
  );

  // Keep narrow mouse/keyboard desktop windows on their existing layout. A trackpad
  // connected to an iPad still reports a coarse touchscreen via any-pointer.
  const tabletQuery = "(min-width: 768px) and (min-height: 520px) and (width < 1400px) and (any-pointer: coarse)";
  const [tabletScreen, setTablet] = useState(() => !workspaceOnly && typeof window !== "undefined" && window.matchMedia(tabletQuery).matches);
  useEffect(() => {
    const mq = window.matchMedia(tabletQuery);
    const update = () => setTablet(!workspaceOnly && mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, [workspaceOnly]);
  const tablet = tabletScreen && !cut;
  const [phone, setPhone] = useState(() => typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches);
  useEffect(() => { const m = window.matchMedia("(max-width: 767px)"); const f = () => setPhone(m.matches); m.addEventListener("change", f); return () => m.removeEventListener("change", f); }, []);
  const phonePage = phone && !workspaceOnly;
  const phonePrefs = usePhoneWorkspacePrefs();
  // Phone in the touch layout: the section choice moves into the top bar and the rarely used tools behind one button.
  const tight = useTouch() && phone;
  const [topSlot, setTopSlot] = useState<Element | null>(null), [more, setMore] = useState(false);
  React.useLayoutEffect(() => { setTopSlot(tight ? document.querySelector("[data-top-slot]") : null); }, [tight]);
  const workspaceRef = React.useRef<HTMLDivElement>(null);
  useEffect(() => {
    const workspace = workspaceRef.current;
    const topbar = workspace?.closest("main")?.previousElementSibling;
    if (!workspace || !topbar?.classList.contains("sos-topbar")) return;
    const update = () => workspace.style.setProperty("--sos-ws-sticky-top", `${Math.ceil(topbar.getBoundingClientRect().height)}px`);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(topbar);
    return () => observer.disconnect();
  }, []);
  // The dock stays fixed on phones. Reserve only its visible footprint in normal page flow.
  useEffect(() => {
    const root = workspaceRef.current?.closest(".studio-os-root");
    const main = workspaceRef.current?.closest("main");
    if (!phonePage || !root || !main) return;
    const docks = [...root.querySelectorAll<HTMLElement>(".prism-dock-layer")];
    const update = () => {
      const clearance = Math.max(0, ...docks.map((dock) => {
        const h = dock.getBoundingClientRect().height;
        return h ? h + (parseFloat(getComputedStyle(dock).bottom) || 0) : 0;
      }));
      if (clearance) main.style.setProperty("--ws-mobile-dock-clearance", `${Math.ceil(clearance) + 8}px`);
      else main.style.removeProperty("--ws-mobile-dock-clearance");
    };
    const ro = new ResizeObserver(update);
    docks.forEach((dock) => ro.observe(dock));
    update();
    window.addEventListener("resize", update);
    return () => { ro.disconnect(); window.removeEventListener("resize", update); main.style.removeProperty("--ws-mobile-dock-clearance"); };
  }, [phonePage, visualTheme]);
  // Prompt Studio fits the viewport: the page stops scrolling, the centre pane scrolls on its own (side panels
  // scroll on their own too). The grid's top and the shell's bottom padding are measured; 100dvh does the rest.
  const gridRef = React.useRef<HTMLDivElement>(null);
  useEffect(() => {
    const grid = gridRef.current;
    if (!grid || phonePage || tablet || section !== "studio") return;
    const main = grid.closest("main");
    const chrome = grid.closest(".studio-os-root");
    const dock = chrome?.querySelector<HTMLElement>(".prism-dock");
    let raf = 0;
    const update = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const rect = grid.getBoundingClientRect();
        // The text-size setting zooms this area: rects are in screen pixels, lengths set here are in zoomed ones.
        const scale = grid.offsetWidth ? rect.width / grid.offsetWidth || 1 : 1;
        const top = (rect.top + window.scrollY) / scale;
        const pb = main ? parseFloat(getComputedStyle(main).paddingBottom) || 0 : 0;
        grid.style.setProperty("--ws-grid-top", `${Math.round(top)}px`);
        grid.style.setProperty("--ws-grid-pb", `${Math.round(pb)}px`);
        const dockRect = dock?.getBoundingClientRect();
        const bottom = dockRect?.height && dockRect.height < window.innerHeight / 2 ? Math.max(0, window.innerHeight - dockRect.top) / scale : dockRect?.height ? pb : Math.min(pb, 12);
        grid.style.setProperty("--ws-phone-dock", `${Math.ceil(bottom)}px`);
      });
    };
    update();
    const ro = new ResizeObserver(update);
    let el = grid.previousElementSibling;
    while (el) { ro.observe(el); el = el.previousElementSibling; }
    const topbar = main?.previousElementSibling;
    if (topbar) ro.observe(topbar);
    if (dock) ro.observe(dock);
    window.addEventListener("resize", update);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); window.removeEventListener("resize", update); };
  }, [section, !!current, tablet, phonePage]); // eslint-disable-line react-hooks/exhaustive-deps
  // Edge indicators belong to the active scroller (center in portrait, shell main
  // in landscape), not to the viewport on every screen. Do not mask clickable UI.
  useEffect(() => {
    const workspace = workspaceRef.current;
    const grid = gridRef.current;
    const pane = grid?.querySelector<HTMLElement>(".sos-ws-center-pane");
    const main = workspace?.closest("main");
    const shell = main?.parentElement;
    if (!tablet || !workspace || !main || !shell || !grid || !pane) return;
    const orientation = window.matchMedia("(orientation: landscape)");
    const topbar = main.previousElementSibling;
    const dock = workspace.closest(".studio-os-root")?.querySelector(".prism-dock");
    let raf = 0;
    const update = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const landscape = orientation.matches;
        const active = landscape ? main : pane;
        const edge = landscape ? main : grid;
        const inactive = landscape ? grid : main;
        inactive.removeAttribute("data-ws-fade-top");
        inactive.removeAttribute("data-ws-fade-bottom");
        edge.toggleAttribute("data-ws-fade-top", active.scrollTop > 2);
        edge.toggleAttribute("data-ws-fade-bottom", active.scrollHeight - active.clientHeight - active.scrollTop > 2);
        shell.style.setProperty("--ws-tablet-apptop", `${main.getBoundingClientRect().top - shell.getBoundingClientRect().top}px`);
        const dockRect = dock?.getBoundingClientRect();
        const below = dockRect?.height ? Math.max(0, shell.getBoundingClientRect().bottom - dockRect.top) : 0;
        shell.style.setProperty("--ws-tablet-dock", `${Math.ceil(below)}px`);
      });
    };
    const ro = new ResizeObserver(update);
    for (const target of [main, grid, pane, workspace, topbar, dock]) if (target) ro.observe(target);
    // Expanded details, loaded media, and switching a prompt can change the
    // content height without a resize of the scrolling container.
    const content = new ResizeObserver(update);
    const observeChildren = () => {
      content.disconnect();
      for (const child of Array.from(pane.children) as Element[]) content.observe(child);
      update();
    };
    const changes = new MutationObserver(observeChildren);
    changes.observe(pane, { childList: true });
    observeChildren();
    pane.addEventListener("scroll", update, { passive: true });
    main.addEventListener("scroll", update, { passive: true });
    orientation.addEventListener("change", update);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      content.disconnect();
      changes.disconnect();
      pane.removeEventListener("scroll", update);
      main.removeEventListener("scroll", update);
      orientation.removeEventListener("change", update);
      for (const edge of [main, grid]) {
        edge.removeAttribute("data-ws-fade-top");
        edge.removeAttribute("data-ws-fade-bottom");
      }
      shell.style.removeProperty("--ws-tablet-apptop");
      shell.style.removeProperty("--ws-tablet-dock");
    };
  }, [tablet, section, Boolean(current), visualTheme]);
  const sectionSelect = (
    <ThemedSelect value={section} onChange={(e) => startTransition(() => setSection(e.target.value as any))} aria-label="Workspace section"
      className="sos-ws-phone-section h-10 pl-1 pr-2 rounded-xl text-[20px] font-semibold">
      <option value="studio">Prompt Studio</option>
      <option value="files">Files{projectCountsKnown ? ` (${mediaCount})` : ""}</option>
      <option value="analytics">Analytics</option>
    </ThemedSelect>
  );
  const [wideHead, setWideHead] = useState(() => typeof window !== "undefined" && window.matchMedia("(min-width: 1280px)").matches);
  useEffect(() => { const m = window.matchMedia("(min-width: 1280px)"); const f = () => setWideHead(m.matches); m.addEventListener("change", f); return () => m.removeEventListener("change", f); }, []);
  const tabsEl = <DeckTabs value={section} ready={projectCountsKnown} pending={countBudget} onChange={(v) => startTransition(() => setSection(v))} files={mediaCount} pct={progress} />;
  const otherSection = section === "studio" ? null : current ? (
    <DeckPane id={section}>
      {section === "files" ? (<>
        {isOwner && <EpisodeFolders project={current.id} episode={!series ? 0 : typeof ep === "number" && ep > 0 ? ep : 1} />}
        <FilesView projectId={current.id} items={series && ep !== "all" ? library.filter((it) => { const p = projectAll.find((x) => x.id === it.promptId); return p ? inEp(p) : true; }) : library}
          prompts={projectAll as unknown as DeckPrompt[]} hub={hub.assets} projectCode={current.code} episodeLabel={series && ep !== "all" ? (ep === 0 ? "Unassigned" : `Ep ${ep} active`) : "All episodes"}
          activePrompt={(projectAll.find((x) => x.id === focusedId) || null) as unknown as DeckPrompt | null}
          onSetRefs={(id, refs) => patch(id, { references: refs })} onMarkRef={(it, on) => updateResult(it, { ref: on ?? !it.ref })}
          onOpen={(it) => { setSection("studio"); goToPrompt(it); }} onApprove={(it) => setApproveFor({ id: it.promptId, index: it.index })}
          onAddSample={(id, url, label) => { const p = projectAll.find((x) => x.id === id); if (!p) return Promise.resolve(false); return patch(id, { results: [...(p.results || []), { url, at: new Date().toISOString(), label: label || undefined, ref: true, kind: isVideoUrl(url) ? "video" : "image", tool: "library" } as any] }); }}
          toast={pushToast} />
      </>) : (
        <AnalyticsView prompts={projectAll as unknown as DeckPrompt[]} epPrompts={projectAll.filter(inEp) as unknown as DeckPrompt[]} ep={series ? (ep as any) : "all"} epCount={epCount} series={!!series} hub={hub.assets} tasks={pTasks.length}
          project={current as any} onOpenEpisode={(e) => { if (series) setEp(e as EpisodeSel); setSection("studio"); setTab("prompts"); }} onOpenPrompt={(id) => { setSection("studio"); setTab("prompts"); focusPrompt(id); }} />
      )}
    </DeckPane>
  ) : <><div className="sos-card p-10 text-center text-[13px]" style={{ color: "var(--sos-text-2)" }}>Pick or create a project first.</div></>;

  const pushedBy = <PushedBy rows={allForProject} scope={series ? (ep === "all" ? "All episodes" : ep === 0 ? "Unassigned" : `Ep ${ep}`) : current ? current.code : ""} />;
  const refreshButton = <RefreshButton syncedAt={syncedAt} onRefresh={async () => { const ok = await load(true); hub.reload(); return ok; }} />;
  const refresh = <>{isOwner && <AutoSave />}{refreshButton}</>;

  /** Phone: filters and shot tools share one row above the film strip. */
  const pagerRow = tight && !cut && tab === "prompts" && pPrompts.length > 0; // the filters sit in the shot stepper itself
  const shotRow = tight && cut && tab === "prompts" && pPrompts.length > 0;
  const filters = (
                <WorkspaceFilters ready={projectCountsKnown} one={shotRow || pagerRow}
                  onClear={tab === "prompts" && (cat !== "all" || kind !== "all" || tagF) ? () => startTransition(() => { setCat("all"); setKind("all"); setTagF(""); }) : undefined}
                  menus={[
                    ...(series ? [{ id: "episode" as const, name: "Episode", value: String(ep), rest: "all", searchable: epCount > 12, onChange: (v: string) => startTransition(() => setEp((v === "all" ? "all" : Number(v)) as EpisodeSel)), options: [
                      { value: "all", label: "All episodes", count: usingRollup ? cachedRollup.all.all : projectAll.length },
                      ...Array.from({ length: epCount }, (_, i) => i + 1).map((n) => ({ value: String(n), label: `Ep ${n}${hubByEp[n] ? " · in Hub" : ""}`, count: epCounts[n] || 0 })),
                      ...(epCounts[0] ? [{ value: "0", label: "Unassigned", count: epCounts[0] }] : []),
                    ] }] : []),
                    { id: "view" as const, name: "View", value: tab, onChange: (v: string) => startTransition(() => setTab(v as any)), options: [
                      { value: "prompts", label: "Prompts", count: counts.all }, { value: "media", label: "Media", count: mediaCount }, { value: "tasks", label: "Tasks", count: taskCount ?? null },
                      ...(archived.length || tab === "archived" ? [{ value: "archived", label: "Archived", count: archiveKnown ? archived.length : null }] : []),
                      ...(binList.length || tab === "bin" ? [{ value: "bin", label: "Bin", count: archiveKnown ? binList.length : null }] : []),
                    ] },
                    ...(tab === "prompts" && allForProject.length > 0 ? [
                      { id: "category" as const, name: "Category", value: cat, rest: "all", onChange: (v: string) => startTransition(() => setCat(v as any)), options: [
                        { value: "all", label: "All", count: counts[kind] },
                        ...CATS.map((c) => ({ value: c.id as string, label: c.label, count: catCounts[c.id] || 0 })).filter((c) => c.count > 0 || c.value === cat),
                      ] },
                      { id: "type" as const, name: "Type", value: kind, rest: "all", onChange: (v: string) => startTransition(() => setKind(v as any)), options: [
                        { value: "all", label: "All types", count: counts.all }, { value: "video", label: "Video", count: counts.video }, { value: "image", label: "Image", count: counts.image },
                      ] },
                      ...(allTags.length > 0 ? [{ id: "tag" as const, name: "Tag", value: tagF, rest: "", searchable: allTags.length > 8, onChange: (v: string) => startTransition(() => setTagF(v)), options: [{ value: "", label: "Any tag" }, ...allTags.map((t) => ({ value: t, label: `#${t}` }))] }] : []),
                    ] : []),
                  ]} />
  );

  /* ---- Light Table: the shots as its list, reel and sheet need them ---- */
  const fixIds = new Set(aiFix.requests.filter(needsMe).map((r) => r.prompt_id));
  const takesOf = useMemo(() => { const m = new Map<string, LibItem[]>(); if (cut) for (const it of library) m.set(it.promptId, [...(m.get(it.promptId) || []), it]); return m; }, [cut, library]);
  const cutShots: CutShot[] = cut ? pPrompts.map((p) => {
    const mine = [...(takesOf.get(p.id) || [])].sort((a, b) => a.index - b.index);
    const { eyebrow, main } = splitPromptTitle(p.title || "");
    return { id: p.id, code: p.code, title: main || p.title, beat: /BEAT (\d+)/.exec(eyebrow)?.[1], kind: p.kind, state: shownStatus(p as any) as CutShot["state"], takes: mine.length, fixWaiting: fixIds.has(p.id), percent: (p.generation as any)?.percent,
      frame: [...mine].reverse().find((x) => x.hub_asset_id) || [...mine].reverse().find((x) => x.ref) || mine[mine.length - 1] };
  }) : [];
  const cutGroups = cut ? groupShots(cutShots) : [];
  const cutOpen = pPrompts[Math.min(page, pPrompts.length - 1)]?.id || null;
  const openShot = (i: number) => { gridRef.current?.querySelector(".sos-ws-center-pane")?.scrollTo(0, 0); startTransition(() => { setView("pages"); setDir(i > page ? 1 : -1); setPage(i); }); };
  const due = current && dueLabel(current.promised_date || current.hard_deadline);
  const cutHead = (
    <header className="cut-head">
      <div className="cut-bar">
        <button type="button" className="cut-project" onClick={() => setSheet(true)} aria-haspopup="dialog" title="Switch project">
          <span className="cut-project-code">{current?.code || "Projects"}</span>
          <h1>{current?.title || "Pick a project"}</h1><ChevronDown aria-hidden="true" />
        </button>
        {due && <span className="cut-due" data-late={due.late ? "" : undefined}>Due {due.text}</span>}
        <div className="cut-tabs sos-ws-section-tabs">{tabsEl}</div>
        <div className="cut-acts">
          {current && section === "studio" && fixAct()}
          {current && section === "studio" && drawerAct("script")}
          {current && drawerAct("claude")}
          <button type="button" className="sos-ws-drawer-action" onClick={toConnectors} aria-label="Connectors" title="MCP connectors"><Plug className="w-4 h-4" /></button>
          {refresh}
          {current && <button type="button" className="cut-new" onClick={() => { gridRef.current?.querySelector(".sos-ws-center-pane")?.scrollTo(0, 0); setSection("studio"); setTab("prompts"); setView("pages"); setAdding(true); }}><Plus aria-hidden="true" />New prompt</button>}
        </div>
      </div>
    </header>
  );
  const cutTools = cut && current && section === "studio" && !shotRow && (
    <div className="cut-tools">
      {filters}
      {tab === "prompts" && <CutReel shots={cutShots} groups={cutGroups} openId={view === "pages" ? cutOpen : null} onOpen={openShot} />}
    </div>
  );

  return (
    <PremiereProject id={current?.id} code={current?.code}>
    <div ref={workspaceRef} className="space-y-4 xl:space-y-5 sos-workspace-wide" data-deck-halo={deckPrefs.halos ? "on" : "off"} data-cut={cut ? "" : undefined} data-ws-section={section} data-ws-tablet={tablet ? "" : undefined} data-ws-tight={tight ? "" : undefined} data-ws-phone-page={phonePage ? "" : undefined} data-ws-phone-density={phonePage ? phonePrefs.density : undefined} data-ws-phone-text={phonePage ? phonePrefs.textSize : undefined}>
      {timingMode && <output ref={timingOutput} aria-label="Workspace count timing" className="sr-only" />}
      {/* Header — title + section tabs (Prompt Studio · Files · Analytics · Settings), in every theme */}
      {tight && topSlot && createPortal(sectionSelect, topSlot)}
      {tight && <Sheet open={more} title="Workspace" onClose={() => setMore(false)}>
        <SheetRow icon={Plug} note="Your AI tools and their models" onClick={() => { setMore(false); toConnectors(); }}>Connectors</SheetRow>
        {isOwner && <div className="ws-more-row"><span><b>Auto save</b><small>New files go to Google Drive</small></span><AutoSave /></div>}
        <div className="ws-more-row"><span><b>Refresh</b><small>Load the newest prompts and results</small></span>{refreshButton}</div>
        {pushedBy}
      </Sheet>}
      {cut && !phone ? cutHead : tight ? null : <div className={`sos-ws-header flex flex-col gap-2.5 ${deck ? "deck-card px-4 py-3.5" : ""}`}>
      <div className="sos-ws-head-row flex flex-nowrap items-center gap-3 min-w-0">
        <div className="sos-ws-head-title min-w-0 flex-1 flex items-start gap-3">
          {deck && <span className="deck-badge mt-1 shrink-0">OP-Studio // {String(ep === "all" ? (current ? list.findIndex((x) => x.id === current.id) + 1 : 0) : ep).padStart(2, "0")}</span>}
          <div className="min-w-0">
            {phone && !deck ? <h1 className="sos-display tracking-[-0.02em] leading-tight min-w-0">{sectionSelect}</h1> : <h1 className={phone ? "sr-only" : "sos-display text-[22px] md:text-[26px] xl:text-[32px] font-semibold tracking-[-0.02em] leading-tight truncate"}>
              {deck ? <span className="uppercase tracking-[-0.01em]" style={{ color: "var(--sos-text-1)" }}>{current ? `${current.title.split(/[·:—-]/)[0].trim()} console` : "Studio console"}</span> : <span className="sos-gradient-text">Workspace</span>}
            </h1>}
            <p className="hidden md:block text-[13px] max-w-2xl" style={{ color: "var(--sos-text-2)" }}>{SECTION_NOTE[section]}</p>
            {tablet && pushedBy}
          </div>
        </div>
        {/* Tablet: one header row for project switching and sections. Desktop keeps its left column. */}
        <div className="sos-ws-head-navigation sos-ws-tablet-only hidden md:flex min-w-0 flex-[2] justify-center">
          <div className="sos-ws-head-projects sos-card min-w-0 max-w-full p-1 flex items-center gap-1 !rounded-[18px]">
            <button type="button" onClick={() => toConnectors()} className="shrink-0 h-10 pl-2.5 pr-3 rounded-[14px] inline-flex items-center gap-1.5 text-[12px] font-semibold" style={{ background: "var(--sos-soft-grad)", color: "var(--sos-primary)" }} aria-label="MCP connectors" title="MCP connectors">
              <Plug className="w-4 h-4" /><span className="hidden lg:inline">MCPs</span>
            </button>
            <span className="w-px h-6 mx-0.5 shrink-0" style={{ background: "var(--sos-border)" }} />
            <div className="sos-fade-x min-w-0 flex items-center gap-1 overflow-x-auto" style={{ scrollbarWidth: "none" }}>
              {list.map((p) => {
                const on = current?.id === p.id;
                return (
                  <button key={p.id} type="button" aria-pressed={tablet ? on : undefined} data-ai-target={`project:${String(p.code || "").toUpperCase()}`} onClick={() => { setProjectId(p.id); setAdding(false); }} title={`${p.title}${clientName(p.client_id) ? " · " + clientName(p.client_id) : ""}`}
                    className="relative shrink-0 h-10 min-w-10 px-2.5 rounded-[14px] inline-flex items-center justify-center text-[11px] font-bold transition-colors"
                    style={{ color: on ? "var(--sos-on-primary, #fff)" : "var(--sos-text-2)", background: on ? "transparent" : "var(--sos-surface-2)" }}>
                    {on && <ActivePill layoutId="ws-strip-project" className="!rounded-[14px]" style={{ background: "var(--sos-grad)", borderRadius: 14, boxShadow: "0 6px 16px -8px color-mix(in srgb, var(--sos-primary-fill) 80%, transparent)" }} />}
                    <span className="relative z-[1]">{p.code.slice(0, 3)}</span>
                  </button>
                );
              })}
            </div>
            <button type="button" onClick={() => setSheet(true)} className="shrink-0 w-10 h-10 rounded-[14px] grid place-items-center" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }} aria-label="Find a project" title="Find a project"><Search className="w-4 h-4" /></button>
          </div>
          {tablet && <div className="sos-ws-section-tabs sos-ws-tablet-tabs">{tabsEl}</div>}
        </div>
        <div className="sos-ws-head-actions shrink-0 ml-auto flex flex-col items-end gap-2 min-w-0">
          {tablet && current && (
            <div className="sos-ws-tablet-actions" role="group" aria-label="Workspace project actions">
              <IconAct label="New prompt" tone="primary" onClick={() => { gridRef.current?.querySelector(".sos-ws-center-pane")?.scrollTo(0, 0); setSection("studio"); setTab("prompts"); setAdding(true); }}><Plus className="w-[18px] h-[18px]" /></IconAct>
              {section === "studio" && fixAct()}
              {section === "studio" && drawerAct("script")}
              {drawerAct("claude")}
            </div>
          )}
          <div className="sos-ws-head-sync flex items-center gap-2">
            {current && section === "studio" && <div className="hidden min-[1400px]:block">{drawerAct("script")}</div>}
            {!tablet && pushedBy}
            {refresh}
          </div>
          {!tablet && wideHead && <div className="sos-ws-section-tabs min-w-0 max-w-full">{tabsEl}</div>}
        </div>
      </div>
        {!tablet && !wideHead && !(phone && !deck) && <div className="sos-ws-section-tabs min-w-0">{tabsEl}</div>}
      </div>}

      {/* Phone project actions travel with the page; only the bottom app dock stays fixed. */}
      {current && (
        <div className="sos-ws-phone-project-bar md:hidden">
          {compactBar("phone")}
        </div>
      )}
      {cutTools}
      <AnimatePresence>
        {sheet && (
          <motion.div className="fixed inset-0 z-[70] flex items-end md:items-center md:justify-center md:p-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <div className="absolute inset-0" style={{ background: "rgba(10,10,18,.45)", backdropFilter: "blur(4px)" }} onClick={() => setSheet(false)} />
            <motion.div initial={{ y: "100%" }} animate={{ y: 0 }} exit={{ y: "100%" }} transition={{ type: "spring", damping: 30, stiffness: 320 }}
              drag="y" dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: 0, bottom: 0.6 }} onDragEnd={(_, i) => { if (i.offset.y > 90 || i.velocity.y > 600) setSheet(false); }}
              className="relative w-full md:max-w-[440px] max-h-[82vh] rounded-t-[26px] md:rounded-[26px] flex flex-col" style={{ background: "var(--sos-canvas, var(--sos-surface))", boxShadow: "0 -20px 60px -20px rgba(0,0,0,.35)", paddingBottom: "env(safe-area-inset-bottom)" }}>
              <div className="pt-2.5 pb-1 grid place-items-center"><span className="w-10 h-1.5 rounded-full" style={{ background: "var(--sos-border)" }} /></div>
              <div className="px-4 pb-1 flex items-center justify-between">
                <p className="text-[16px] font-bold" style={{ color: "var(--sos-text-1)" }}>Projects</p>
                <button type="button" onClick={() => setSheet(false)} className="w-9 h-9 rounded-full grid place-items-center" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }} aria-label="Close"><X className="w-4 h-4" /></button>
              </div>
              <div className="px-2">{projectFilters}</div>
              <div className="flex-1 overflow-y-auto px-2 pb-4">{projectList("sheet")}</div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Tablet / phone: project details live in a drawer instead of a column */}
      {current && (
          <div className={`sos-ws-claude-shell ${cut ? "" : "min-[1400px]:hidden "}fixed inset-0 z-[65]`} hidden={!claudeOpen}>
            <div className="sos-ws-drawer-backdrop absolute inset-0" aria-hidden="true" onClick={() => setClaudeOpen(false)} />
            <motion.aside initial={false} animate={{ x: claudeOpen ? 0 : "100%" }} transition={{ type: "spring", stiffness: 380, damping: 38 }}
              drag="x" dragConstraints={{ left: 0, right: 0 }} dragElastic={{ left: 0, right: 0.5 }} onDragEnd={(_, i) => { if (i.offset.x > 100 || i.velocity.x > 600) setClaudeOpen(false); }}
              className="sos-ws-drawer absolute top-0 right-0 bottom-0 sos-ws-claude-drawer flex flex-col" id="sos-ws-claude-panel" aria-label="Project details" role="dialog" aria-modal="true" tabIndex={-1} {...claudeDrawer}
              style={{ background: "var(--sos-canvas, var(--sos-surface))", borderLeft: "1px solid var(--sos-border)", boxShadow: "-24px 0 60px -30px rgba(16,24,40,.45)", paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }}>
              <div className="sos-ws-claude-edge px-4 py-3 flex items-center gap-2 border-b" style={{ borderColor: "var(--sos-border)" }}>
                <span className="w-9 h-9 rounded-xl grid place-items-center shrink-0" style={{ background: "var(--sos-soft-grad)", color: "var(--sos-primary)" }}><FolderOpen className="w-[18px] h-[18px]" /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-bold uppercase tracking-wide" style={{ color: "var(--sos-text-3)" }}>{current.code}</p>
                  <p className="text-[14px] font-semibold truncate" style={{ color: "var(--sos-text-1)" }}>Project details</p>
                </div>
                <button type="button" onClick={() => setClaudeOpen(false)} data-workspace-drawer-close className="w-8 h-8 rounded-full grid place-items-center" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }} aria-label="Close"><X className="w-4 h-4" /></button>
              </div>
              <div className="sos-ws-claude-edge flex-1 min-h-0 overflow-y-auto pt-3 pb-4 sos-scroll-thin">{projectPanel("ws-fix-drawer")}</div>
            </motion.aside>
          </div>
      )}

      {current && (() => {
                  const ap = approveFor && projectAll.find((x) => x.id === approveFor.id);
                  return ap ? (
                    <ApproveToHub open={!!ap} onClose={() => setApproveFor(null)} p={ap} projectCode={current.code} episodeCount={series ? epCount : 0}
                      assets={hub.assets} gates={hub.gates} portalReady={!!current.portal_visible} initialIndex={approveFor?.index}
                      onDone={(msg, a) => {
                        hub.reload();
                        const results = a ? (ap.results || []).map((r, i) => (i === a.index && r.url === a.url ? { ...r, hub_asset_id: a.id } : r)) : undefined;
                        if (ap.status !== "approved" || results) patch(ap.id, { ...(ap.status !== "approved" ? { status: "approved" } : {}), ...(results ? { results } : {}) }); pushToast?.(msg, "success", a ? { label: "Open in Hub", onClick: () => openProject(current.id, { tab: "assets", focus: `asset:${a.id}` }) } : undefined); }} />
                  ) : null;
                })()}
      {section !== "studio" && (tablet ? (
        <div ref={gridRef} className="sos-ws-panes grid grid-cols-1">
          <div className="sos-ws-center-pane min-w-0 space-y-3" data-ws-scroll tabIndex={0} role="region" aria-label="Workspace content">
            {otherSection}
          </div>
        </div>
      ) : otherSection)}

      {/* Desktop: three columns. Tablet: a collapsible tools rail + the prompts. Phone: the prompts. */}
      {section === "studio" && <div ref={gridRef} className={cut ? "sos-ws-panes cut-panes" : "sos-ws-panes grid grid-cols-1 min-[1400px]:grid-cols-[300px_minmax(0,1fr)_310px] 2xl:grid-cols-[330px_minmax(0,1fr)_340px] gap-4 xl:gap-5 items-start"} data-cut-view={cut ? (tab === "prompts" && pPrompts.length ? view : "wide") : undefined}>
        {cut && tab === "prompts" && pPrompts.length > 0 && <CutShots shots={cutShots} groups={cutGroups} openId={cutOpen} onOpen={openShot} sort={cutSort} onSort={setCutSort} view={view} onView={setView} lead={shotRow ? filters : undefined} />}
        {/* Left — connectors + projects (desktop) */}
        {!cut && <div className="sos-ws-side-pane hidden min-[1400px]:block min-[1400px]:col-start-1 min-[1400px]:row-start-1 min-[1400px]:sticky min-[1400px]:top-4 min-[1400px]:max-h-[calc(100dvh-2rem)] min-[1400px]:overflow-y-auto sos-scroll-thin pr-0.5 space-y-4">
          <McpSummary onManage={toConnectors} active={(() => { const fp = projectAll.find((x) => x.id === focusedId); return fp ? { mcp: (fp.settings as any)?.mcp, model: (fp.settings as any)?.model } : undefined; })()} />
          <aside className="sos-card p-4">
            <button type="button" onClick={toggleList} aria-expanded={listOpen} aria-controls="sos-ws-desk-projects" className="w-full flex items-center gap-2 py-1 rounded-xl text-left" style={{ color: "var(--sos-text-3)" }}>
              <span className="flex-1 text-[10.5px] font-bold uppercase tracking-[0.12em]">Projects</span>
              <span className="text-[11px] font-semibold sos-tabular">{list.length}</span>
              <ChevronDown className="w-4 h-4 transition-transform duration-300 motion-reduce:transition-none" style={{ transform: listOpen ? "rotate(180deg)" : "none" }} aria-hidden="true" />
            </button>
            <div id="sos-ws-desk-projects">
              {listOpen && projectFilters}
              {projectList("desk")}
              {listOpen && !q.trim() && list.length > LIST_SHORT + 1 && (
                <button type="button" onClick={() => setListAll((v) => !v)} aria-expanded={listAll} className="mt-1 w-full h-9 rounded-xl text-[12.5px] font-semibold" style={{ color: "var(--sos-primary)" }}>
                  {listAll ? "Show fewer" : `Show all ${list.length} projects`}
                </button>
              )}
            </div>
          </aside>
        </div>}

        {/* Right — desktop only; on tablet / phone it opens as the Claude drawer */}
        {!cut && <div className="sos-ws-side-pane hidden min-[1400px]:block min-w-0 min-[1400px]:col-start-3 min-[1400px]:row-start-1 min-[1400px]:sticky min-[1400px]:top-4 min-[1400px]:max-h-[calc(100dvh-2rem)] min-[1400px]:overflow-y-auto sos-scroll-thin">
          {projectPanel("ws-fix")}
        </div>}

        {/* Center — the prompts */}
        <div className="sos-ws-center-pane min-w-0 space-y-3 xl:space-y-4 min-[1400px]:col-start-2 min-[1400px]:row-start-1" data-ws-scroll tabIndex={phone ? undefined : 0} role="region" aria-label="Workspace content">
          {!tablet && !cut && current && <div className="sos-ws-sticky-tools sos-ws-tablet-only hidden md:block">{compactBar("tablet")}</div>}
          {!current ? (
            <div className="sos-card p-10 text-center">
              <Sparkles className="w-8 h-8 mx-auto mb-3" style={{ color: "var(--sos-primary)" }} />
              <p className="text-[15px] font-semibold" style={{ color: "var(--sos-text-1)" }}>No live projects yet</p>
              <p className="text-[13px] mt-1" style={{ color: "var(--sos-text-2)" }}>Create a project, or ask Claude to set one up through the Studio OS connector.</p>
            </div>
          ) : (
            <AnimatePresence mode="wait">
              <motion.div key={current.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.28, ease: EASE }} className="space-y-3 xl:space-y-4">
                {!cut && !pagerRow && filters}

                <div key={`tab-${tab}`} className="sos-enter">
                {tab === "bin" ? (
                  <BinList rows={binList} onRestore={(b) => restoreBinned(b.prompt.id, b.item)}
                    onDelete={async (b) => { if (await confirmStudioDestruction("Delete this result permanently?", "Studio OS removes the file from storage unless it is still used elsewhere.", "DELETE", "Delete forever")) emptyBin([{ prompt_id: b.prompt.id, binned_at: b.item.binned_at, url: b.item.url }]); }}
                    onEmpty={async () => { if (await confirmStudioDestruction(`Empty the Bin for ${current.code}?`, `${binList.length} result${binList.length === 1 ? "" : "s"} will be removed. Files still used elsewhere are kept.`, "EMPTY " + current.code, "Empty Bin")) emptyBin(binList.map((b) => ({ prompt_id: b.prompt.id, binned_at: b.item.binned_at, url: b.item.url }))); }} />
                ) : tab === "archived" ? (
                  <ArchivedList rows={archived} onRestore={(r) => restore(r)} onDelete={deleteForever} />
                ) : tab === "media" ? (
                  <MediaTab items={library} onUpdate={updateResult} onRemove={removeResult} onGoToPrompt={goToPrompt} />
                ) : tab === "prompts" ? (
                  <div className="space-y-3">
                    <AnimatePresence initial={false}>
                      {adding && (
                        <motion.section key="new" initial={{ opacity: 0, y: -10, height: 0 }} animate={{ opacity: 1, y: 0, height: "auto" }} exit={{ opacity: 0, y: -8, height: 0 }} transition={{ duration: 0.3, ease: EASE }} className="overflow-hidden">
                          <PromptComposer heading="New prompt" saveLabel="Add prompt" codeLabel={`${current.code}-P${allForProject.length + 1}`} onCancel={() => setAdding(false)} onSave={create} library={projectLibrary} initial={composerDefaults(deckPrefs)} kindDefaults={composerKindDefaults(deckPrefs)} />
                        </motion.section>
                      )}
                    </AnimatePresence>
                    {loading && !prompts.length ? (
                      <div className="grid gap-3">{[0, 1, 2].map((i) => <div key={i} className="sos-card h-36 animate-pulse" style={{ opacity: 0.6 }} />)}</div>
                    ) : pPrompts.length === 0 && !adding && allForProject.length > 0 ? (
                      <div className="sos-card p-8 text-center">
                        <p className="text-[14px] font-semibold" style={{ color: "var(--sos-text-1)" }}>No prompts match these filters</p>
                        <button type="button" onClick={() => { setKind("all"); setCat("all"); setTagF(""); }} className="mt-2 text-[12.5px] font-semibold" style={{ color: "var(--sos-primary)" }}>Clear filters</button>
                      </div>
                    ) : pPrompts.length === 0 && !adding ? (
                      <div className="sos-card p-10 text-center">
                        <div className="w-14 h-14 rounded-2xl mx-auto grid place-items-center mb-3 sos-pop" style={{ background: "var(--sos-violet-soft)", color: "var(--sos-primary)" }}><Sparkles className="w-6 h-6" /></div>
                        <p className="text-[15px] font-semibold" style={{ color: "var(--sos-text-1)" }}>No prompts for {current.code} yet</p>
                        <p className="text-[13px] mt-1 mb-4" style={{ color: "var(--sos-text-2)" }}>Write one here, or have Claude add them through the Studio OS connector.</p>
                        <button type="button" onClick={() => setAdding(true)} className="sos-jelly inline-flex items-center gap-1.5 h-10 px-4 text-[13px]"><Plus className="w-4 h-4" /> Write a prompt</button>
                      </div>
                    ) : restoreRef.current && restoreRef.current.pid === current.id ? (
                      <PromptSkeleton />
                    ) : (
                      <GenTypical.Provider value={typicalOf}><PromptPager
                        prompts={pPrompts} view={view} setView={setView} page={page} dir={dir}
                        order={cut ? visibleOrder(cutGroups, cutSort) : undefined} lead={pagerRow ? filters : undefined} bare={cut} sheet={cut ? <CutSheet shots={cutShots} groups={cutGroups} sort={cutSort} openId={cutOpen} onOpen={openShot} /> : undefined}
                        go={(n, d) => startTransition(() => { setDir(d ?? (n > page ? 1 : -1)); setPage(n); })}
                        render={(p) => <PromptCard key={p.id} p={p} index={0} onLocal={(c) => setPrompts((ps) => ps.map((x) => (x.id === p.id ? { ...x, ...c } : x)))} onFix={() => openFix(p.id)} copied={copied} copy={copy} onPatch={(c) => patch(p.id, c)} onArchive={() => archive(p.id)} library={projectLibrary} onUpdateResult={updateResult} onRemoveResult={removeResult}
                          episodes={series ? epCount : 0} beats={scriptBeats} scriptVersion={sc.script?.version || 0} onShowBeat={(id) => { setFocusBeat(id); setClaudeOpen(false); setScriptOpen(true); }} hubAssets={hub.assets.filter((a) => a.source_prompt_id === p.id)} onApprove={(index?: number) => setApproveFor({ id: p.id, index })} onOpenHub={(a) => openProject(current.id, { tab: "assets", focus: `asset:${a.id}` })} />}
                      /></GenTypical.Provider>
                    )}
                  </div>
                ) : (
                  <section className="sos-card overflow-hidden">
                    {pTasks.length === 0 ? (
                      <div className="p-10 text-center">
                        <div className="w-12 h-12 rounded-2xl mx-auto grid place-items-center mb-3 sos-pop" style={{ background: "var(--sos-ok-bg)", color: "var(--sos-ok-text)" }}><Check className="w-5 h-5" /></div>
                        <p className="text-[14px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Nothing pending on {current.code}</p>
                      </div>
                    ) : (
                      <ul className="divide-y sos-stagger" style={{ borderColor: "var(--sos-border)" }}>
                        {pTasks.map((t: StudioTask) => {
                          const d = dueLabel(t.due_date);
                          const pr = PRIORITY[t.priority] || PRIORITY.normal;
                          return (
                            <li key={t.id} className="sos-row flex items-center gap-3 px-4 md:px-5 py-3" style={{ borderColor: "var(--sos-border)" }}>
                              <motion.button type="button" whileTap={{ scale: 0.85 }} transition={JELLY} onClick={() => { toggleTaskDone(t.id); pushToast?.(`${t.key} done`, "success"); }}
                                className="w-6 h-6 rounded-full border-2 grid place-items-center shrink-0 transition-colors hover:bg-[var(--sos-ok-bg)]" style={{ borderColor: "var(--sos-border)" }} aria-label={`Mark ${t.key} done`}>
                                <Check className="w-3.5 h-3.5 opacity-0 hover:opacity-100" style={{ color: "var(--sos-ok-text)" }} />
                              </motion.button>
                              <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: pr.color }} title={pr.label} />
                              <div className="min-w-0 flex-1">
                                <p className="text-[13.5px] font-medium truncate" style={{ color: "var(--sos-text-1)" }}>{t.title}</p>
                                <p className="text-[11.5px]" style={{ color: "var(--sos-text-3)" }}>{t.key} · {t.status.replace(/_/g, " ")}</p>
                              </div>
                              {d && <Chip bg={d.late ? "var(--sos-danger-bg)" : d.soon ? "var(--sos-warn-bg)" : "var(--sos-surface-2)"} fg={d.late ? "var(--sos-danger-text)" : d.soon ? "var(--sos-warn-text)" : "var(--sos-text-2)"}>{d.text}</Chip>}
                              <button type="button" onClick={() => openProject(current.id, { focus: t.id } as any)} className="sos-row-chevron p-1.5 rounded-full" style={{ color: "var(--sos-text-3)" }} aria-label="Open task"><ArrowUpRight className="w-4 h-4" /></button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </section>
                )}
                </div>
                {!isOwner && <p className="text-[11.5px]" style={{ color: "var(--sos-text-3)" }}>You see prompts for projects you're on.</p>}
              </motion.div>
            </AnimatePresence>
          )}
        </div>
      </div>}
      {current && (
        <>
          <ScriptPanel open={scriptOpen && section === "studio"} onClose={() => setScriptOpen(false)} projectId={current.id} projectCode={current.code} episode={scriptEp} series={series}
            script={sc.script} loading={sc.loading} onChanged={(s) => sc.setScript(s)}
            prompts={projectAll.filter(inEp).map((p) => ({ id: p.id, code: p.code, title: p.title, script_beat: p.script_beat, script_version: p.script_version, status: p.status, kind: p.kind, tags: p.tags, prompt: p.prompt }))}
            onLink={(m) => { for (const [id, b] of Object.entries(m) as [string, string][]) patch(id, { script_beat: b, script_version: sc.script?.version || null }); }}
            beatFilter={beatFilter} onBeatFilter={(id) => { setBeatFilter(id); if (id) setTab("prompts"); }}
            onGoToPrompt={(id) => { setTab("prompts"); focusPrompt(id); setTimeout(() => document.getElementById(`prompt-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 80); }}
            focusBeat={focusBeat} focusPage={focusPage} toast={(m, k) => pushToast?.(m, k === "error" ? "warn" : "success")} />
        </>
      )}
    </div>
    </PremiereProject>
  );
};

/* ---------- MCP connectors summary (managing them lives in Settings) ---------- */
const McpSummary: React.FC<{ onManage: () => void; active?: { mcp?: string | null; model?: string | null } }> = ({ onManage, active }) => {
  const { servers, loaded } = useMcpCatalog(false);
  const countBudget = useWorkspaceCountBudget();
  const { balances, refresh } = useMcpBalances(servers.map((x) => x.id));
  const [open, setOpen] = useState(() => { try { return localStorage.getItem("sos-ws-mcp-open") !== "0"; } catch { return true; } });
  const toggle = () => setOpen((o) => { try { localStorage.setItem("sos-ws-mcp-open", o ? "0" : "1"); } catch { /* */ } return !o; });
  const key = String(active?.mcp || "").toLowerCase();
  const cur = key ? servers.find((x) => x.id.toLowerCase() === key || x.name.toLowerCase() === key || x.name.toLowerCase().replace(/\s+/g, "") === key.replace(/[\s_-]+/g, "")) : undefined;
  const credit = (id: string) => {
    const balance = balances[id];
    return <WorkspaceCount value={balance ? balance.balance == null ? "–" : fmtCredits(balance.balance) : null} pending={countBudget} width="7ch" />;
  };
  const spent = (id: string) => { const n = balances[id]?.spent; return n != null && n > 0 ? <span className="shrink-0 text-[10.5px] sos-tabular" style={{ color: "var(--sos-text-3)" }} title={`Credits spent on ${servers.find((x) => x.id === id)?.name || "this MCP"} this month`}>−{fmtCredits(n)} mo</span> : null; };
  return (
    <aside data-ai-target="mcp" className="sos-card deck-card p-3.5">
      <button type="button" onClick={toggle} aria-expanded={open} className="w-full flex items-center justify-between gap-2 text-left">
        <p className="text-[10.5px] font-bold uppercase tracking-[0.12em] deck-mono" style={{ color: "var(--sos-text-3)" }}>MCP connectors</p>
        <span className="flex items-center gap-1.5">
          <span className="deck-chip g"><WorkspaceCount value={loaded ? `${servers.length} live` : null} pending={countBudget} width="5ch" /></span>
          <ChevronDown className="w-4 h-4 transition-transform" style={{ color: "var(--sos-text-3)", transform: open ? "rotate(180deg)" : "none" }} />
        </span>
      </button>
      {cur && (
        <div className="mt-2.5 rounded-xl px-2.5 py-2 flex items-center gap-2" style={{ background: "var(--sos-ok-bg)" }} title={`The prompt you're on uses ${cur.name}${active?.model && active.model !== "any" ? ` · ${modelName(String(active.model))}` : ""}`}>
          <span className="w-1.5 h-1.5 rounded-full shrink-0 sos-live-dot" />
          <span className="min-w-0 flex-1">
            <span className="block text-[12.5px] font-semibold truncate deck-mono" style={{ color: "var(--sos-ok-text)" }}>{cur.name}</span>
            {active?.model && active.model !== "any" && <span className="block text-[11px] truncate" style={{ color: "var(--sos-text-2)" }}>{modelName(String(active.model))}</span>}
          </span>
          <button type="button" onClick={() => refresh(cur.id)} className="shrink-0 inline-flex items-center gap-1 text-[12px] font-bold sos-tabular" style={{ color: "var(--sos-ok-text)" }} title="Credits left · tap to refresh"><Coins className="w-3.5 h-3.5" />{credit(cur.id)}</button>
          {spent(cur.id)}
        </div>
      )}
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.22, ease: EASE }} className="overflow-hidden">
            <div className="mt-2 space-y-0.5">
              {!loaded && [0, 1, 2].map((i) => <span key={i} className="sos-skel-row" style={{ height: 22, margin: "4px 4px 8px", width: `${82 - i * 12}%` }} aria-hidden />)}
              {loaded && servers.length === 0 && <p className="text-[12px] sos-enter" style={{ color: "var(--sos-text-3)" }}>No generation MCPs connected.</p>}
              {loaded && <div className="space-y-0.5">{servers.map((s) => (
                <div key={s.id} className="flex items-center gap-2 text-[12.5px] px-1 py-1 rounded-lg" style={cur?.id === s.id ? { background: "var(--sos-surface-2)" } : undefined}>
                  <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: "var(--sos-ok-text)", boxShadow: "0 0 8px var(--sos-ok-text)" }} />
                  <span className="truncate deck-mono flex-1 min-w-0" style={{ color: "var(--sos-text-1)" }}>{s.name}</span>
                  {spent(s.id)}
                  <button type="button" onClick={() => refresh(s.id)} className="shrink-0 inline-flex items-center gap-1 text-[11.5px] font-semibold sos-tabular" style={{ color: "var(--sos-text-2)" }} title={balances[s.id]?.balance != null ? `Credits left on ${s.name} · tap to refresh` : `${s.name} doesn't report a balance`}><Coins className="w-3 h-3" />{credit(s.id)}</button>
                </div>
              ))}</div>}
            </div>
            <button type="button" onClick={onManage} className="deck-btn w-full mt-2.5 !h-9"><Plug className="w-4 h-4" /> Manage in Settings</button>
          </motion.div>
        )}
      </AnimatePresence>
    </aside>
  );
};

/* ---------- pager: one prompt per page, or a compact list ---------- */
/** ?result= : the result on stage, restored on reload for the prompt named in the URL. */
const urlResultFor = (promptId: string): number | null => {
  try { const q = new URLSearchParams(window.location.search); const r = q.get("result"); return q.get("prompt") === promptId && r != null && /^\d+$/.test(r) ? Number(r) : null; } catch { return null; }
};
const writeUrlResult = (promptId: string, index: number) => {
  try {
    const u = new URL(window.location.href);
    if (u.searchParams.get("prompt") !== promptId || u.searchParams.get("result") === String(index)) return;
    u.searchParams.set("result", String(index));
    window.history.replaceState(window.history.state, "", u.pathname + u.search + u.hash);
  } catch { /* */ }
};

/** Shown while a reload restores the open prompt: same footprint as the card (header, badges, stage), no actions. */
const PromptSkeleton: React.FC = () => (
  <div className="sos-card sos-ws-prompt-card p-4 md:p-5" aria-busy="true" aria-label="Opening prompt">
    <div className="flex items-center gap-2 h-8">
      {[56, 64, 88, 72].map((w, i) => <span key={i} className="h-6 rounded-full sos-shimmer" style={{ width: w, background: "var(--sos-surface-2)" }} />)}
      <span className="ml-auto flex gap-2">{[0, 1, 2].map((i) => <span key={i} className="w-9 h-9 rounded-full sos-shimmer" style={{ background: "var(--sos-surface-2)" }} />)}</span>
    </div>
    <div className="mt-3 rounded-2xl sos-shimmer" style={{ aspectRatio: "16 / 9", maxHeight: "min(560px, 70vh)", background: "var(--sos-surface-2)" }} />
    <div className="mt-3 space-y-2">{[92, 78, 64].map((w, i) => <span key={i} className="block h-3 rounded-full sos-shimmer" style={{ width: `${w}%`, background: "var(--sos-surface-2)" }} />)}</div>
  </div>
);

const PromptPager: React.FC<{
  prompts: PromptRow[]; view: "pages" | "list"; setView: (v: "pages" | "list") => void; page: number; dir: number;
  go: (n: number, d?: number) => void; render: (p: PromptRow) => React.ReactNode;
  /** Light Table: its own shot list replaces the bar, its sheet replaces the list, and keys follow the order on screen. */
  bare?: boolean; lead?: React.ReactNode; order?: number[]; sheet?: React.ReactNode;
}> = ({ prompts, view, setView, page, dir, go, render, bare, lead, order, sheet }) => {
  const reduce = useReducedMotion();
  const touch = useCoarsePointer();
  // Swipe between prompts starts only from "plain" parts of the card. Text being edited, scroll areas (diffs, the
  // reference row) and form controls keep their own native touch scrolling — the pager must not capture them.
  const dragControls = useDragControls();
  const startSwipe = (e: React.PointerEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest('[data-no-swipe], button, a, textarea, input, select, [contenteditable="true"], .overflow-x-auto, .overflow-y-auto, .overflow-auto')) return;
    dragControls.start(e);
  };
  const strip = React.useRef<HTMLDivElement>(null);
  const n = prompts.length;
  const cur = prompts[Math.min(page, n - 1)];
  const step = (d: 1 | -1) => {
    const to = order ? order[order.indexOf(page) + d] : page + d;
    if (to != null && to >= 0 && to < n) go(to, d);
  };
  const statusLegendId = React.useId();
  const statusLegend = "Prompt status: Draft is a hollow ring. Ready is an olive dot. Generated is an amber diamond. Approved is a teal dot.";
  const nextGenerated = nextGeneratedIndex<PromptRow>(prompts, page, (p) => shownStatus(p as any) === "generated" && Boolean(p.results?.some((r) => r.url)));
  useEffect(() => {
    if (view !== "pages") return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (e.key === "ArrowRight") step(1);
      if (e.key === "ArrowLeft") step(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view, page, n, go, order]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const el = strip.current;
      const selected = el?.querySelector<HTMLElement>(`[data-i="${page}"]`);
      if (!el || !selected) return;
      revealWorkspaceChip(el, selected, Boolean(reduce));
    });
    return () => cancelAnimationFrame(frame);
  }, [page, cur?.id, reduce]);

  const Arrow: React.FC<{ d: -1 | 1 }> = ({ d }) => {
    const disabled = d < 0 ? page <= 0 : page >= n - 1;
    return (
      <motion.button type="button" disabled={disabled} whileTap={disabled ? undefined : { scale: 0.88 }} transition={JELLY} onClick={() => go(page + d, d)}
        className={`w-10 h-10 rounded-full grid place-items-center shrink-0 transition-opacity disabled:opacity-30 ${disabled ? "" : "sos-jelly sos-jelly-ghost"}`}
        style={disabled ? { background: "var(--sos-surface-2)", color: "var(--sos-text-3)" } : undefined} aria-label={d < 0 ? "Previous prompt" : "Next prompt"}>
        {d < 0 ? <ChevronLeft className="w-5 h-5" /> : <ChevronRight className="w-5 h-5" />}
      </motion.button>
    );
  };

  return (
    <div className="space-y-3">
      {!bare && <div className="sos-card sos-ws-pager flex items-center">
        {lead}{view === "pages" && !lead && <Arrow d={-1} />}
        <span id={statusLegendId} className="sr-only">{statusLegend}</span>
        <div ref={strip} className="sos-fade-x sos-ws-pager-strip flex-1 min-w-0 flex gap-1 overflow-x-auto px-1 py-0.5" role="group" aria-label="Prompts" aria-describedby={statusLegendId} style={{ scrollbarWidth: "none" }}>
          {prompts.map((p, i) => {
            const active = view === "pages" && i === page;
            const status = shownStatus(p as any);
            const meta = statusView(status);
            return (
              <button key={p.id} data-i={i} type="button" onClick={() => { setView("pages"); go(i); }} title={`${p.title} · ${meta.label}`} aria-label={`${p.code}: ${p.title}, ${meta.label}`}
                className="sos-ws-page-chip relative shrink-0 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5" aria-current={active ? "page" : undefined} style={{ color: active ? "var(--sos-on-primary, #fff)" : "var(--sos-text-2)" }}>
                {active && <span aria-hidden className="sos-ws-page-highlight pointer-events-none absolute inset-0 rounded-full sos-workspace-chip-reveal" style={{ backgroundColor: "var(--sos-primary-fill)" }} />}
                <span aria-hidden="true" className="sos-ws-page-state relative z-[1]" data-status={status} style={{ color: meta.fg }}>
                  <span className="sos-ws-page-state-dot" />
                </span>
                <span className="relative z-[1] sos-tabular sos-ws-prompt-number">{p.code.split("-").pop()}</span>
                <span className="relative z-[1] sos-ws-chip-title truncate font-medium hidden md:inline">{p.title}</span>
              </button>
            );
          })}
        </div>
        {view === "pages" && <button type="button" className="sos-ws-pager-count text-[12px] font-semibold sos-tabular whitespace-nowrap px-1"
          disabled={nextGenerated < 0} onClick={() => { if (nextGenerated >= 0) go(nextGenerated, nextGenerated > page ? 1 : -1); }}
          aria-label={`Prompt ${Math.min(page + 1, n)} of ${n}. ${nextGenerated >= 0 ? "Jump to next Generated prompt: " + prompts[nextGenerated].code : "No other Generated prompts in this view"}`}
          title={`${nextGenerated >= 0 ? "Jump to next Generated prompt" : "No other Generated prompts in this view"}. ${statusLegend}`}>
          {Math.min(page + 1, n)} / {n}
        </button>}
        {view === "pages" && !lead && <Arrow d={1} />}
        {lead ? <button type="button" className="ws-view-one" onClick={() => setView(view === "pages" ? "list" : "pages")} aria-label={view === "pages" ? "Show all shots as a list" : "Show one shot at a time"}>{view === "pages" ? <LayoutList aria-hidden /> : <SquareStack aria-hidden />}</button> :
        <div className="inline-flex p-1 rounded-full gap-0.5 shrink-0" style={{ background: "var(--sos-surface-2)" }}>
          {([["pages", <SquareStack key="p" className="w-4 h-4" />, "One per page"], ["list", <LayoutList key="l" className="w-4 h-4" />, "Compact list"]] as const).map(([id, icon, label]) => (
            <button key={id} type="button" onClick={() => setView(id)} className="relative w-8 h-8 rounded-full grid place-items-center" style={{ color: view === id ? "var(--sos-text-1)" : "var(--sos-text-3)" }} aria-label={label} title={label}>
              {view === id && <ActivePill layoutId="ws-view-pill" style={{ background: "var(--sos-surface)", boxShadow: "0 2px 8px -3px rgba(16,24,40,.25)" }} />}
              <span className="relative z-[1]">{icon}</span>
            </button>
          ))}
        </div>}
      </div>}

      {view === "pages" && cur ? (
        <div className="relative">
          {/* Mount only the active card. An exiting card can keep media decoders and layout effects alive. */}
            <motion.div key={cur.id}
              initial={reduce ? false : { x: dir * 14 }}
              animate={{ x: 0 }}
              transition={{ duration: reduce ? 0 : 0.32, ease: [0.22, 1, 0.36, 1] }}
              style={bare ? { touchAction: "pan-y pinch-zoom" } : undefined} /* sideways fingers are ours, not the browser's */
              drag={reduce || !touch ? false : "x"} dragListener={false} dragControls={dragControls} onPointerDown={startSwipe} dragDirectionLock
              dragConstraints={{ left: 0, right: 0 }} dragElastic={0.12} dragSnapToOrigin
              onDragEnd={(_, info) => { if (info.offset.x < -90) step(1); else if (info.offset.x > 90) step(-1); }}>
              {render(cur)}
            </motion.div>
          {n > 1 && !bare && <p className="sos-ws-keys-hint mt-2 text-center text-[11.5px]" style={{ color: "var(--sos-text-3)" }}>← → keys or swipe to move between prompts</p>}
        </div>
      ) : sheet ? sheet : (
        <div className="sos-card overflow-hidden">
          <ul className="sos-ws-prompt-list divide-y max-h-[62vh] overflow-y-auto" style={{ borderColor: "var(--sos-border)" }}>
            {prompts.map((p, i) => (
              <li key={p.id} style={{ borderColor: "var(--sos-border)" }}>
                <button type="button" onClick={() => { setView("pages"); go(i); }} className="sos-row w-full text-left flex items-center gap-3 px-4 py-3">
                  <span className="w-8 h-8 rounded-lg grid place-items-center shrink-0" style={p.kind === "video" ? { background: "var(--sos-violet-soft)", color: "var(--sos-primary)" } : { background: "#FFF2E2", color: "#C2410C" }}>
                    {p.kind === "video" ? <Film className="w-4 h-4" /> : <ImageIcon className="w-4 h-4" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2"><span className="text-[13.5px] font-semibold truncate" style={{ color: "var(--sos-text-1)" }}>{p.title}</span><span className="text-[11px] font-semibold sos-tabular" style={{ color: "var(--sos-text-3)" }}>{p.code}</span></span>
                    <span className="block text-[12px] truncate" style={{ color: "var(--sos-text-3)" }}>{p.prompt}</span>
                  </span>
                  {(p.references || []).length > 0 && <span className="text-[11px] font-semibold sos-tabular" style={{ color: "var(--sos-text-3)" }}>{p.references.length} refs</span>}
                  <Chip bg={statusView(shownStatus(p as any)).bg} fg={statusView(shownStatus(p as any)).fg}>{statusView(shownStatus(p as any)).label}</Chip>
                  <ChevronRight className="sos-row-chevron w-4 h-4 shrink-0" style={{ color: "var(--sos-text-3)" }} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

/** Height-animated reveal: measures its content and springs between a clamp and full height (no layout scaling). */
const Collapsible: React.FC<{ open: boolean; collapsedHeight: number; children: React.ReactNode }> = ({ open, collapsedHeight, children }) => {
  const inner = React.useRef<HTMLDivElement>(null);
  const [full, setFull] = useState<number | null>(null);
  React.useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setFull(el.scrollHeight));
    ro.observe(el);
    setFull(el.scrollHeight);
    return () => ro.disconnect();
  }, []);
  const clamp = full != null && full > collapsedHeight + 4;
  const h = !clamp ? "auto" : open ? full! : collapsedHeight;
  return (
    <motion.div initial={false} animate={{ height: h }} transition={{ type: "spring", stiffness: 260, damping: 32, mass: 0.8 }}
      data-open={open ? "true" : "false"} className="sos-ws-text-reveal relative overflow-hidden" style={!open && clamp ? { WebkitMaskImage: "linear-gradient(#000 62%, transparent)", maskImage: "linear-gradient(#000 62%, transparent)" } : undefined}>
      <div ref={inner}>{children}</div>
    </motion.div>
  );
};

/* ---------- prompt card ---------- */
const PromptCard: React.FC<{
  p: PromptRow; index: number; copied: string | null; copy: (k: string, t: string) => void;
  onPatch: (c: Partial<PromptRow>) => void | Promise<boolean>; onArchive: () => void; onFix?: () => void;
  library: LibItem[]; onUpdateResult: (it: LibItem, c: Partial<MediaResult>) => void; onRemoveResult: (it: LibItem) => void;
  episodes?: number; hubAssets?: HubAsset[]; onApprove?: (index?: number) => void; onOpenHub?: (a: HubAsset) => void;
  beats?: import("../scripts/parseScript").ScriptBeat[]; scriptVersion?: number; onShowBeat?: (id: string) => void;
  onLocal?: (c: Partial<PromptRow>) => void;
}> = ({ p, index, copied, copy, onPatch, onArchive, onFix, library, onUpdateResult, onRemoveResult, episodes = 0, hubAssets = [], onApprove, onOpenHub, beats = [], scriptVersion = 0, onShowBeat, onLocal }) => {
  const uid = useAuthUid();
  const cut = isMatte(useTheme().theme);
  /* ---- the prompt, edited in place. Every keystroke is kept as a draft on this device; finishing (Done, pressing
     anywhere else, opening another prompt) saves once, and the database records that as the studio's own revision. ---- */
  const [words, setWords] = useState<Words | null>(null);
  const [wordsBase, setWordsBase] = useState<Words>({ prompt: "", negative: "" }); // the saved text these edits started from
  const [wordsAt, setWordsAt] = useState<string | null>(null); // set when a draft was restored
  const pendingSave = React.useRef<Promise<boolean | void>>(Promise.resolve());
  const track = (r: void | Promise<boolean>) => { const run = Promise.resolve(r); pendingSave.current = run; return run; };
  const checked = React.useRef(false);
  useEffect(() => {
    if (!uid || checked.current) return;
    checked.current = true;
    const d = readDraft<ComposerValue>(uid, p.project_id, p.id);
    if (!d) return;
    let was: any[] = []; try { was = JSON.parse(d.base || "[]"); } catch { /* unreadable base: treat as changed */ }
    const base = { prompt: String(was[3] ?? p.prompt), negative: String(was[4] ?? "") };
    if (d.v.prompt === base.prompt && (d.v.negative || "") === base.negative) return;
    if (d.v.prompt === p.prompt && (d.v.negative || "") === (p.negative || "")) return clearDraft(uid, p.id);
    setWords({ prompt: d.v.prompt, negative: d.v.negative || "" }); setWordsBase(base); setWordsAt(d.at); setExpanded(true);
  }, [uid, p.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const wordsDirty = !!words && (words.prompt.trim() !== p.prompt.trim() || words.negative.trim() !== (p.negative || "").trim());
  const wordsClash = wordsDirty && (wordsBase.prompt !== p.prompt || wordsBase.negative !== (p.negative || ""));
  const changeWords = (w: Words, from: Words = wordsBase) => {
    setWords(w);
    if (uid) writeDraft(uid, p.project_id, p.id, { ...toComposer(p), ...w }, snapOf({ ...toComposer(p), ...from }));
  };
  const openWords = () => { const w = { prompt: p.prompt, negative: p.negative || "" }; setWords(w); setWordsBase(w); setWordsAt(null); setExpanded(true); };
  const dropWords = () => { if (uid) clearDraft(uid, p.id); setWords(null); setWordsAt(null); };
  /** Finish editing. Returns false when it has to stay open (empty, or the prompt changed elsewhere meanwhile). */
  const finishWords = (force = false) => {
    if (!words) return true;
    if (!wordsDirty) { dropWords(); return true; }
    if (!words.prompt.trim() || (wordsClash && !force)) return false;
    const kept = words;
    setWords(null); setWordsAt(null);
    void track(onPatch({ prompt: kept.prompt.trim(), negative: kept.negative.trim() || null } as Partial<PromptRow>) as any).then((ok) => {
      if (ok !== false) { if (uid) clearDraft(uid, p.id); pushToast?.(`${p.code} saved as your revision`, "success"); }
      else { setWords(kept); setExpanded(true); } // couldn't save: the text comes back, and its draft is still there
    });
    return true;
  };
  const finishRef = React.useRef(finishWords);
  finishRef.current = finishWords;
  const editingWords = !!words;
  useEffect(() => {
    if (!editingWords) return;
    const own = '[data-ai-editor="inline"], [data-ai-refs], [data-words-toggle], [role="dialog"], [role="alertdialog"], dialog, .sos-mpick';
    // A click, not a touch: scrolling the page to read something doesn't end the edit.
    const away = (e: Event) => { const t = e.target as Element | null; if (t?.isConnected && !t.closest?.(own)) finishRef.current(); };
    document.addEventListener("click", away, true);
    return () => document.removeEventListener("click", away, true);
  }, [editingWords]);
  useEffect(() => () => { finishRef.current(); }, []);
  const [shown, setShown] = useState<{ text: string; negative?: string | null } | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [currentVersion, setCurrentVersion] = useState<number | undefined>(undefined);
  const [currentSource, setCurrentSource] = useState<string | null | undefined>(undefined);
  const [previewVer, setPreviewVer] = useState<{ version: number; source: string | null } | null>(null);
  const previewLatch = React.useRef(false);
  const restoreLatch = React.useRef(false);
  const [restoringVersion, setRestoringVersion] = useState(false);
  const blocked = Boolean(previewVer || restoringVersion);
  const canGenerate = useCallback(() => !previewLatch.current && !restoreLatch.current, []);
  const showVersion = useCallback((text: string | null, negative?: string | null, selection?: { version: number; source: string | null }) => {
    previewLatch.current = Boolean(selection);
    setPreviewVer(selection ?? null);
    setShown(text != null ? { text, negative } : null);
  }, []);
  const { pushToast } = useStudioOS() as any;
  const onCurrentVersion = useCallback((v: number | undefined, src?: string | null) => { setCurrentVersion(v); setCurrentSource(src); }, []);
  const revisionHistory = React.useRef<HTMLDivElement>(null);
  const historyId = React.useId();
  const previewHintId = React.useId();
  const stickerLabel = previewVer ? `Preview: ${revisionLabel(previewVer.source, previewVer.version)}` : currentVersion ? revisionLabel(currentSource ?? p.revised_by, currentVersion) : `${actorName(p.revised_by || p.source)} revision`;
  const [addUrl, setAddUrl] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [adding, setAdding] = useState<string | null>(null); // what's happening while a result is added
  const [addErr, setAddErr] = useState<string | null>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const [gen, setGenRaw] = useState<Generation | null>(p.generation || null);
  // Statuses arrive from three places (the poll, realtime, the list re-sync) and can land out of order.
  // Keep only newer news about this run, and nothing about the previous run once a new one has started.
  const prevRun = React.useRef<Generation | null>(null);
  const take = useCallback((g: Generation | null | undefined) => {
    if (!g) return;
    setGenRaw((cur) => (acceptGen(cur, g, prevRun.current) ? g : cur));
  }, []);
  useEffect(() => { take(p.generation); }, [p.generation?.updated_at, p.generation?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const live = !!gen && ["submitting", "queued", "processing", "finalizing"].includes(gen.status);
  const onAnswer = React.useRef<(r: GenAnswer) => void>(() => {});
  onAnswer.current = (r) => {
    // An answer about the run before this one says nothing about the new run or its files.
    if (r.generation && acceptGen(gen, r.generation, prevRun.current) && r.generation.status === "completed" && r.results?.length)
      onLocal?.({ results: r.results as any, generation: r.generation, status: p.status === "approved" ? "approved" : "generated" }); // show finished files at once, not on the next list sync
    take(r.generation);
  };
  const checkStatus = async () => { try { const r = await checkGen(p.id); if (!live) onAnswer.current(r); } catch { /* leave as is */ } };
  // A submit marked failed only because the job id came back in prose: fetch its real status (free) instead of re-generating.
  useEffect(() => { if (gen && isRecoverable(gen)) checkStatus(); }, [gen?.status, gen?.error]); // eslint-disable-line react-hooks/exhaustive-deps
  // Credits move when a job finishes — re-read that MCP's balance so every chip is current.
  useEffect(() => { if (gen?.server_id && (gen.status === "completed" || gen.status === "failed")) refreshBalance(gen.server_id); }, [gen?.status, gen?.server_id]);
  useEffect(() => (live ? watchGen(p.id, (r) => onAnswer.current(r)) : undefined), [live, p.id]);
  const start = async (kiryu?: { conversation_id: string; max_credits: number }, fuser?: { fuser_plan: string; max_credits: number }) => {
    if (!canGenerate()) return;
    prevRun.current = gen || p.generation || null;
    setGenRaw({ server_id: gen?.server_id || "", server: gen?.server || "", params: gen?.params, status: "submitting", started_at: new Date().toISOString(), previews: [], percent: 0, percent_live: false });
    try {
      if (await pendingSave.current === false) throw new Error("Your last change couldn't be saved, so nothing was started. Try again.");
      if (kiryu) await studioApi("/api/studio-os/prompts/kiryu", { body: { prompt_id: p.id, action: "run", ...kiryu } });
      else await studioApi("/api/studio-os/prompts/generate", { body: { prompt_id: p.id, ...fuser } });
      setGenRaw((g) => (g && g.status === "submitting" ? { ...g, status: "queued" } : g));
      window.dispatchEvent(new Event("sos:gen-started"));
    } catch (e: any) {
      setGenRaw((g) => (g?.status === "cancelled" ? g : { ...(g as Generation), status: "failed", error: e.message || "Couldn't start generation" }));
    }
  };
  const setGen = setGenRaw;
  // Cancelled, reset or brought back: the answer replaces what is on screen, on this card and in the list.
  const settle = (r: { generation: any; results?: any[] }) => {
    if (r.generation?.status === "completed") { onAnswer.current(r); pushToast?.(`${p.code} had just finished, so it was kept`, "success"); return; }
    setGenRaw(r.generation || null);
    onLocal?.({ generation: r.generation || null, status: isGenLive(r.generation) ? "generating" : p.status === "generating" ? (p.results?.length ? "generated" : "ready") : p.status } as any);
    if (r.generation?.status === "cancelled") pushToast?.(`${p.code} is ready to generate again`, "success");
  };
  const stopFailed = (text: string) => pushToast?.(text, "warn");
  const bringBack = async () => { try { settle(await askGen(p.id, true)); window.dispatchEvent(new Event("sos:gen-started")); } catch (e: any) { stopFailed(e.message); } };
  const long = p.prompt.length + (p.negative?.length || 0) > 320;
  const tool = p.tool !== "any" ? TOOLS[p.tool] : null;
  const results = p.results || [];

  const addResult = (url: string, note?: string) => {
    onPatch({ results: [...results, { url, at: new Date().toISOString(), ...(note ? { note } : {}) }].slice(-24), status: p.status === "approved" ? "approved" : "generated" });
    setAddUrl(""); setShowAdd(false); setAddErr(null);
  };
  // Direct file links are kept as they are; share pages (Google Flow, viewers…) are opened on the server,
  // their image or video is found and copied into Studio OS storage so it shows and keeps working.
  const saveUrl = async () => {
    const u = addUrl.trim();
    if (!/^https:\/\//i.test(u) || adding) return;
    const direct = /\.(png|jpe?g|webp|gif|avif|mp4|mov|webm)(\?|#|$)/i.test(new URL(u).pathname) && !/(^|\.)flow\.google\.com$/i.test(new URL(u).hostname);
    if (direct) return addResult(u);
    setAdding("Fetching the image from that link…"); setAddErr(null);
    try {
      const r = await studioApi<{ url: string; kind: string; from_page: boolean }>("/api/studio-os/media/resolve", { body: { url: u, project_id: p.project_id } });
      addResult(r.url, /flow\.google\.com/i.test(u) ? "Google Flow" : undefined);
    } catch (e: any) {
      setAddErr(e.message || "Couldn't read that link.");
    } finally { setAdding(null); }
  };
  const uploadFile = async (file: File | undefined) => {
    if (!file || !supabase) return;
    const video = file.type.startsWith("video/");
    if (!video && !file.type.startsWith("image/")) return setAddErr("Pick an image or video file.");
    setAdding(`Uploading ${file.name}…`); setAddErr(null);
    try {
      const ext = (file.name.split(".").pop() || (video ? "mp4" : "png")).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5);
      const path = `studio-results/${p.project_id}/${crypto.randomUUID()}.${ext}`;
      const bucket = video ? "videos" : "images";
      const { error } = await supabase.storage.from(bucket).upload(path, file, { contentType: file.type, upsert: false });
      if (error) throw error;
      addResult(supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl, file.name.slice(0, 60));
    } catch (e: any) {
      setAddErr("Upload failed — " + (e.message || "try again"));
    } finally { setAdding(null); if (fileRef.current) fileRef.current.value = ""; }
  };

  const [tagsOpen, setTagsOpen] = useState(false);
  const [shownRes, setShownRes] = useState<{ it: LibItem; latest: boolean } | null>(null);
  const [picker, setPicker] = useState<{ mode: "add" } | { mode: "swap"; key: string } | null>(null);
  const mine = useMemo(() => library.filter((it) => it.promptId === p.id).sort((a, b) => a.index - b.index), [library, p.id]);
  // A live run plays inside the stage. When it ends, the new file is loaded behind the full ring, then revealed.
  // It follows the run itself, never a count of results, so a missed update can't leave it hanging.
  const genLive = isGenLive(gen);
  const sawLive = React.useRef(false);
  if (genLive) sawLive.current = true;
  const [hold, setHold] = useState(false);
  const [reveal, setReveal] = useState(false);
  useEffect(() => {
    if (genLive) { setHold(false); setReveal(false); return; }
    if (!sawLive.current) return;
    sawLive.current = false;
    if (gen?.status !== "completed") return;
    setHold(true);
    let gone = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const wait = (ms: number) => new Promise<void>((ok) => { timers.push(setTimeout(ok, ms)); });
    const file = gen.previews?.[gen.previews.length - 1];
    const loaded = new Promise<void>((ok) => { if (!file || isVideoUrl(file)) return ok(); const i = new Image(); i.onload = i.onerror = () => ok(); i.src = file; });
    void Promise.all([wait(950), Promise.race([loaded, wait(3000)])]).then(() => {
      if (gone) return;
      setHold(false); setReveal(true);
      timers.push(setTimeout(() => setReveal(false), 1600));
    });
    return () => { gone = true; timers.forEach(clearTimeout); };
  }, [genLive, gen?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const genShow = genLive || hold || (sawLive.current && gen?.status === "completed");
  const {servers:refServers,rows:refModels}=useMcpCatalog();
  const refServer=refServers.find(s=>s.id===p.settings?.mcp);
  const model = (refServer && /fuser/i.test(refServer.name+" "+refServer.url) ? modelsFor(refServer,refModels,p.kind).find(m=>m.id===p.settings?.model) : undefined)||modelById(p.settings?.model);
  const refs = p.references || [];
  const canAddFromMedia = refs.length === 0 && library.length > 0;
  const openReferenceMedia = () => startTransition(() => setPicker({ mode: "add" }));

  const heroItem = mine.length ? mine[mine.length - 1] : null;
  // What made the result on screen: engine · model · credits (older results fall back to their note / the run).
  const resultDetail = (() => {
    const r = shownRes?.it || heroItem;
    if (!r) return undefined;
    const fromNote = String(r.note || "").split("·").map((x) => x.trim()).filter(Boolean);
    const cap = (x: string) => x.replace(/\b([a-z])/g, (c) => c.toUpperCase());
    const engine = cap((r.tool && r.tool !== "library" && r.tool !== "studio" ? (TOOLS as any)[r.tool]?.label || r.tool : "") || fromNote[0] || "");
    const model = r.model ? modelName(String(r.model)) : fromNote[1] ? modelName(fromNote[1]) : "";
    const latest = shownRes ? shownRes.latest : true;
    const credits = r.credits ?? (latest ? gen?.credits_used : undefined);
    return [engine, model, credits != null ? `${credits} cr` : ""].filter(Boolean).join(" · ") || undefined;
  })();
  const tagList = p.tags || [];
  const saveRun = (c: Partial<PromptRow>) => track(onPatch(c) as any);
  const rename = (title: string) => { void onPatch({ title }); };
  const runBar = (
    <RunSettings inline={cut} key={p.id} row={p as any} label={heroItem ? "Next run" : undefined} locked={live || restoringVersion} running={live} modelName={modelName} onSave={saveRun as any}>
      {!heroItem && tagList.length > 0 && (
        <span className={`sos-run-tags${tagsOpen ? " is-open" : ""}`}>
          {(tagsOpen ? tagList : tagList.slice(0, 1)).map((t) => <span key={t} className="sos-ws-tag" title={`#${t}`}>#{t}</span>)}
          {tagList.length > 1 && <button type="button" className="sos-ws-tag is-more" aria-expanded={tagsOpen} onClick={() => setTagsOpen((o) => !o)} title={tagsOpen ? "Show fewer tags" : tagList.slice(1).map((t) => "#" + t).join("  ")}>{tagsOpen ? "Less" : `+${tagList.length - 1}`}</button>}
        </span>
      )}
    </RunSettings>
  );
  const heading = (
      <div className="sos-ws-prompt-heading">
        <span className="sos-ws-prompt-icon w-10 h-10 rounded-xl place-items-center shrink-0" style={p.kind === "video" ? { background: "var(--sos-soft-grad)", color: "var(--sos-brand)" } : { background: "linear-gradient(135deg,#FFF2E2,#FFE7EC)", color: "#C2410C" }}>
          {p.kind === "video" ? <Film className="w-[18px] h-[18px]" /> : <ImageIcon className="w-[18px] h-[18px]" />}
        </span>
        <h3 className="sos-ws-prompt-title" title={p.title}><EditableTitle text={p.title} onRename={rename} /></h3>
        <div className="sos-ws-prompt-identifiers">
            <span className="sos-ws-prompt-code text-[11.5px] font-semibold sos-tabular" style={{ color: "var(--sos-text-3)" }}>{p.code}</span>
            {aiOf(p.source) && <span className="sos-ws-prompt-source inline-flex shrink-0 items-center gap-1 h-6 px-2.5 rounded-full text-[11.5px] font-semibold whitespace-nowrap" style={{ background: aiOf(p.source)!.bg, color: aiOf(p.source)!.fg, ["--ai" as any]: aiOf(p.source)!.fg }} title={`Pushed into Studio OS by ${aiOf(p.source)!.label}`}><Bot className="w-3 h-3" /> {aiOf(p.source)!.label}</span>}
          <StatusBadge value={shownStatus(p as any, gen)} detail={shownStatus(p as any, gen) === "generated" || shownStatus(p as any, gen) === "approved" ? resultDetail : undefined} />
        </div>
        <div className="sos-ws-prompt-actions flex items-center gap-0.5">
          {onFix && <button type="button" onClick={onFix} className="p-2 rounded-full hover:bg-[var(--sos-surface-2)]" style={{ color: "var(--sos-primary)" }} aria-label="Fix with AI" title="Results not right? Fix with AI"><Wand2 className="w-4 h-4" /></button>}
          <button type="button" onClick={onArchive} className="p-2 rounded-full hover:bg-[var(--sos-surface-2)]" style={{ color: "var(--sos-text-3)" }} aria-label="Archive"><Archive className="w-4 h-4" /></button>
        </div>
      </div>
  );
  const touch = useTouch(), small = useMedia("(max-width: 1179px)"), phone = useMedia("(max-width: 767px)");
  const paged = touch && small, tight = paged && phone; // the touch layout: one shot is one screen
  const [shotTab, setShotTab] = useState<ShotTab>(lastShotTab);
  const pickTab = (t: ShotTab) => { lastShotTab = t; setShotTab(t); };
  useEffect(() => { if (genLive) setShotTab("result"); }, [genLive]);
  const extras = !heroItem && (tagList.length > 0 || canAddFromMedia) && <PhoneExtras key={p.id + ":x"} tags={tagList} onAddFromMedia={canAddFromMedia ? openReferenceMedia : undefined} />;
  const refsEl = <>
      {refs.length > 0 ? (
        <div data-ai-refs className="mt-3 min-w-0 max-w-full"><ReferenceTray refs={refs} model={model} compact pictures={small} onChange={(r) => onPatch({ references: r })} onFromMedia={() => startTransition(() => setPicker({ mode: "add" }))} onSwap={(key) => startTransition(() => setPicker({ mode: "swap", key }))} onReorder={(r, map) => {
          const re = (w: Words) => ({ prompt: remapMentions(w.prompt, map), negative: remapMentions(w.negative, map) });
          if (words) { const b = re(wordsBase); setWordsBase(b); changeWords(re(words), b); }
          onPatch({ references: r, prompt: remapMentions(p.prompt, map), ...(p.negative ? { negative: remapMentions(p.negative, map) } : {}) });
        }} /></div>
      ) : library.length > 0 && !heroItem && (
        <div className="sos-ws-standalone-add-media mt-3 flex justify-center"><button type="button" onClick={openReferenceMedia} className="sos-ws-ref-media sos-pill-btn h-9 px-3.5 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5" style={{ background: "var(--sos-violet-soft)", color: "var(--sos-primary)" }}><Plus className="w-3.5 h-3.5" /> Add references from media</button></div>
      )}
  </>;
  const wordsEl = <>
      {words ? (
        <div data-ai-editor="inline" className="sos-inline-edit mt-3" onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); finishWords(); }
        }}>
          {wordsClash ? (
            <div className="sos-inline-edit-note is-warn" role="alert"><span>This prompt was changed somewhere else while you were editing. Your text is kept here until you choose.</span>
              <button type="button" onClick={() => finishWords(true)}>Use mine</button>
              <button type="button" onClick={() => { if (uid) clearDraft(uid, p.id); openWords(); }}>Use the new text</button></div>
          ) : wordsAt && (
            <div className="sos-inline-edit-note"><span>Your unsaved edit from {new Date(wordsAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })} is back.</span></div>
          )}
          <MentionEditor value={words.prompt} onChange={(v) => changeWords({ ...words, prompt: v })} refs={refs} autoFocus={!wordsAt} onRequestRef={library.length ? openReferenceMedia : undefined} placeholder="Describe the shot. Type @ to mention a reference." />
          <input value={words.negative} onChange={(e) => changeWords({ ...words, negative: e.target.value })} aria-label="Negative prompt" placeholder="Negative prompt (optional)" className={`sos-prompt-editor-negative ${inputCls}`} style={{ borderColor: "var(--sos-border)" }} />
          <div className="sos-inline-edit-foot">
            <p role="status">{!words.prompt.trim() ? "The prompt can't be empty." : wordsDirty ? `Saves by itself as Chanting Studio revision V${(p.revision || 0) + 2}` : "Changes save by themselves"}</p>
            {wordsDirty && <Btn tone="ghost" size="sm" onClick={dropWords}>Undo changes</Btn>}
            <Btn tone="primary" size="sm" disabled={!words.prompt.trim() || wordsClash} icon={<Check className="w-3.5 h-3.5" />} onClick={() => finishWords()}>Done</Btn>
          </div>
        </div>
      ) : (
        <>
        <div data-ai-text data-has-revision={p.revision || p.revision_note ? "" : undefined} className="mt-3 rounded-2xl p-3.5 relative min-h-[88px]" style={{ background: "var(--sos-surface-2)", ...(shown ? { boxShadow: "inset 0 0 0 1.5px var(--sos-warn-text)" } : {}) }}>
          {(p.revision || p.revision_note || currentVersion) && (
            <button type="button" className="sos-ws-revision-sticker" style={{ ["--ai" as any]: aiOf(previewVer?.source || currentSource || p.revised_by || p.source)?.ring }} aria-label={`${stickerLabel}. Go to prompt version history`} aria-controls={historyId}
              title={currentVersion ? `${revisionLabel(currentSource ?? p.revised_by, currentVersion)}${p.revision_note ? " — " + p.revision_note : ""}` : p.revision_note || "View prompt history"}
              onClick={() => { const history = revisionHistory.current; if (history) { history.scrollIntoView({ block: "nearest" }); history.focus({ preventScroll: true }); } else setExpanded(true); }}>
              <Bot className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /><span>{previewVer ? <>PREVIEW · {revisionLabel(previewVer.source, previewVer.version)}</> : currentVersion ? revisionLabel(currentSource ?? p.revised_by, currentVersion) : `${actorName(p.revised_by || p.source).toUpperCase()} REVISION`}</span>
            </button>
          )}
          <button type="button" data-words-toggle className="sos-words-edit absolute top-2.5 right-2.5 z-10 h-8 w-8 rounded-full grid place-items-center border" onClick={() => openWords()} disabled={!!previewVer || restoringVersion} aria-label="Edit" title={previewVer ? "Go back to the current version to edit it" : "Edit the prompt"}><Pencil className="w-3.5 h-3.5" /></button>
          <CopyTextButton text={shown ? (shown.negative ? `${shown.text}\n\nNegative: ${shown.negative}` : shown.text) : fullText(p)} label={shown ? "Copy this version" : "Copy prompt"} className="absolute bottom-2.5 right-2.5" />
          <Collapsible open={expanded || !long} collapsedHeight={115}>
            <MentionText text={shown ? shown.text : p.prompt} refs={refs} className="sos-ws-prompt-text pr-9 text-[13.5px] leading-[1.7] whitespace-pre-wrap break-words" style={{ color: "var(--sos-text-1)" }} />
            {(shown ? shown.negative : p.negative) && <p className="sos-ws-prompt-negative text-[12.5px] mt-2" style={{ color: "var(--sos-text-3)" }}><span className="font-semibold">Negative:</span> {shown ? shown.negative : p.negative}</p>}
          </Collapsible>
          {long && <button type="button" aria-expanded={expanded} onClick={(event) => { const well = event.currentTarget.closest("[data-ai-text]"); setExpanded(!expanded); if (!expanded || !well) return; if (well.closest("[data-ws-phone-page]")) { requestAnimationFrame(() => { if (well.isConnected && well.getBoundingClientRect().bottom < 44) well.scrollIntoView({ behavior: "auto", block: "nearest" }); }); } else { setTimeout(() => { const card = document.getElementById(`prompt-${p.id}`); if (card && card.getBoundingClientRect().top < 0) card.scrollIntoView({ behavior: "smooth", block: "start" }); }, 60); } }} className="mt-1.5 text-[12px] font-semibold" style={{ color: "var(--sos-primary)" }}>{expanded ? "Show less" : "Show all"}</button>}
        </div>
        {(p.revision || p.revision_note || currentVersion) && (
          <div id={historyId} ref={revisionHistory} tabIndex={-1} role="region" aria-label="Prompt version history"><VersionBar p={p as any} onCurrentVersion={onCurrentVersion} onShow={showVersion}
            onUse={async (v) => {
              if (restoreLatch.current || !previewLatch.current) return;
              restoreLatch.current = true;
              setRestoringVersion(true);
              try {
                if (!await askConfirm({ title: `Use v${v.version} for ${p.code}?`, message: "This makes that revision current. Newer revisions stay in history and no generation starts.", confirmLabel: "Use this version" })) return;
                const { data, error } = await supabase.rpc("studio_restore_prompt_version", { p_prompt: p.id, p_version: v.version });
                if (error) { pushToast?.(`Couldn't restore v${v.version}: ${error.message}`, "warn"); return; }
                onLocal?.({ prompt: v.prompt, negative: v.negative, current_version: (data as any)?.latest === v.version ? null : v.version } as any);
                showVersion(null);
                pushToast?.(`Now using v${v.version}. Your next edit becomes v${((data as any)?.latest || v.version) + 1}.`, "success");
              } finally {
                restoreLatch.current = false;
                setRestoringVersion(false);
              }
            }} /></div>
        )}
        </>
      )}
  </>;
  const generateBtn = <GenerateButton p={p} gen={gen} blocked={blocked} canGenerate={canGenerate} hintId={previewHintId} onStart={(fuser) => start(undefined, fuser)} onKiryu={(k) => start(k)} copied={copied} copy={copy} onPatch={onPatch} />;
  const actionsEl = <>
      {(
        <div className="sos-ws-card-actions mt-3.5 flex flex-wrap items-center gap-2">
          {!paged && generateBtn}
          <Btn size="sm" tone="ghost" icon={copied === p.id + ":c" ? <Check className="w-3.5 h-3.5" /> : <Bot className="w-3.5 h-3.5" />} disabled={blocked} aria-describedby={blocked ? previewHintId : undefined} onClick={() => { if (canGenerate()) copy(p.id + ":c", claudeGenerate(p)); }}>
            {copied === p.id + ":c" ? "Copied" : "Via Claude"}
          </Btn>
          {!cut && <Btn size="sm" icon={copied === p.id + ":p" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />} onClick={() => copy(p.id + ":p", shown ? (shown.negative ? `${shown.text}\n\nNegative: ${shown.negative}` : shown.text) : fullText(p))}>
            {copied === p.id + ":p" ? "Copied" : shown ? "Copy preview" : "Copy prompt"}
          </Btn>}
          {(tool ? [tool] : Object.values(TOOLS)).map((t) => (
            <a key={t.label} href={t.href} target="_blank" rel="noreferrer" className="sos-pill-btn sos-shimmer h-8 px-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5" style={{ background: "transparent", color: "var(--sos-text-2)", boxShadow: "inset 0 0 0 1px var(--sos-border)" }}>
              <span className="relative z-[3] inline-flex items-center gap-1">{t.label} <ExternalLink className="w-3 h-3" /></span>
            </a>
          ))}
          {blocked && <p id={previewHintId} role="status" className="basis-full text-xs font-semibold" style={{ color: "var(--sos-text-2)" }}>Generation is disabled in revision preview. Go back to current or use this version first.</p>}
          <div className="ml-auto">
            <AnimatePresence mode="wait" initial={false}>
              {showAdd ? (
                <motion.div key="f" initial={{ opacity: 0, width: 0 }} animate={{ opacity: 1, width: "auto" }} exit={{ opacity: 0, width: 0 }} transition={{ duration: 0.22, ease: EASE }} className="flex items-center gap-1.5 overflow-hidden">
                  <input autoFocus value={addUrl} disabled={!!adding} onChange={(e) => { setAddUrl(e.target.value); setAddErr(null); }} onKeyDown={(e) => { if (e.key === "Enter") saveUrl(); if (e.key === "Escape") setShowAdd(false); }} placeholder="Paste any link — file, Flow share…" className={`${inputCls} !py-1.5 !rounded-full w-64`} style={inputStyle} />
                  <Btn tone="primary" size="sm" disabled={!/^https:\/\//i.test(addUrl.trim()) || !!adding} icon={adding ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : undefined} onClick={saveUrl}>{adding ? "Adding" : "Add"}</Btn>
                  <Btn tone="ghost" size="sm" disabled={!!adding} icon={<Upload className="w-3.5 h-3.5" />} onClick={() => fileRef.current?.click()}>Upload</Btn>
                  <button type="button" onClick={() => setShowAdd(false)} className="p-1.5 rounded-full" style={{ color: "var(--sos-text-3)" }} aria-label="Cancel"><X className="w-4 h-4" /></button>
                </motion.div>
              ) : (
                <motion.div key="b" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                  <Btn tone="ghost" size="sm" icon={<Link2 className="w-3.5 h-3.5" />} onClick={() => setShowAdd(true)}>Add result</Btn>
                </motion.div>
              )}
            </AnimatePresence>
            <input ref={fileRef} type="file" accept="image/*,video/*" className="hidden" onChange={(e) => uploadFile(e.target.files?.[0])} />
            <AnimatePresence initial={false}>
              {(adding || addErr) && (
                <motion.p key="st" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="mt-1.5 text-[11.5px] text-right max-w-[420px] ml-auto" role="status"
                  style={{ color: addErr ? "var(--sos-danger-text)" : "var(--sos-text-3)" }}>{addErr || adding}</motion.p>
              )}
            </AnimatePresence>
          </div>
        </div>
      )}
  </>;
  const tagsEl = <span className="sos-ws-hero-tags">
            {(tagsOpen ? tagList : tagList.slice(0, 3)).map((t) => <span key={t} className="sos-ws-tag" title={`#${t}`}>#{t}</span>)}
            {tagList.length > 3 && <button type="button" className="sos-ws-tag is-more" aria-expanded={tagsOpen} onClick={() => setTagsOpen((o) => !o)}>{tagsOpen ? "Less" : `+${tagList.length - 3}`}</button>}
          </span>;
  const heroMeta = heroItem && (tagList.length > 0 || canAddFromMedia) && (
        <div className="sos-ws-hero-meta">
          {tagList.length > 0 && tagsEl}
          {canAddFromMedia && <button type="button" className="sos-ws-hero-add" onClick={openReferenceMedia}><Plus className="w-3.5 h-3.5" /> Add references</button>}
        </div>
  );
  // Phones and tablets: takes, tags and references share one row under the picture. The touch layout keeps its tags by the title and its references in their own tab.
  const refsBeside = small && !paged && Boolean(heroItem);
  const besideTakes = refsBeside && <>
    {tagList.length > 0 && <div className="sos-ws-strip-tags">{tagsEl}</div>}
    {refs.length > 0 ? <div className="sos-ws-strip-refs">{refsEl}</div> : library.length > 0 && <div className="sos-ws-strip-refs"><button type="button" className="sos-ws-hero-add" onClick={openReferenceMedia}><Plus className="w-3.5 h-3.5" /> Add references</button></div>}
  </>;
  const resultEl = heroItem && !genShow && (
        <ResultsGallery items={mine} aspect={p.settings?.aspect} onUpdate={onUpdateResult} onRemove={onRemoveResult} reveal={reveal} initialIndex={urlResultFor(p.id)} onShow={(it, latest) => { setShownRes({ it, latest }); writeUrlResult(p.id, it.index); }}
          stage={{ aside: besideTakes || undefined, takes: cut ? (it) => <><ShotFrame shot={{ frame: it, kind: p.kind, state: "generated" }} />{it.hub_asset_id && <PencilCircle />}</> : undefined, top: tight ? null : heading, title: p.title, onRename: rename, beside: (it) => <PushToDrive project={p.project_id} url={it.url} />, onApprove: onApprove ? (it) => onApprove(it.index) : undefined, approveLabel: hubAssets.length ? "Approve new version" : "Approve to Hub", badge: (it) => {
            const a = it.hub_asset_id ? hubAssets.find((x) => x.id === it.hub_asset_id) : undefined;
            if (!a) return null;
            const st = !a.portal_visible ? { cls: "is-hub", label: "In Hub" } : a.status === "approved" ? { cls: "is-ok", label: "Client approved" } : a.status === "changes_requested" ? { cls: "is-warn", label: "Client wants changes" } : { cls: "is-sent", label: "Sent to client" };
            return <button type="button" className={`sos-ws-mark ${st.cls}`} onClick={() => onOpenHub?.(a)} title={`${a.name} — open in the Creative Hub`}>{a.portal_visible ? <Send className="w-3 h-3" /> : <Layers className="w-3 h-3" />}{st.label}</button>;
          }, meta: (it, idx, total, measured: ResultSpec | undefined) => {
            const matchedRun = gen?.previews?.includes(it.url) ? gen.params : undefined;
            const spec = resolveResultSpec(it, measured, matchedRun, p.settings);
            return <span className="sos-ws-generated-spec">{cut ? (formatResultSpec(spec) || "Size unknown").replace(/ SECONDS/, "s").replace(/(\d)P\b/, "$1p") : formatResultSpec(spec) || "SPEC UNKNOWN"}</span>;
          } }} />
      );
  const genSlot = <div className="sos-ws-gen-slot"><AnimatePresence initial={false}>{gen && !genShow && gen.status === "cancelled" ? (Date.now() - Date.parse(gen.cancel?.at || "") < 864e5 && <CancelledRun key="cancelled" gen={gen} onBack={gen.job_ids?.length && !gen.cancel?.stopped ? bringBack : undefined} onHide={() => setGen(null)} />) : gen && !genShow && gen.status !== "completed" && <GenerationPanel key="gen" gen={gen} kind={p.kind === "image" ? "image" : "video"} onRetry={start} generationBlocked={blocked} onCheck={checkStatus} onDismiss={() => setGen(null)} onUseCredits={blocked ? undefined : () => { if (!canGenerate()) return; onPatch({ settings: { ...p.settings, free: false } }); setGen(null); }} onCopyClaude={blocked ? undefined : () => { if (canGenerate()) copy(p.id + ":u", claudeGenerate(p)); }} claudeCopied={copied === p.id + ":u"} />}</AnimatePresence></div>;
  const pickerEl = <AnimatePresence>{picker && (
        <MediaPicker items={library} used={refs.map((r) => r.url || "")}
          title={picker.mode === "swap" ? `Swap @${picker.key} for…` : "Add references from media"}
          onClose={() => setPicker(null)}
          onPick={(it) => {
            const type: RefType = isVideoUrl(it.url, it.kind) ? "video" : "image";
            const label = mediaName(it).name;
            const old = picker.mode === "swap" ? refs.find((r) => r.key === picker.key) : undefined;
            // Same type keeps its @key, so the prompt's mentions stay valid.
            const ref: PromptRef = { key: old && old.type === type ? old.key : nextKey(old ? refs.filter((r) => r.key !== old.key) : refs, type), type, url: it.url, label, source: "studio" };
            if (type === "image") ref.role = old?.role || "image_references";
            const next = old ? refs.map((r) => (r.key === old.key ? ref : r)) : [...refs, ref];
            onPatch({ references: next });
            if (picker.mode === "swap") setPicker(null);
          }} />
      )}</AnimatePresence>;
  // Touch layout, phones and tablets: one shot is one screen. The four parts are the same everywhere; the tabs, the credits and Generate are the foot of the card (WorkspaceShot.css).
  if (paged) {
    const model = p.settings?.model && p.settings.model !== "any" ? modelName(p.settings.model) : "Choose model";
    const words = p.prompt.trim() ? p.prompt.trim().split(/\s+/).length : 0, pics = refs.length || (p.ref_needs || []).length, shown = Boolean(heroItem || genShow);
    const all: { id: ShotTab; name: string; Icon: typeof Plus; value: string; n: number; body: React.ReactNode }[] = [
      ...(shown ? [{ id: "result" as const, name: "Result", Icon: Play, value: genLive ? "Generating" : `${mine.length} ${mine.length === 1 ? "take" : "takes"}`, n: mine.length > 1 ? mine.length : 0, body: <>
        {genShow && gen && <GenStage gen={gen} ready={!genLive} aspect={p.settings?.aspect} poster={heroItem} onCheck={checkStatus} stop={gen && genLive ? <StopRun id={p.id} gen={gen} className="sos-ws-gen-check" onDone={settle} onError={stopFailed} /> : null} />}
        {resultEl}
      </> }] : []),
      { id: "words", name: "Prompt", Icon: AlignLeft, value: words ? `${words} ${words === 1 ? "word" : "words"}` : "Empty", n: 0, body: wordsEl },
      { id: "refs", name: "References", Icon: ImagePlus, value: pics ? `${pics} ${pics === 1 ? "file" : "files"}` : "None yet", n: pics, body: <>
        {(p.ref_needs || []).length > 0 && <RefNeeds needs={p.ref_needs || []} refs={refs} library={library} onAttach={(r) => onPatch({ references: r })} />}
        {refs.length > 0 ? refsEl : <div className="ws-shot-none"><p>{library.length ? "No references yet" : "No references yet, and no media in this project to choose from"}</p>{library.length > 0 && <button type="button" onClick={openReferenceMedia}><Plus aria-hidden />Add references</button>}</div>}
      </> },
      { id: "run", name: "Settings", Icon: SlidersHorizontal, value: model, n: 0, body: <>{runBar}{actionsEl}</> },
    ];
    const part = all.some((x) => x.id === shotTab) ? shotTab : all[0].id;
    return (
      <article id={`prompt-${p.id}`} data-shot-page={tight ? "phone" : "tablet"} data-ai-target={`prompt:${String(p.code || "").toUpperCase()}`} className="sos-card sos-ws-seq">
        <div className="ws-shot-head sos-ws-prompt-card">{heading}{tagList.length > 0 && <PhoneExtras key={p.id + ":x"} tags={tagList} />}</div>
        <div className="ws-shot-tabs" role="tablist" aria-label={`${p.code} parts`} data-no-swipe>
          {all.map(({ id, name, Icon, value, n }) => <button key={id} type="button" role="tab" data-tab={id} id={`${p.id}-${id}-tab`} aria-controls={`${p.id}-${id}`} aria-selected={part === id} aria-label={`${name}, ${value}`} onClick={() => pickTab(id)}><Icon aria-hidden /><span>{name}</span>{n > 0 && <small>{n}</small>}<em>{value}</em></button>)}
        </div>
        <div className="ws-shot-gen">{genSlot}</div>
        {all.map(({ id, body }) => <div key={id} role="tabpanel" id={`${p.id}-${id}`} aria-labelledby={`${p.id}-${id}-tab`} data-part={id} hidden={part !== id} className={`ws-shot-part${!cut ? "" : id === "words" ? " cut-words" : id === "run" ? " cut-run" : ""}`}>{body}</div>)}
        {pickerEl}
        <div className="ws-shot-bar" data-quiet={part === "result" && !genLive ? "" : undefined}>
          <RunGlance row={p as any} name={model} busy={live} onOpen={() => pickTab("run")} />
          {generateBtn}
          {genLive && gen && part !== "result" && <StopRun icon id={p.id} gen={gen} className="ws-shot-stop" onDone={settle} onError={stopFailed} />}
        </div>
      </article>
    );
  }
  return (
    <motion.article id={`prompt-${p.id}`} data-hero={heroItem ? "" : undefined} data-ai-target={`prompt:${String(p.code || "").toUpperCase()}`}
      initial={false}
      className="sos-card sos-ws-seq p-3.5 sm:p-4 md:p-5 group"
      style={aiOf(p.revised_by) && p.revision ? { boxShadow: `inset 0 0 0 1.5px ${aiOf(p.revised_by)!.ring}, 0 10px 30px -18px ${aiOf(p.revised_by)!.ring}` } : undefined}
    >
      <div className="sos-ws-prompt-card">
      {(!heroItem || genShow) && heading}
      </div>

      {(p.ref_needs || []).length > 0 && !heroItem && <RefNeeds needs={p.ref_needs || []} refs={refs} library={library} onAttach={(r) => onPatch({ references: r })} />}
      {!heroItem && !cut && runBar}
      {extras}
      {genShow && gen && <GenStage gen={gen} ready={!genLive} aspect={p.settings?.aspect} poster={heroItem} onCheck={checkStatus} stop={gen && genLive ? <StopRun id={p.id} gen={gen} className="sos-ws-gen-check" onDone={settle} onError={stopFailed} /> : null} />}
      {resultEl}
      {/* With a result on show, tags and "Add references" sit under it, so nothing floats above the picture. */}
      {!small && heroMeta}
      {small && heroItem && genShow && <div className="sos-ws-strip" data-row>{besideTakes}</div>}
      {/* Failed / finished notes (the live run itself plays inside the stage above). */}
      {genSlot}
      {!cut && !refsBeside && refsEl}
      {pickerEl}
      {!cut && wordsEl}


      {results.length > 0 && !heroItem && (
        <div id={`results-${p.id}`}><ResultsGallery
          items={library.filter((it) => it.promptId === p.id)}
          aspect={p.settings?.aspect}
          onUpdate={onUpdateResult} onRemove={onRemoveResult}
        /></div>
      )}

      {results.length > 0 && onApprove && !heroItem && (
        <div className="@container/result-approval mt-3 rounded-2xl px-3 py-2.5" style={{ background: hubAssets.length ? "color-mix(in srgb, #14B8A6 9%, transparent)" : "var(--sos-surface-2)" }}>
          <div className="flex min-w-0 flex-row items-center gap-2.5">
            <div className="flex min-w-0 flex-1 items-start gap-2">
              <BookImage className="mt-1 w-4 h-4 shrink-0" style={{ color: "#0F9F8F" }} />
              {hubAssets.length ? (
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">{hubAssets.map((a) => <HubChip key={a.id} a={a} onOpen={() => onOpenHub?.(a)} wrap />)}</div>
              ) : (
                <p className="min-w-0 text-[12px] leading-snug" style={{ color: "var(--sos-text-2)" }}><span className="hidden @min-[32rem]/result-approval:inline">Happy with a result? Approve it into this project's Creative Hub — and to the client for sign-off.</span><span className="@min-[32rem]/result-approval:hidden">Happy with it?</span></p>
              )}
            </div>
            {(shownRes?.it || heroItem) && <PushToDrive project={p.project_id} url={(shownRes?.it || heroItem)!.url} />}
            <button type="button" onClick={onApprove} className="min-h-9 w-auto shrink-0 px-3.5 rounded-full text-[12px] font-semibold text-white whitespace-nowrap inline-flex items-center justify-center gap-1.5" style={{ background: "linear-gradient(135deg,#0F766E,#0E7490)" }}>
              <Check className="w-3.5 h-3.5 shrink-0" /> {hubAssets.length ? "Approve new version" : "Approve to Hub"}
            </button>
          </div>
        </div>
      )}

      {heroItem && !genShow && !cut && runBar}
      {!cut && actionsEl}
      {cut && (
        <div className="cut-under">
          <div className="cut-words">{!refsBeside && refsEl}{wordsEl}</div>
          <div className="cut-run">{!(heroItem && genShow) && runBar}{actionsEl}</div>
        </div>
      )}
    </motion.article>
  );
};

/* ---------- direct MCP generation ---------- */
const GenerateButton: React.FC<{ p: PromptRow; gen: Generation | null; blocked: boolean; canGenerate: () => boolean; hintId: string; onStart: (fuser?: { fuser_plan: string; max_credits: number }) => void; onKiryu: (k: { conversation_id: string; max_credits: number }) => void; copied: string | null; copy: (k: string, t: string) => void; onPatch: (c: Partial<PromptRow>) => void }> = ({ p, gen, blocked, canGenerate, hintId, onStart, onKiryu, copied, copy, onPatch }) => {
  const { servers, rows, verified } = useMcpCatalog();
  const server = servers.find((s) => s.id === p.settings?.mcp) || servers.find((s) => p.tool !== "any" && toolFor(s.name) === p.tool) || servers[0];
  const models = modelsFor(server, rows, p.kind);
  const m = models.find((x) => x.id === p.settings?.model || x.hf === p.settings?.model);
  const secs = parseInt(String(p.settings?.duration || ""), 10) || 5;
  const table = m ? creditsFor(m.cps, p.settings?.resolution, p.kind === "image" ? 1 : secs) : null;
  const busy = !!gen && ["submitting", "queued", "processing", "finalizing"].includes(gen.status);
  const { pct: busyReal, est: busyEst, label: busyLabel } = useGenView(busy ? gen : null, false);
  const busyPct = busyReal ?? busyEst;
  // Exact price from the MCP when it has a quote tool; the same request feeds the cost line in the settings bar.
  const { quote: exact } = useRunQuote(server?.id, p.kind, p.settings, p.references, verified && !blocked);
  const free = p.settings?.free && m?.freeMode ? m.freeMode : null;
  // A provider estimate (published / verified rates) is never shown as a quote; "Estimate unavailable" beats a local guess.
  const cost = free ? null : exact?.credits != null ? { total: exact.credits, exact: !exact.estimate, basis: exact.basis } : exact?.estimate ? null : table ? { total: table.total, exact: false, basis: undefined as string | undefined } : null;
  const isFuser = /fuser\.studio/i.test(server?.url || "") || /^fuser$/i.test(server?.name || "");
  const [fuserPlanning,setFuserPlanning] = useState(false);
  const go = async () => {
    if (!server || !verified || !canGenerate() || fuserPlanning) return;
    if (isFuser) {
      if (!m?.fuserSchema) { await askConfirm({ title:"Sync Fuser models", confirmLabel:"OK", message:"This model needs its live socket metadata. Sync Fuser models first." }); return; }
      if (!await askConfirm({title:`Prepare ${p.code} on Fuser?`,confirmLabel:"Get exact quote",message:"Fuser will receive your prompt and ordered compatible media references and prepare a canvas. Nothing renders and no credits are spent until you confirm the exact quote."})) return;
      setFuserPlanning(true);
      try {
        const plan = await studioApi<{plan_token:string;credits:number;warnings?:string[];mapping?:Array<{key:string;socket:string}>}>("/api/studio-os/prompts/fuser-plan",{body:{prompt_id:p.id}});
        if (!await askConfirm({title:`Generate ${p.code} on Fuser?`,confirmLabel:`Generate · ${plan.credits} credits`,icon:"sparkles",tone:"primary",message:`Fuser quoted exactly ${plan.credits} credits for this prepared ${m.label} generation. It will refuse a higher price or a changed node list.

${(plan.mapping||[]).map(a=>"@"+a.key+" → "+a.socket).join("\n")}${plan.warnings?.length?"\n\n"+plan.warnings.join("\n"):""}`})) return;
        if (canGenerate()) onStart({fuser_plan:plan.plan_token,max_credits:plan.credits});
      } catch(e:any) { await askConfirm({title:"Fuser couldn't prepare this",confirmLabel:"OK",message:e.message || "Quote failed. No credits were spent."}); }
      finally {setFuserPlanning(false);}
      return;
    }
    const what = `${m?.label || p.settings?.model || "model"}${p.kind === "video" ? ` · ${secs}s` : ""}${p.settings?.resolution ? ` · ${p.settings.resolution}` : ""}`;
    if (!await askConfirm({ title: `Generate ${p.code} on ${server.name}?`, confirmLabel: "Generate", icon: "sparkles", tone: "primary", message: `${what}${free ? `\n${free === "unlimited" ? "Runs on your Higgsfield Unlimited — no credits. If Unlimited isn't active, it stops instead of charging." : "Runs in PixVerse Relax mode (off-peak queue) — slower; fewer or no credits depending on your plan."}` : cost ? `\n${cost.exact ? "" : "About "}${cost.total} ${m?.unit || "credits"} from your ${server.name} account${cost.exact ? " (quoted by " + server.name + ")" : ` (estimate${cost.basis ? ": " + cost.basis : ""})`}.` : `\nEstimate unavailable${exact?.note ? " — " + exact.note.replace(/^Estimate unavailable\s*[—-]\s*/, "") : ""}. The real cost is measured after it finishes.`}${exact?.warnings?.length ? `\n\n⚠ ${exact.warnings.join("\n⚠ ")}\nStudio OS will refuse this run — nothing is sent or charged.` : ""}\n\nReferences are sent to ${server.name} first.` })) return;
    if (canGenerate()) onStart();
  };
  // KreatorFlow's Kiryu (its AI director) takes up to 6 images/clips as attachments — the way to use more references than
  // generate_video's single first_frame. Plan is free (nothing runs); the run is capped at the price Kiryu planned.
  const isKf = /kreatorflow\.ai/i.test(server?.url || "") || /kreator/i.test(server?.name || "");
  const media = (p.references || []).filter((x: any) => x.type === "image" || x.type === "video");
  const [planning, setPlanning] = useState(false);
  const kiryu = async () => {
    if (!server || planning || !canGenerate()) return;
    if (!await askConfirm({ title: `Plan ${p.code} with Kiryu?`, confirmLabel: "Plan (free)", icon: "sparkles", tone: "primary", message: `Kiryu, KreatorFlow's AI director, gets the prompt, your settings and all ${media.length} image/clip reference${media.length === 1 ? "" : "s"} (copied into your KreatorFlow account). It plans and prices the shot — nothing runs and no credits are spent. You confirm the price next.` })) return;
    if (!canGenerate()) return;
    setPlanning(true);
    try {
      const r = await studioApi<{ conversation_id: string | null; credits: number | null; reply: string }>("/api/studio-os/prompts/kiryu", { body: { prompt_id: p.id, action: "plan" } });
      if (!r.conversation_id) throw new Error(`Kiryu didn't return a chat to run: ${r.reply.slice(0, 300) || "no reply"}`);
      let cap = r.credits;
      if (cap == null) {
        const typed = window.prompt(`Kiryu's plan:\n\n${r.reply.slice(0, 900)}\n\nKiryu didn't state a price Studio OS could read. Enter the most credits it may spend (nothing runs past it):`, cost ? String(Math.ceil(cost.total * 1.2)) : "");
        cap = typed ? Math.floor(Number(typed)) : null;
        if (!cap || !(cap > 0)) return;
      } else if (!await askConfirm({ title: `Run Kiryu's plan for ${p.code}?`, confirmLabel: `Run · up to ${cap}`, icon: "sparkles", tone: "primary", message: `${r.reply.slice(0, 1200)}\n\nUp to ${cap} credits from your KreatorFlow account (connector price, studio +10%). Kiryu never spends past this cap.` })) return;
      if (!canGenerate()) return;
      onKiryu({ conversation_id: r.conversation_id, max_credits: cap });
    } catch (e: any) {
      await askConfirm({ title: "Kiryu couldn't plan this", confirmLabel: "OK", message: e.message || "Kiryu failed." });
    } finally { setPlanning(false); }
  };
  // Kiryu route retired: its first real run ignored the references. Kept off until KreatorFlow takes references reliably.
  const kiryuBtn = false && isKf && !busy && media.length > 0 && p.kind === "video" ? (
    <Btn size="sm" tone="ghost" disabled={planning} onClick={kiryu} icon={planning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Bot className="w-3.5 h-3.5" />}
      title="Send all image/clip references through Kiryu (4 per message, sent in order). Planning is free; you confirm the price before anything runs.">
      {planning ? "Kiryu is planning…" : `Kiryu · ${media.length} ref${media.length === 1 ? "" : "s"}`}
    </Btn>
  ) : null;
  // Higgsfield only honours Unlimited for requests from Claude chat / Cowork (and ChatGPT), not for apps calling its MCP
  // directly, so an Unlimited run is handed to Claude; it saves the result back here through the Studio OS connector.
  if (blocked) return <Btn tone="primary" size="sm" disabled aria-describedby={hintId} icon={<LockIcon aria-hidden className="size-3.5" />}>Generate</Btn>;
  if (verified && free === "unlimited" && /higgsfield/i.test(server?.name || "") && !busy) {
    const k = p.id + ":u";
    return (
      <span className="inline-flex items-center gap-1.5">
        <Btn tone="primary" size="sm" onClick={() => copy(k, claudeGenerate(p))} icon={copied === k ? <Check className="w-3.5 h-3.5" /> : <Bot className="w-3.5 h-3.5" />}
          title="Higgsfield allows Unlimited only from Claude chat or Cowork. Copies the request — paste it in Claude; the result lands back on this prompt.">
          {copied === k ? "Copied — paste in Claude" : "Generate in Claude"}
          <span className="inline-flex items-center gap-0.5 ml-1 pl-1.5 border-l border-white/30 opacity-90"><InfinityIcon className="w-3 h-3" />Unlimited</span>
        </Btn>
        <Btn size="sm" tone="ghost" icon={<Coins className="w-3.5 h-3.5" />} onClick={() => onPatch({ settings: { ...p.settings, free: false } })} title="Turn Unlimited off for this prompt and generate here with credits">Use credits</Btn>
      </span>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
    {kiryuBtn}
    <Btn tone="primary" size="sm" className="ws-cta" data-busy={busy ? "true" : undefined} disabled={busy || fuserPlanning || !server || !verified} onClick={go} icon={busy || fuserPlanning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
      title={server ? `Runs on your signed-in ${server.name} account` : "Add an MCP under MCP Connectors"}>
      {busy ? <span className="sos-tabular">{busyPct != null ? `Generating ${Math.round(busyPct)}%` : `${busyLabel}…`}</span> : fuserPlanning ? "Preparing Fuser quote…" : <>Generate{server ? <span className="ws-cta-on"> on {server.name}</span> : null}</>}
      {free && !busy && <span className="ws-cta-cost inline-flex items-center gap-0.5 ml-1 pl-1.5 border-l border-white/30 opacity-90">{free === "unlimited" ? <InfinityIcon className="w-3 h-3" /> : <Moon className="w-3 h-3" />}{free === "unlimited" ? "Unlimited" : "Relax"}</span>}
      {cost && !busy && <span className="ws-cta-cost inline-flex items-center gap-0.5 ml-1 pl-1.5 border-l border-white/30 sos-tabular opacity-90" title={cost.exact ? `Quoted by ${server?.name}` : "Estimate"}><Coins className="w-3 h-3" />{cost.exact ? "" : "~"}{cost.total}</span>}
    </Btn>
    </span>
  );
};

/** The live run, playing inside the stage where the result will appear: a glowing ring that fills, then the picture. */
const RING = 2 * Math.PI * 88;
const GenStage: React.FC<{ gen: Generation; ready: boolean; aspect?: string; poster?: LibItem | null; onCheck?: () => void; stop?: React.ReactNode }> = ({ gen, ready, aspect, poster, onCheck, stop }) => {
  const { stage, pct, est, left, label, real, secs } = useGenView(gen, ready);
  const reduce = useReducedMotion();
  const done = stage === "complete";
  const at = STAGES.indexOf(stage === "sending" ? "queued" : stage);
  const fresh = (gen.previews || []).find((u) => !isVideoUrl(u));
  const preview = fresh || (poster && !isVideoUrl(poster.url, poster.kind) ? poster.thumb || poster.url : undefined);
  const m = Math.floor(secs / 60), sec = String(Math.floor(secs % 60)).padStart(2, "0");
  // Never backwards within a run. The number glides between updates, so it always looks alive.
  const top = React.useRef(0);
  if (stage === "sending") top.current = 0;
  top.current = done ? 100 : Math.max(top.current, pct ?? est ?? 0);
  const value = top.current;
  const v = useMotionValue(value);
  useEffect(() => {
    if (reduce) { v.set(value); return; }
    const c = animate(v, value, done ? { duration: 0.65, ease: [0.22, 1, 0.36, 1] } : { duration: 1.15, ease: "linear" });
    return () => c.stop();
  }, [value, done, reduce, v]);
  const text = useTransform(v, (x) => String(Math.round(x)));
  const dash = useTransform(v, (x) => RING * (1 - x / 100));
  const turn = useTransform(v, (x) => x * 3.6);
  const gid = React.useId().replace(/:/g, "");
  const word = done ? "Ready" : real ? label : stage === "finalizing" ? "Saving" : stage === "processing" ? "Creating" : label;
  const slow = left === "Taking longer than usual" || secs > 600;
  return (
    <div className="sos-ws-stage-wrap">
      <div className={`sos-ws-genstage${done ? " is-done" : ""}`} style={{ aspectRatio: aspectCss(aspect), ["--ws-ar-n" as any]: aspectNum(aspect) }}>
        <span className="sr-only" role="status">{word}</span>
        {preview && <img src={preview} alt="" aria-hidden className={`sos-ws-genstage-ghost${done && fresh ? " is-fresh" : ""}`} />}
        <span aria-hidden className="sos-ws-gen-blob b1" />
        <span aria-hidden className="sos-ws-gen-blob b2" />
        <span aria-hidden className="sos-ws-gen-blob b3" />
        <span aria-hidden className="sos-ws-gen-sweep" />
        <span aria-hidden className="sos-ws-gen-grain" />
        <div className="sos-ws-gen-center">
          <div className="sos-ws-gen-ring" role="progressbar" aria-label={real || done ? word : `${word}, estimated`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value)}>
            <span aria-hidden className="sos-ws-gen-halo" />
            <svg viewBox="0 0 200 200" aria-hidden>
              <defs><linearGradient id={gid} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="var(--g1)" /><stop offset=".55" stopColor="var(--g2)" /><stop offset="1" stopColor="var(--g3)" /></linearGradient></defs>
              <circle cx="100" cy="100" r="88" className="is-track" />
              <motion.circle cx="100" cy="100" r="88" className="is-glow" stroke={`url(#${gid})`} strokeDasharray={RING} style={{ strokeDashoffset: dash }} />
              <motion.circle cx="100" cy="100" r="88" className="is-fill" stroke={`url(#${gid})`} strokeDasharray={RING} style={{ strokeDashoffset: dash }} />
            </svg>
            {!done && <motion.span aria-hidden className="sos-ws-gen-comet" style={{ rotate: turn }}><i /></motion.span>}
            <div className="sos-ws-gen-num">
              <span className="sos-ws-gen-pct sos-tabular"><motion.span>{text}</motion.span><small>%</small></span>
              <span className="sos-ws-gen-label">{word}</span>
            </div>
          </div>
        </div>
        <div className="sos-ws-gen-foot">
          <span className="sos-ws-gen-sub sos-tabular">{gen.server}{gen.params?.model ? ` · ${modelName(String(gen.params.model))}` : ""} · {m}:{sec}</span>
          <span className="sos-ws-gen-steps" aria-hidden>{STAGES.map((x: GenStageId, i) => <i key={x} className={i < at || done ? "is-done" : i === at ? "is-on" : ""} title={STAGE_LABEL[x]} />)}</span>
          <span className="sos-ws-gen-left">
            {!done && <span title={real ? "Reported live by the provider" : "Estimated from your past runs. This provider does not report a percentage."}>{real ? "Live progress" : `${left}${/left$/.test(left) ? " · estimate" : ""}`}</span>}
            {onCheck && !done && slow && <button type="button" onClick={onCheck} className="sos-ws-gen-check">Check now</button>}
            {!done && stop}
          </span>
        </div>
      </div>
    </div>
  );
};

const CancelledRun: React.FC<{ gen: Generation; onBack?: () => void; onHide: () => void }> = ({ gen, onBack, onHide }) => (
  <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2, ease: EASE }} className="ws-cancelled" role="status">
    <div><b>Run cancelled</b><p>{gen.cancel?.note}</p></div>
    {onBack && <button type="button" onClick={onBack}><RotateCcw aria-hidden />Bring it back</button>}
    <button type="button" data-hide="" onClick={onHide} aria-label="Hide"><X aria-hidden /></button>
  </motion.div>
);

/** Submitted fine, but the job id only came back in the MCP's prose — the job is running at the provider. */
const isRecoverable = (g: Generation) => g.status === "failed" && /no job id came back/i.test(g.error || "") && /identifiers?\s*:|"job_?id"\s*:/i.test(g.error || "");
const GenerationPanel: React.FC<{ gen: Generation; kind?: "video" | "image"; onRetry: () => void; generationBlocked?: boolean; onCheck?: () => void; onDismiss: () => void; onUseCredits?: () => void; onCopyClaude?: () => void; claudeCopied?: boolean }> = ({ gen, kind = "video", onRetry, generationBlocked, onCheck, onDismiss, onUseCredits, onCopyClaude, claudeCopied }) => {
  const live = ["submitting", "queued", "processing", "finalizing"].includes(gen.status);
  const { stage, pct, label: stageLabel, real, secs } = useGenView(gen, gen.status === "completed");
  const at = STAGES.indexOf(stage === "sending" ? "queued" : stage);
  const failed = gen.status === "failed";
  const previews = gen.previews || [];
  // Seen live in this session → finish on the meter (100% + burst) before folding into the compact line.
  const sawLive = React.useRef(live);
  if (live) sawLive.current = true;
  const [celebrate, setCelebrate] = useState(false);
  useEffect(() => {
    if (gen.status !== "completed" || !sawLive.current) return;
    sawLive.current = false;
    setCelebrate(true);
    const t = setTimeout(() => setCelebrate(false), 1900);
    return () => clearTimeout(t);
  }, [gen.status]);
  const meta = gen.server ? <span className="font-medium" style={{ color: "var(--sos-text-3)" }}> · {gen.server}{gen.params?.model ? ` · ${gen.params.model}` : ""}</span> : null;
  return (
    <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.32, ease: EASE }} className="overflow-hidden">
      <AnimatePresence mode="popLayout" initial={false}>
      {gen.status === "completed" && !celebrate ? (
        <motion.div key="done" initial={{ opacity: 0, y: 6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.3, ease: EASE }}
          className="mt-3 flex items-center gap-2 h-9 px-2.5 rounded-xl" style={{ background: "var(--sos-ok-bg)" }}>
          <Check className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--sos-ok-text)" }} />
          <p className="text-[12.5px] font-semibold truncate min-w-0" style={{ color: "var(--sos-ok-text)" }}>
            Generated{gen.server ? <span className="font-medium opacity-80"> · {gen.server}{gen.params?.model ? ` · ${gen.params.model}` : ""}</span> : null}
          </p>
          {gen.adjusted && <span className="shrink-0 inline-flex items-center gap-1 h-6 px-2 rounded-full text-[11px] font-semibold" style={{ background: "var(--sos-warn-bg)", color: "var(--sos-warn-text)" }} title={gen.adjusted}><AlertTriangle className="w-3 h-3" />Settings adjusted</span>}
          {(gen.share_url || gen.project_url) && <a href={(gen.share_url || gen.project_url)!} target="_blank" rel="noreferrer noopener" className="shrink-0 text-[11.5px] font-semibold underline" style={{ color: "var(--sos-ok-text)" }}>Open in {gen.server}</a>}
          {gen.credits_used != null && <span className="ml-auto shrink-0 inline-flex items-center gap-1 h-6 px-2 rounded-full text-[11px] font-semibold sos-tabular" style={{ background: "var(--sos-warn-bg)", color: "var(--sos-warn-text)" }} title="Measured from your balance before and after"><Coins className="w-3 h-3" />{gen.credits_used} used</span>}
          <span className={`${gen.credits_used != null ? "" : "ml-auto "}shrink-0 text-[11.5px] sos-tabular`} style={{ color: "var(--sos-text-3)" }}>{Math.floor(secs / 60)}:{String(Math.floor(secs % 60)).padStart(2, "0")}</span>
          <button type="button" onClick={onDismiss} className="p-1 rounded-full shrink-0" style={{ color: "var(--sos-text-3)" }} aria-label="Hide"><X className="w-3.5 h-3.5" /></button>
        </motion.div>
      ) : (
      <motion.div key="live" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, scale: 0.98 }} transition={{ duration: 0.25, ease: EASE }}
        className={`mt-3 rounded-2xl p-3.5 relative overflow-hidden ${live ? "sos-aurora" : ""}`} style={{ background: failed ? "var(--sos-danger-bg)" : "var(--sos-surface-2)" }}>
        {failed ? (
          <div className="flex items-center gap-2">
            <span className="w-7 h-7 rounded-full grid place-items-center shrink-0" style={{ background: "rgba(220,38,38,.14)", color: "var(--sos-danger-text)" }}><AlertTriangle className="w-3.5 h-3.5" /></span>
            <p className="text-[13px] font-semibold" style={{ color: "var(--sos-danger-text)" }}>Generation failed{meta}</p>
            <button type="button" onClick={onDismiss} className="ml-auto p-1 rounded-full" style={{ color: "var(--sos-text-3)" }} aria-label="Hide"><X className="w-3.5 h-3.5" /></button>
          </div>
        ) : (
          <>
            <GenMeter pct={pct} real={real} done={false} secs={secs} label={stageLabel} sub={meta}
              steps={STAGES.filter((x) => x !== "finalizing" || stage === "finalizing").map((x) => ({ label: STAGE_LABEL[x], done: STAGES.indexOf(x) < at, on: STAGES.indexOf(x) === at && live }))} />
            {gen.project_url && <a href={gen.project_url} target="_blank" rel="noreferrer noopener" className="mt-2 inline-block text-[11.5px] font-semibold underline" style={{ color: "var(--sos-primary)" }}>Open in {gen.server}</a>}
          </>
        )}
        {failed && (
          <div className="mt-2 flex items-start gap-2">
            <p data-copy className="text-[12px] flex-1 break-words" style={{ color: "var(--sos-danger-text)" }}>{gen.error || "The MCP didn't finish this job."}</p>
            {isRecoverable(gen) && onCheck
              ? <Btn size="sm" icon={<RotateCcw className="w-3.5 h-3.5" />} onClick={onCheck}>Check status</Btn>
              : !/unlimited generations are not available/i.test(gen.error || "") && <Btn size="sm" icon={<RotateCcw className="w-3.5 h-3.5" />} disabled={generationBlocked} onClick={onRetry}>Try again</Btn>}
          </div>
        )}
        {failed && /unlimited generations are not available/i.test(gen.error || "") && (
          <div className="mt-2.5 rounded-xl p-2.5 flex flex-wrap items-center gap-2" style={{ background: "var(--sos-surface)" }}>
            <p className="text-[12px] flex-1 min-w-[200px]" style={{ color: "var(--sos-text-2)" }}>Higgsfield only allows Unlimited from Claude chat or Cowork. Run it through Claude to keep it free (the result comes back here), or generate here with credits.</p>
            {onCopyClaude && <Btn size="sm" tone="primary" icon={claudeCopied ? <Check className="w-3.5 h-3.5" /> : <Bot className="w-3.5 h-3.5" />} onClick={onCopyClaude}>{claudeCopied ? "Copied — paste in Claude" : "Copy for Claude · Unlimited"}</Btn>}
            {onUseCredits && <Btn size="sm" icon={<Coins className="w-3.5 h-3.5" />} onClick={onUseCredits}>Use credits instead</Btn>}
          </div>
        )}
        {previews.length > 0 && (
          <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
            {previews.map((u) => (
              <StudioPreviewLink key={u} original={u} target="_blank" rel="noreferrer" aria-label="Open generation preview"
                className="relative shrink-0 w-40 h-24 rounded-xl overflow-hidden border" style={{ borderColor: "var(--sos-border)", background: "var(--sos-surface)" }}>
                {/\.(mp4|webm|mov|m3u8)(\?|$)/i.test(u) ? <VideoPoster src={u} thumb={studioVideoPreview(u)?.poster} /> : <><span className="absolute inset-0 grid place-items-center" style={{ color: "var(--sos-text-3)" }}><ExternalLink className="w-4 h-4" /></span><img src={u} alt="" className="relative w-full h-full object-cover" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }} /></>}
                {live && <span className="absolute left-1.5 top-1.5 text-[9.5px] font-bold px-1.5 py-0.5 rounded-full bg-black/55 text-white">Preview</span>}
              </StudioPreviewLink>
            ))}
          </div>
        )}
        {gen.adjusted && !failed && <p className="mt-2 text-[11.5px] flex items-center gap-1.5" style={{ color: "var(--sos-warn-text)" }}><AlertTriangle className="w-3.5 h-3.5 shrink-0" />{gen.adjusted}</p>}
        {live && previews.length === 0 && <p className="mt-2 text-[11.5px]" style={{ color: "var(--sos-text-3)" }}>{real ? `Live progress from ${gen.server || "the MCP"}` : `Checking ${gen.server || "the MCP"} every few seconds`} — previews appear here as soon as they're ready. You can leave this page.</p>}
      </motion.div>
      )}
      </AnimatePresence>
    </motion.div>
  );
};

/** Which AI pushed this episode's / project's prompts into Studio OS (replaces the old "Live with Claude" pill). */
const PushedBy: React.FC<{ rows: PromptRow[]; scope: string }> = ({ rows, scope }) => {
  const counts = new Map<string, number>();
  rows.forEach((r) => { if (aiOf(r.source)) counts.set(r.source, (counts.get(r.source) || 0) + 1); });
  const list = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  if (!list.length) return null;
  const top = aiOf(list[0][0])!;
  const names = list.map(([k]) => aiOf(k)!.label);
  const title = `${scope ? scope + ": " : ""}${list.map(([k, n]) => `${n} prompt${n === 1 ? "" : "s"} pushed by ${aiOf(k)!.label}`).join(", ")}`;
  return (
    <span className="sos-quiet-meta sos-ws-pushed-by inline-flex items-center gap-1.5 h-9 text-[12px] font-semibold whitespace-nowrap max-w-[46vw] sm:max-w-none" style={{ ["--ai" as any]: top.fg }} title={title} aria-label={title}>
      <Bot className="w-3.5 h-3.5 shrink-0" />
      <span className="hidden lg:inline truncate">{scope ? `${scope} · ` : ""}pushed by {names.join(" + ")}</span>
      <span className="hidden md:inline lg:hidden truncate">{names.join(" + ")}</span>
      <span className="md:hidden truncate">{names.length > 1 ? `${names[0]} +${names.length - 1}` : names[0]}</span>
    </span>
  );
};

/** The prompt's status — shown, not picked (it follows generation and approval). */
const StatusBadge: React.FC<{ value: ShownStatus; detail?: string }> = ({ value, detail }) => {
  const st = statusView(value);
  return (
    <span className="sos-ws-status inline-flex shrink-0 items-center gap-1.5 h-6 px-2.5 rounded-full text-[11.5px] font-semibold whitespace-nowrap" data-status={value} style={{ background: st.bg, color: st.fg }} title={`Status: ${st.label}${detail ? ` · ${detail}` : ""}`}>
      {value === "generating" || value === "queued" || value === "processing" || value === "finalizing" ? <span className="sos-live-dot !w-1.5 !h-1.5" /> : <span className="w-1.5 h-1.5 rounded-full" style={{ background: "currentColor" }} />}
      <span className="sos-ws-status-label">{st.label}</span>
      {detail && <span className="sos-ws-status-detail">{detail}</span>}
    </span>
  );
};



/* ---------- archived prompts ---------- */
const ArchivedList: React.FC<{ rows: PromptRow[]; onRestore: (r: PromptRow) => void; onDelete: (r: PromptRow) => void }> = ({ rows, onRestore, onDelete }) =>
  rows.length === 0 ? (
    <div className="sos-card p-8 text-center"><p className="text-[14px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Nothing archived</p><p className="text-[12.5px] mt-1" style={{ color: "var(--sos-text-3)" }}>Archived prompts for this project show up here, ready to restore.</p></div>
  ) : (
    <div className="sos-card divide-y" style={{ borderColor: "var(--sos-border)" }}>
      {rows.map((r) => (
        <div key={r.id} className="flex items-center gap-3 px-4 py-3" style={{ borderColor: "var(--sos-border)" }}>
          <span className="w-8 h-8 rounded-lg grid place-items-center shrink-0" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }}>{r.kind === "image" ? <ImageIcon className="w-4 h-4" /> : <Film className="w-4 h-4" />}</span>
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-semibold truncate" style={{ color: "var(--sos-text-1)" }}><span className="sos-tabular opacity-60 mr-1.5">{r.code}</span>{r.title}</p>
            <p className="text-[11.5px] truncate" style={{ color: "var(--sos-text-3)" }}>{(r as any).archived_at ? `Archived ${new Date((r as any).archived_at).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}` : ""}{r.prompt ? ` · ${r.prompt.slice(0, 90)}` : ""}</p>
          </div>
          <button type="button" onClick={() => onRestore(r)} className="h-8 px-3 rounded-full text-[12px] font-semibold shrink-0" style={{ background: "var(--sos-primary-fill)", color: "var(--sos-on-primary, #fff)" }}>Restore</button>
          <button type="button" onClick={() => onDelete(r)} className="h-8 px-2.5 rounded-full text-[12px] font-semibold shrink-0" style={{ color: "var(--sos-danger-text)" }} title="Delete permanently">Delete</button>
        </div>
      ))}
    </div>
  );

type BinRow = { prompt: PromptRow; item: Binned; binIndex: number };
/** Deleted results wait here: restore one, delete one for good, or empty the whole Bin. */
const BinList: React.FC<{ rows: BinRow[]; onRestore: (b: BinRow) => void; onDelete: (b: BinRow) => void; onEmpty: () => void }> = ({ rows, onRestore, onDelete, onEmpty }) =>
  rows.length === 0 ? (
    <div className="sos-card p-8 text-center"><p className="text-[14px] font-semibold" style={{ color: "var(--sos-text-1)" }}>The Bin is empty</p><p className="text-[12.5px] mt-1" style={{ color: "var(--sos-text-3)" }}>Results you delete from a prompt wait here until you empty the Bin.</p></div>
  ) : (
    <div className="sos-card p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <p className="text-[13px] font-semibold" style={{ color: "var(--sos-text-1)" }}>{rows.length} in the Bin</p>
        <p className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>Restore puts a result back on its prompt. Emptying deletes them for good.</p>
        <button type="button" onClick={onEmpty} className="ml-auto h-8 px-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5" style={{ background: "var(--sos-danger-bg)", color: "var(--sos-danger-text)" }}><Trash2 className="w-3.5 h-3.5" />Empty Bin</button>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2.5">
        {rows.map((b) => {
          const video = isVideoUrl(b.item.url, b.item.kind as string | undefined);
          return (
            <div key={b.prompt.id + b.item.binned_at + b.item.url} className="rounded-2xl overflow-hidden" style={{ background: "var(--sos-surface-2)" }}>
              <div className="relative aspect-video bg-black/30">
                {video ? <video src={b.item.url} preload="metadata" muted playsInline className="w-full h-full object-cover opacity-80" /> : <img src={(b.item.thumb as string) || b.item.url} alt="" loading="lazy" className="w-full h-full object-cover opacity-80" />}
                <span className="absolute left-2 top-2 h-6 px-2 rounded-full text-[10.5px] font-semibold inline-flex items-center gap-1 text-white" style={{ background: "rgb(8 10 18 / .55)" }}>{video ? <Film className="w-3 h-3" /> : <ImageIcon className="w-3 h-3" />}{b.prompt.code}</span>
              </div>
              <div className="p-2.5">
                <p className="text-[12px] font-semibold truncate" style={{ color: "var(--sos-text-1)" }} title={b.prompt.title}>{b.prompt.title}</p>
                <p className="text-[11px] truncate" style={{ color: "var(--sos-text-3)" }}>Deleted {new Date(b.item.binned_at).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}{b.item.hub_asset_id ? " · was sent to Hub" : ""}</p>
                <div className="mt-2 flex items-center gap-1.5">
                  <button type="button" onClick={() => onRestore(b)} className="h-7 px-3 rounded-full text-[11.5px] font-semibold inline-flex items-center gap-1" style={{ background: "var(--sos-primary-fill)", color: "var(--sos-on-primary, #fff)" }}><RotateCcw className="w-3 h-3" />Restore</button>
                  <button type="button" onClick={() => onDelete(b)} className="h-7 px-2.5 rounded-full text-[11.5px] font-semibold" style={{ color: "var(--sos-danger-text)" }} title="Delete for good">Delete</button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

/** Refresh with visible status: the icon spins while loading, then confirms ("Refreshed") or reports a failure. */
const RefreshButton: React.FC<{ onRefresh: () => Promise<boolean>; syncedAt: number | null }> = ({ onRefresh, syncedAt }) => {
  const [state, setState] = useState<"idle" | "busy" | "done" | "fail">("idle");
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 30000); return () => clearInterval(t); }, []);
  useEffect(() => { if (state !== "done" && state !== "fail") return; const t = setTimeout(() => setState("idle"), 2200); return () => clearTimeout(t); }, [state]);
  const run = async () => {
    if (state === "busy") return;
    setState("busy");
    const started = Date.now();
    let ok = false;
    try { ok = await onRefresh(); } catch { ok = false; }
    await new Promise((r) => setTimeout(r, Math.max(0, 650 - (Date.now() - started)))); // long enough to see the spin
    setState(ok ? "done" : "fail");
  };
  const ago = syncedAt ? Math.round((Date.now() - syncedAt) / 60000) : null;
  const when = ago === null ? "" : ago < 1 ? "just now" : `${ago}m ago`;
  const label = state === "busy" ? "Refreshing…" : state === "done" ? "Refreshed" : state === "fail" ? "Couldn't refresh" : "Refresh";
  const tone = state === "done" ? "var(--sos-ok-text)" : state === "fail" ? "var(--sos-danger-text)" : undefined;
  const icon = (
    <AnimatePresence mode="wait" initial={false}>
      <motion.span key={state === "done" ? "ok" : state === "fail" ? "x" : "r"} className="grid place-items-center" initial={{ scale: 0.5, opacity: 0, rotate: -40 }} animate={{ scale: 1, opacity: 1, rotate: 0 }} exit={{ scale: 0.5, opacity: 0 }} transition={{ duration: 0.18 }}>
        {state === "done" ? <Check className="w-4 h-4" /> : state === "fail" ? <X className="w-4 h-4" /> : <RefreshCw className={`w-4 h-4 ${state === "busy" ? "sos-spin-refresh" : ""}`} />}
      </motion.span>
    </AnimatePresence>
  );
  const title = `${label}${when ? ` · last updated ${when}` : ""}`;
  return (
    <>
      <button type="button" onClick={run} aria-label={label} title={title} aria-busy={state === "busy"} className="sos-jelly sos-jelly-ghost min-[1400px]:hidden w-9 h-9 grid place-items-center" style={{ color: tone }}>{icon}</button>
      <span className="hidden min-[1400px]:inline-flex" title={title} aria-live="polite">
        <Btn icon={icon} onClick={run} aria-label={label} aria-busy={state === "busy"} style={tone ? { color: tone } : undefined}>
          <span className="inline-flex items-baseline gap-1.5">{label}{state === "idle" && when && <span className="text-[11px] font-medium opacity-60">· {when}</span>}</span>
        </Btn>
      </span>
    </>
  );
};

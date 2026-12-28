import { useTouch } from "../touch/touch";
import "./PromptEditorContrast.css";
import { WorkspaceCount } from "./WorkspaceCount";
/**
 * Prompt composer: unlimited-length editor with live @image1 / @video1 / @audio1 highlighting and
 * @-autocomplete from the prompt's references, a reference tray that counts against the chosen
 * model's limits, and the shot settings. References are links or MCP media ids — never stored files.
 */
import { ThemedSelect } from "./ThemedSelect";
import { createPortal } from "react-dom";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { AlertTriangle, AtSign, Check, ChevronDown, Coins, Copy, FolderOpen, Infinity as InfinityIcon, Moon, ExternalLink, Film, Image as ImageIcon, Music2, Plus, RefreshCw, Server, X } from "lucide-react";
import { ActivePill, EASE } from "../motion";
import { ReferenceShelf, StudioPreviewLink, VideoPoster, isVideoUrl, mediaName, type LibItem } from "./MediaLibrary";
import { studioVideoPreview } from "./studioVideoPreview";
import { fuserMediaKind, fuserMediaSockets, fuserSocketLabel } from "../prompts/fuserSchema";
import { MENTION_RE, MODELS, creditsFor, mentionKey, modelById, nextKey, refUsage, reorderRefs, remapMentions, roleOf, specFromRow, type McpModelRow, type ModelSpec, type PromptRef, type RefType } from "../prompts/models";
import { fitRun } from "../prompts/runSettings";
import { supabase } from "../../lib/supabase";
import { studioApi } from "../api";
import { readStoredUidSync, useAuthUid } from "../prompts/workspaceRestore";
import { readDisplayCache, writeDisplayCache } from "./scopedDisplayCache";
import { fmtCredits, useMcpBalances } from "./mcpBalance";

export type Kind = "image" | "video";
export type Tool = "higgsfield" | "pixverse" | "any";
export interface ComposerValue {
  title: string; kind: Kind; tool: Tool; prompt: string; negative: string;
  model: string; aspect: string; duration: string; resolution: string; references: PromptRef[];
  mcp?: string; // studio_mcp_servers.id that runs this prompt ("" = any)
  free?: boolean; // run on the MCP's free mode for this model: Higgsfield Unlimited / PixVerse Relax
}

/* ---------- MCP catalog: enabled servers + their models (studio_mcp_models) ---------- */
export interface McpServerLite { id: string; name: string; url: string; enabled: boolean }
type Spec = ReturnType<typeof specFromRow>;
type Catalog = { servers?: McpServerLite[]; rows?: McpModelRow[]; serversAt?: number; modelsAt?: number };
const catalogs = new Map<string, Catalog>();
const catalogListeners = new Set<() => void>();
const catalogRequests = new Map<string, Promise<void>>();
const anonymousCatalog: Catalog = {};
function readCatalog(uid: string | null): Catalog {
  if (!uid) return anonymousCatalog;
  if (!catalogs.has(uid)) catalogs.set(uid, { servers: readDisplayCache("mcp-servers", uid, 30 * 60_000) });
  return catalogs.get(uid)!;
}
function catalogRequest(uid: string, key: "servers" | "models", force: boolean) {
  if (!supabase) return Promise.resolve();
  const before = readCatalog(uid);
  if (!force && Date.now() - (key === "servers" ? before.serversAt || 0 : before.modelsAt || 0) < 60_000) return Promise.resolve();
  const id = uid + ":" + key;
  const pending = catalogRequests.get(id);
  if (pending) return pending;
  const db = supabase;
  const run = (async () => {
    if (key === "servers") {
      const { data, error } = await db.from("studio_mcp_servers").select("id,name,url,enabled").eq("enabled", true).eq("purpose", "generate").order("position");
      if (error || !data || readStoredUidSync() !== uid) return;
      const servers = data as McpServerLite[];
      catalogs.set(uid, { ...readCatalog(uid), servers, serversAt: Date.now() });
      // No endpoint URLs or credential fields in the persisted display snapshot.
      writeDisplayCache("mcp-servers", uid, servers.map(({ id, name, enabled }) => ({ id, name, enabled, url: "" })));
    } else {
      const { data, error } = await db.from("studio_mcp_models").select("*").eq("enabled", true).order("position");
      if (error || !data || readStoredUidSync() !== uid) return;
      catalogs.set(uid, { ...readCatalog(uid), rows: data as McpModelRow[], modelsAt: Date.now() });
    }
    catalogListeners.forEach((listener) => listener());
  })().catch(() => {}).finally(() => catalogRequests.delete(id));
  catalogRequests.set(id, run);
  return run;
}
const NO_SERVERS: McpServerLite[] = [];
const NO_MODELS: McpModelRow[] = [];
export function useMcpCatalog(includeModels = true) {
  const uid = useAuthUid();
  const [, notify] = useState(0);
  useEffect(() => { const l = () => notify((v) => v + 1); catalogListeners.add(l); return () => { catalogListeners.delete(l); }; }, []);
  const load = useCallback(async (force = true) => {
    if (!uid) return;
    await Promise.all([catalogRequest(uid, "servers", force), includeModels ? catalogRequest(uid, "models", force) : undefined]);
  }, [uid, includeModels]);
  useEffect(() => { void load(false); }, [load]);
  const cache = readCatalog(uid);
  return { servers: cache.servers ?? NO_SERVERS, rows: cache.rows ?? NO_MODELS, reload: load, loaded: cache.servers != null, verified: cache.serversAt != null, modelsVerified: cache.modelsAt != null };
}
export const toolFor = (name?: string): Tool => (/higgsfield/i.test(name || "") ? "higgsfield" : /pixverse/i.test(name || "") ? "pixverse" : "any");
/** Models a given MCP offers for a kind — its synced catalog, else the built-in fallback list. */
export function modelsFor(server: McpServerLite | undefined, rows: McpModelRow[], kind: Kind): Spec[] {
  if (server) {
    // Fuser exposes canvas tools separately from model nodes. Never display generic tools or built-in fallbacks.
    if (/fuser\.studio/i.test(server.url || "") || /^fuser$/i.test(server.name)) return rows.filter(r=>r.server_id===server.id&&r.kind===kind&&/^[A-Z][A-Za-z0-9_]*Node$/.test(r.model_id)&&! /^(Text|Image|Video|Audio|Mesh|Utility|Recipe|Group|Note|Number|Boolean|Chat|Prompt|List|Join|Split|Concat|Output|Input|Primitive|Sticky|Comment)Node$/.test(r.model_id)).map(r=>specFromRow(r,server.name));
    const own = rows.filter((r) => r.server_id === server.id && r.kind === kind).map((r) => specFromRow(r, server.name));
    if (own.length) return own;
    // Agent MCPs (Descript): the AI model that drives its editor makes either kind.
    const agent = rows.filter((r) => r.server_id === server.id && r.kind === "agent").map((r) => ({ ...specFromRow(r, server.name), kind, note: `Agent Underlord runs on ${r.label}${r.notes && /cost: (\w+)/.test(r.notes) ? ` · ${/cost: (\w+)/.exec(r.notes)![1]} cost` : ""}` }));
    if (agent.length) return agent as Spec[];
    const via = toolFor(server.name);
    const fallback = MODELS.filter((m) => m.kind === kind && (via === "any" ? m.via === "Any" : m.via.toLowerCase() === via));
    return (fallback.length ? fallback : MODELS.filter((m) => m.id === "any")) as Spec[];
  }
  return MODELS.filter((m) => m.kind === kind || m.id === "any") as Spec[];
}

const JELLY = { type: "spring" as const, stiffness: 520, damping: 14, mass: 0.6 };
const TYPE_META: Record<RefType, { label: string; icon: React.ReactNode; bg: string; fg: string }> = {
  image: { label: "Image", icon: <ImageIcon className="w-3.5 h-3.5" />, bg: "color-mix(in srgb, var(--sos-primary-fill) 14%, transparent)", fg: "var(--sos-brand)" },
  video: { label: "Video", icon: <Film className="w-3.5 h-3.5" />, bg: "rgba(37,99,235,.14)", fg: "#1D4FD8" },
  audio: { label: "Audio", icon: <Music2 className="w-3.5 h-3.5" />, bg: "rgba(217,119,6,.16)", fg: "#9A4A00" },
};
const inputCls = "w-full rounded-xl px-3.5 py-2.5 text-[13.5px] outline-none border";
const inputStyle: React.CSSProperties = { background: "var(--sos-surface)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" };

export const Btn: React.FC<React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: "primary" | "soft" | "ghost"; icon?: React.ReactNode; size?: "sm" | "md" }> = ({ tone = "soft", icon, size = "md", children, className, ...rest }) => {
  const reduce = useReducedMotion();
  return (
    <motion.button
      type="button"
      whileHover={reduce || rest.disabled ? undefined : { scale: 1.035, y: -1 }}
      whileTap={reduce || rest.disabled ? undefined : { scale: 0.92 }}
      transition={JELLY}
      {...(rest as any)}
      className={`sos-pill-btn sos-shimmer ${tone === "primary" ? "sos-glow-primary" : ""} ${size === "sm" ? "h-8 px-3 text-[12px]" : "h-10 px-4 text-[13px]"} rounded-full font-semibold inline-flex items-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed ${className || ""}`}
      style={tone === "primary" ? { background: "var(--sos-primary-fill)", color: "#fff" } : tone === "ghost" ? { background: "transparent", color: "var(--sos-text-2)" } : { background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }}
    >
      <span className="relative z-[3] inline-flex items-center gap-1.5">{icon}{children}</span>
    </motion.button>
  );
};

export const Pills = <T extends string>({ id, value, options, onChange, loading }: { id: string; value: T; options: { id: T; label: string; count?: number | null }[]; onChange: (v: T) => void; loading?: boolean }) => (
  <div className="inline-flex max-w-full overflow-x-auto p-1 rounded-full gap-0.5" style={{ background: "var(--sos-surface-2)", scrollbarWidth: "none" }}>
    {options.map((o) => (
      <button key={o.id} type="button" onClick={() => onChange(o.id)} aria-pressed={value === o.id} className="relative shrink-0 whitespace-nowrap h-8 px-3 sm:px-3.5 rounded-full text-[12.5px] font-semibold transition-colors" style={{ color: value === o.id ? "var(--sos-on-primary, #fff)" : "var(--sos-text-2)" }}>
        {value === o.id && <ActivePill layoutId={id} style={{ background: "var(--sos-primary-fill)", boxShadow: "0 6px 16px -8px color-mix(in srgb, var(--sos-primary-fill) 70%, transparent)" }} />}
        <span className="relative z-[1] inline-flex items-center gap-1.5">{o.label}{o.count !== undefined && <WorkspaceCount value={o.count} pending={loading} className="opacity-75" />}</span>
      </button>
    ))}
  </div>
);

/* ---------- highlighted text (read-only) ---------- */
function splitMentions(text: string) {
  const out: { t: string; key?: string }[] = [];
  let last = 0;
  for (const m of text.matchAll(MENTION_RE)) {
    const i = m.index ?? 0;
    if (i > last) out.push({ t: text.slice(last, i) });
    out.push({ t: m[0], key: mentionKey(m[1], m[2]) });
    last = i + m[0].length;
  }
  if (last < text.length) out.push({ t: text.slice(last) });
  return out;
}
const mentionStyle = (known: boolean, type?: string): React.CSSProperties => {
  const meta = TYPE_META[(type as RefType) || "image"];
  return known
    ? { background: meta.bg, color: meta.fg, borderRadius: 6, boxShadow: `0 0 0 2px ${meta.bg}`, fontWeight: 600 }
    : { background: "var(--sos-danger-bg)", color: "var(--sos-danger-text)", borderRadius: 6, boxShadow: "0 0 0 2px var(--sos-danger-bg)", fontWeight: 600 };
};

export const MentionText: React.FC<{ text: string; refs: PromptRef[]; className?: string; style?: React.CSSProperties }> = ({ text, refs, className, style }) => {
  const keys = new Set(refs.map((r) => r.key));
  return (
    <p className={className} style={style}>
      {splitMentions(text).map((p, i) => (p.key ? <span key={i} style={mentionStyle(keys.has(p.key), p.key.replace(/\d+$/, ""))} title={keys.has(p.key) ? refs.find((r) => r.key === p.key)?.label || p.key : `${p.key} isn't attached`}>{p.t}</span> : <React.Fragment key={i}>{p.t}</React.Fragment>))}
    </p>
  );
};

/* ---------- editor with highlight backdrop + @ autocomplete ---------- */
const EDITOR_TEXT = "sos-editor-text text-[14px] leading-[1.7] pl-4 pr-12 py-3.5 whitespace-pre-wrap break-words font-[inherit] tracking-normal";

/** One-tap copy of a whole prompt — sits in the top-right corner of a prompt box. */
export const CopyTextButton: React.FC<{ text: string; className?: string; label?: string }> = ({ text, className = "", label = "Copy prompt" }) => {
  const [done, setDone] = useState(false);
  useEffect(() => { if (!done) return; const t = setTimeout(() => setDone(false), 1600); return () => clearTimeout(t); }, [done]);
  return (
    <button type="button" disabled={!text.trim()} onMouseDown={(e) => e.preventDefault()}
      onClick={async (e) => {
        e.stopPropagation();
        try { await navigator.clipboard.writeText(text); } catch {
          const t = document.createElement("textarea"); t.value = text; document.body.appendChild(t); t.select(); try { document.execCommand("copy"); } catch { /* blocked */ } t.remove();
        }
        setDone(true);
      }}
      className={`z-10 h-8 w-8 rounded-full grid place-items-center border transition-colors disabled:opacity-40 ${className}`}
      style={{ background: done ? "var(--sos-primary-fill)" : "var(--sos-surface)", borderColor: done ? "var(--sos-primary)" : "var(--sos-border)", color: done ? "#fff" : "var(--sos-text-2)" }}
      aria-label={done ? "Copied" : label} title={done ? "Copied" : label}>
      <AnimatePresence initial={false} mode="wait">
        <motion.span key={done ? "y" : "n"} initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.6, opacity: 0 }} transition={{ duration: 0.15 }}>
          {done ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
        </motion.span>
      </AnimatePresence>
    </button>
  );
};

/**
 * Horizontal row that scrolls by touch to its last item. It is excluded from the prompt pager's swipe (data-no-swipe),
 * contains horizontal overscroll (no page shift / browser back), and shows fades plus a "+N" button while items are
 * offscreen. Taps on items still work: browsers don't fire click after a scroll gesture.
 */
export const HScrollRow: React.FC<{ count: number; children: React.ReactNode; compact?: boolean }> = ({ count, children, compact = false }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ l: false, r: false, hidden: 0 });
  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const right = el.scrollLeft + el.clientWidth;
    const box = el.getBoundingClientRect();
    let hidden = 0;
    for (const c of Array.from(el.children) as HTMLElement[]) { const r = c.getBoundingClientRect(); if (r.right > box.right + 2) hidden++; }
    setEdge((old) => { const l = el.scrollLeft > 4, r = right < el.scrollWidth - 4; return old.l === l && old.r === r && old.hidden === hidden ? old : { l, r, hidden }; });
  }, []);
  useLayoutEffect(() => { update(); }, [count, update]);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update); ro.observe(el);
    return () => ro.disconnect();
  }, [update]);
  const nudge = (d: 1 | -1) => ref.current?.scrollBy({ left: d * Math.max(140, ref.current.clientWidth * 0.8), behavior: "smooth" });
  return (
    <div className={compact ? "sos-ws-ref-scroll" : "relative min-w-0 max-w-full"}>
      <motion.div ref={ref} layoutScroll data-no-swipe tabIndex={compact ? 0 : undefined} role={compact ? "region" : undefined} aria-label={compact ? "Attached references" : undefined} onScroll={update}
        className="flex gap-2 overflow-x-auto pb-1 sos-scroll-thin"
        style={{ overscrollBehaviorX: "contain", touchAction: "pan-x pan-y", scrollSnapType: "x proximity", WebkitOverflowScrolling: "touch" } as React.CSSProperties}>
        {children}
      </motion.div>
      {!compact && edge.l && <span aria-hidden className="pointer-events-none absolute left-0 top-0 bottom-1 w-6" style={{ background: "linear-gradient(90deg, var(--sos-surface), transparent)" }} />}
      {compact && (edge.r || edge.l) && <button type="button" onClick={() => nudge(edge.r ? 1 : -1)} className="sos-ws-ref-more" aria-label={edge.r ? `Show next references, ${edge.hidden} more` : "Show previous references"}>{edge.r ? `+${edge.hidden || 1}` : "‹"}</button>}
      {!compact && edge.r && (
        <>
          <span aria-hidden className="pointer-events-none absolute right-0 top-0 bottom-1 w-12" style={{ background: "linear-gradient(270deg, var(--sos-surface), transparent)" }} />
          <button type="button" onClick={() => nudge(1)} className="absolute right-1 top-1/2 -translate-y-1/2 h-7 min-w-7 px-2 rounded-full text-[11px] font-bold sos-tabular shadow"
            style={{ background: "var(--sos-surface)", color: "var(--sos-text-1)", border: "1px solid var(--sos-border)" }} aria-label={`${edge.hidden} more reference${edge.hidden === 1 ? "" : "s"} — scroll right`}>
            {edge.hidden > 0 ? `+${edge.hidden}` : "›"}
          </button>
        </>
      )}
    </div>
  );
};

export const MentionEditor: React.FC<{ value: string; onChange: (v: string) => void; refs: PromptRef[]; placeholder?: string; autoFocus?: boolean; onRequestRef?: (t: RefType) => void }> = ({ value, onChange, refs, placeholder, autoFocus, onRequestRef }) => {
  const ta = useRef<HTMLTextAreaElement>(null);
  const [menu, setMenu] = useState<{ start: number; query: string; x: number; y: number } | null>(null);
  const mirror = useRef<HTMLDivElement>(null);
  const [hi, setHi] = useState(0);
  const keys = new Set(refs.map((r) => r.key));

  // Desktop: the box grows with the text (unchanged). Touch screens: it grows up to about half the visible screen,
  // then scrolls inside itself, so a long prompt can be swiped from first line to last and the caret stays in view
  // above the on-screen keyboard. The highlight layer follows the textarea's scroll position.
  const coarse = useMemo(() => typeof window !== "undefined" && !!window.matchMedia?.("(hover: none) and (pointer: coarse)").matches, []);
  const overlay = useRef<HTMLDivElement>(null);
  const [vh, setVh] = useState(() => (typeof window !== "undefined" ? window.visualViewport?.height || window.innerHeight : 800));
  useEffect(() => {
    if (!coarse) return;
    const vv = window.visualViewport;
    const on = () => setVh(vv?.height || window.innerHeight);
    vv?.addEventListener("resize", on); window.addEventListener("resize", on);
    return () => { vv?.removeEventListener("resize", on); window.removeEventListener("resize", on); };
  }, [coarse]);
  const syncScroll = () => { const el = ta.current; if (el && overlay.current) overlay.current.scrollTop = el.scrollTop; };
  useLayoutEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = "auto";
    const full = Math.max(el.scrollHeight, 168);
    const cap = coarse ? Math.max(168, Math.round(vh * 0.55)) : Infinity;
    el.style.height = `${Math.min(full, cap)}px`;
    el.style.overflowY = full > cap ? "auto" : "hidden";
    syncScroll();
  }, [value, coarse, vh]); // eslint-disable-line react-hooks/exhaustive-deps

  const options = useMemo(() => {
    if (!menu) return [];
    const q = menu.query.toLowerCase().replace(/\s/g, "");
    return refs.filter((r) => !q || r.key.startsWith(q) || (r.label || "").toLowerCase().includes(q));
  }, [menu, refs]);

  const detect = () => {
    const el = ta.current;
    if (!el) return;
    const upto = el.value.slice(0, el.selectionStart);
    const m = /@([a-z]*\s?\d*)$/i.exec(upto);
    if (m && (m.index === 0 || /\s|[(\[,]/.test(upto[m.index - 1]))) {
      // Measure where the "@" sits by laying the text out in an invisible mirror with the same metrics.
      let x = 16, y = 40;
      const mr = mirror.current;
      if (mr) {
        mr.textContent = el.value.slice(0, m.index);
        const mark = document.createElement("span");
        mark.textContent = "@";
        mr.appendChild(mark);
        x = mark.offsetLeft;
        y = mark.offsetTop - el.scrollTop + mark.offsetHeight + 6;
      }
      const maxX = Math.max(8, el.clientWidth - 300);
      setMenu({ start: m.index, query: m[1], x: Math.min(Math.max(8, x - 8), maxX), y });
      setHi(0);
    } else setMenu(null);
  };
  const insert = (key: string) => {
    const el = ta.current;
    if (!el || !menu) return;
    const before = value.slice(0, menu.start);
    const after = value.slice(el.selectionStart);
    const next = `${before}@${key}${after.startsWith(" ") ? "" : " "}${after}`;
    onChange(next);
    setMenu(null);
    const pos = before.length + key.length + 2;
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(pos, pos); });
  };

  const chars = value.length;
  const words = value.trim() ? value.trim().split(/\s+/).length : 0;
  const missing = Array.from(new Set(splitMentions(value).filter((p) => p.key && !keys.has(p.key)).map((p) => p.key!)));

  return (
    <div className="relative">
      <div className="sos-prompt-editor relative rounded-2xl border" style={{ borderColor: "var(--sos-border)" }}>
        <div ref={overlay} aria-hidden className={`sos-prompt-editor-highlight absolute inset-0 pointer-events-none overflow-hidden ${EDITOR_TEXT}`}>
          {splitMentions(value).map((p, i) => p.key
            ? <span key={i} data-ref-highlight={keys.has(p.key) ? p.key.replace(/\d+$/, "") : "missing"}>{p.t}</span>
            : <React.Fragment key={i}>{p.t}</React.Fragment>)}
          {"​"}
        </div>
        <div ref={mirror} aria-hidden className={`absolute inset-0 invisible pointer-events-none overflow-hidden ${EDITOR_TEXT}`} />
        <CopyTextButton text={value} className="absolute top-2 right-2" />
        <textarea
          ref={ta}
          aria-label="Prompt"
          placeholder={placeholder}
          autoFocus={autoFocus}
          value={value}
          spellCheck
          onChange={(e) => { onChange(e.target.value); requestAnimationFrame(detect); }}
          onKeyUp={(e) => { if (!["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape"].includes(e.key)) detect(); }}
          onClick={detect}
          onScroll={syncScroll}
          onBlur={() => setTimeout(() => setMenu(null), 150)}
          onKeyDown={(e) => {
            if (!menu) return;
            if (e.key === "Escape") { setMenu(null); return; }
            if (!options.length) return;
            if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => (h + 1) % options.length); }
            if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => (h - 1 + options.length) % options.length); }
            if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); insert(options[hi].key); }
          }}
          data-no-swipe
          className={`sos-prompt-editor-input relative block w-full bg-transparent outline-none resize-none overflow-hidden ${EDITOR_TEXT}`}
          // contain: reaching the first/last line doesn't drag the page behind; pan-y: vertical swipes scroll the text
          style={{ overscrollBehavior: "contain", touchAction: "pan-y", WebkitOverflowScrolling: "touch" } as React.CSSProperties}
        />
      </div>

      <AnimatePresence>
        {menu && (
          <motion.div initial={{ opacity: 0, y: -4, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -4, scale: 0.98 }} transition={{ duration: 0.16, ease: EASE }}
            className="absolute z-30 w-[min(300px,calc(100%-16px))] p-1.5 rounded-2xl border max-h-[280px] overflow-y-auto" style={{ left: menu.x, top: menu.y, background: "var(--sos-surface)", borderColor: "var(--sos-border)", boxShadow: "var(--sos-shadow-hover)" }}>
            <p className="px-2 pt-1 pb-1.5 text-[11px] font-semibold uppercase tracking-wide" style={{ color: "var(--sos-text-3)" }}>References</p>
            {options.length === 0 && (
              <div className="px-2 pb-1.5 text-[12.5px]" style={{ color: "var(--sos-text-2)" }}>
                No matching reference.
                {onRequestRef && <span className="inline-flex gap-1 ml-1">{(["image", "video", "audio"] as RefType[]).map((t) => <button key={t} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { setMenu(null); onRequestRef(t); }} className="font-semibold underline" style={{ color: "var(--sos-primary)" }}>+{t}</button>)}</span>}
              </div>
            )}
            {options.map((r, i) => (
              <button key={r.key} type="button" onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setHi(i)} onClick={() => insert(r.key)}
                className="relative w-full flex items-center gap-2.5 px-2 py-1.5 rounded-xl text-left">
                {hi === i && <motion.span layoutId="mention-hi" className="absolute inset-0 rounded-xl" style={{ background: "var(--sos-surface-2)" }} transition={{ duration: 0.15, ease: EASE }} />}
                <RefThumb r={r} size={32} />
                <span className="relative min-w-0 flex-1">
                  <span className="block text-[13px] font-semibold" style={{ color: TYPE_META[r.type].fg }}>@{r.key}</span>
                  <span className="block text-[11.5px] truncate" style={{ color: "var(--sos-text-3)" }}>{r.label || r.url || r.media_id}</span>
                </span>
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5 px-1 text-[11.5px]" style={{ color: "var(--sos-text-3)" }}>
        <span className="inline-flex items-center gap-1"><AtSign className="w-3 h-3" /> Type @ to mention a reference</span>
        <span className="sos-tabular">{words} words · {chars.toLocaleString()} characters · no limit</span>
        {missing.length > 0 && <span className="inline-flex items-center gap-1 font-semibold" style={{ color: "var(--sos-danger-text)" }}><AlertTriangle className="w-3 h-3" /> Not attached: {missing.map((k) => `@${k}`).join(", ")}</span>}
      </div>
    </div>
  );
};

/* ---------- references ---------- */
export const RefThumb: React.FC<{ r: PromptRef; size?: number }> = ({ r, size = 56 }) => {
  const meta = TYPE_META[r.type];
  const s = { width: size, height: size };
  if (r.url && r.type === "image") return (
    <span className="relative rounded-xl overflow-hidden shrink-0 grid place-items-center" style={{ ...s, background: meta.bg, color: meta.fg }}>
      {meta.icon}
      <img src={r.url} alt="" loading="lazy" className="absolute inset-0 w-full h-full object-cover" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }} />
    </span>
  );
  if (r.url && r.type === "video") return <span className="relative rounded-xl overflow-hidden shrink-0" style={s}><VideoPoster src={r.url} thumb={studioVideoPreview(r.url)?.poster} fit="contain" /></span>;
  return <span className="relative rounded-xl grid place-items-center shrink-0" style={{ ...s, background: meta.bg, color: meta.fg }}>{meta.icon}</span>;
};

/** Larger preview of a reference while hovered: real shape, full name, kept on screen, never blocks the pointer. */
const RefPeek: React.FC<{ r: PromptRef; rect: DOMRect; hold: () => void; dismiss: () => void }> = ({ r, rect, hold, dismiss }) => {
  const W = 220, gap = 10;
  const left = Math.max(8, Math.min(window.innerWidth - W - 8, rect.left + rect.width / 2 - W / 2));
  const above = rect.top > 260;
  const host = (document.querySelector(".studio-os-root") as HTMLElement) || document.body;
  return createPortal(
    <div className="sos-ref-peek" aria-hidden="true" onMouseEnter={hold} onMouseLeave={dismiss} style={{ left, width: W, ...(above ? { bottom: window.innerHeight - rect.top + gap } : { top: rect.bottom + gap }) }}>
      <div className="sos-ref-peek-media">
        {r.url && r.type === "image" ? <img src={r.url} alt="" /> : r.url && r.type === "video" ? <VideoPoster src={r.url} thumb={studioVideoPreview(r.url)?.poster} fit="contain" /> : <span className="grid place-items-center w-full h-full" style={{ color: TYPE_META[r.type].fg }}>{TYPE_META[r.type].icon}</span>}
      </div>
      <p className="sos-ref-peek-name"><b>@{r.key}</b> {r.label || r.media_id || "Reference"}</p>
    </div>, host);
};

const ReferenceTrayImpl: React.FC<{ refs: PromptRef[]; model: ModelSpec; onChange?: (r: PromptRef[]) => void; onMention?: (key: string) => void; addType?: RefType | null; onAddTypeHandled?: () => void; compact?: boolean; /** Always show each reference's picture. */ pictures?: boolean; aside?: React.ReactNode; onFromMedia?: () => void; onSwap?: (key: string) => void; onReorder?: (refs: PromptRef[], map: Record<string, string>) => void }> = ({ refs, model, onChange, onMention, addType, onAddTypeHandled, compact = false, pictures: always, aside, onFromMedia, onSwap, onReorder }) => {
  const [peek, setPeek] = useState<{ r: PromptRef; rect: DOMRect } | null>(null);
  const peekTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refDialog = useRef<HTMLDialogElement>(null);
  const [detail, setDetail] = useState<{ ref: PromptRef; rolesOnly: boolean } | null>(null);
  const [chooseType, setChooseType] = useState(false);
  const addMenuId = React.useId();
  const holdPeek = () => { if (peekTimer.current) clearTimeout(peekTimer.current); };
  const peekOff = () => { holdPeek(); setPeek(null); };
  const leavePeek = () => { holdPeek(); peekTimer.current = setTimeout(() => setPeek(null), 150); };
  const peekOn = (r: PromptRef, el: HTMLElement, delay = 240) => {
    holdPeek();
    setPeek(null);
    peekTimer.current = setTimeout(() => {
      if (el.isConnected) setPeek({ r, rect: el.getBoundingClientRect() });
    }, delay);
  };
  useEffect(() => {
    const clear = () => { if (peekTimer.current) clearTimeout(peekTimer.current); setPeek(null); };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") clear(); };
    if (!compact) return;
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", clear);
    window.addEventListener("scroll", clear, true);
    return () => {
      if (peekTimer.current) clearTimeout(peekTimer.current);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", clear);
      window.removeEventListener("scroll", clear, true);
    };
  }, [compact]);
  const detailTitle = React.useId();
  const openDetail = (r: PromptRef, rolesOnly = false) => {
    peekOff();
    setDetail({ ref: r, rolesOnly });
    refDialog.current?.showModal();
  };
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const [adding, setAdding] = useState<RefType | null>(null);

  const [link, setLink] = useState("");
  const [label, setLabel] = useState("");
  const [source, setSource] = useState("higgsfield");
  React.useEffect(() => { if (addType) { setAdding(addType); onAddTypeHandled?.(); } }, [addType, onAddTypeHandled]);
  const u = refUsage(refs, model);
  const editable = Boolean(onChange);
  const isUrl = /^https:\/\/\S+$/.test(link.trim());
  const touch = useTouch(), pictures = always || touch; // touch screens: every reference shows its picture
  const density = refs.length >= 10 ? "micro" : refs.length >= 7 ? "dense" : "standard";
  const roles = [["image_references", "R", "Reference image"], ["start_image", "F", "First frame"], ["end_image", "L", "Last frame"]] as const;
  const setRole = (key: string, role: (typeof roles)[number][0]) => onChange?.(refs.map((x) =>
    x.key === key ? { ...x, role } : role !== "image_references" && roleOf(x) === role ? { ...x, role: "image_references" } : x));
  const detailRef = detail && refs.find((r) => r.key === detail.ref.key);
  const fuserRole = (r: PromptRef) => model.fuserSchema && <label className="block text-xs mt-2">Fuser input socket
    <select aria-label={`Fuser socket for @${r.key}`} value={r.fuser_socket||""} disabled={!editable} className="block w-full rounded-lg p-1.5" style={{background:"var(--sos-surface-2)",color:"var(--sos-text-1)"}} onChange={e=>onChange?.(refs.map(x=>x.key===r.key?{...x,fuser_socket:e.target.value||undefined}:x))}>
      <option value="">Auto (only if unambiguous)</option>
      {fuserMediaSockets(model.fuserSchema).filter(i=>fuserMediaKind(i)===r.type).map(i=><option key={i.id} value={i.id} title={i.description}>{fuserSocketLabel(i)}</option>)}
      {r.fuser_socket&&!fuserMediaSockets(model.fuserSchema).some(i=>i.id===r.fuser_socket&&fuserMediaKind(i)===r.type)&&<option value={r.fuser_socket}>Invalid · reassign {r.fuser_socket}</option>}
    </select></label>;
  const frameOptions = (r: PromptRef) => r.type === "image" && (editable || roleOf(r) !== "image_references") && model.frames !== false;
  const roleKeyboard = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const dir = ["ArrowRight", "ArrowDown"].includes(event.key) ? 1 : ["ArrowLeft", "ArrowUp"].includes(event.key) ? -1 : 0;
    if (!dir || !editable) return;
    const radios = Array.from(event.currentTarget.querySelectorAll("[role=radio]")) as HTMLButtonElement[];
    const index = radios.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    event.preventDefault();
    event.stopPropagation();
    const next = radios[(index + dir + radios.length) % radios.length];
    next.focus();
    next.click();
  };

  const add = () => {
    if (!adding || !link.trim()) return;
    const r: PromptRef = { key: nextKey(refs, adding), type: adding, label: label.trim() || undefined, source };
    if (isUrl) r.url = link.trim(); else r.media_id = link.trim();
    if (adding === "image") r.role = "image_references";
    onChange?.([...refs, r]);
    setLink(""); setLabel(""); setAdding(null);
  };

  return (
    <div className={compact ? "sos-ws-ref-preview" : "space-y-2.5"} data-density={compact ? density : undefined}>
      <div className={`flex flex-wrap items-center gap-2 ${compact ? "sos-ws-ref-toolbar" : ""}`}>
        {!compact && (["image", "video", "audio"] as RefType[]).map((t) => {
          const lim = model.limits[t];
          if (lim === 0 && !u.count[t]) return null;
          const over = u.count[t] > lim;
          const pct = Math.min(100, lim >= 99 ? (u.count[t] ? 20 : 0) : (u.count[t] / Math.max(lim, 1)) * 100);
          return (
            <button key={t} type="button" disabled={!editable || u.count[t] >= lim} onClick={() => setAdding(adding === t ? null : t)}
              aria-label={`Add ${TYPE_META[t].label.toLowerCase()} reference, ${u.count[t]} attached${lim < 99 ? ` of ${lim}` : ""}`}
              aria-expanded={adding === t}
              title={`${TYPE_META[t].label} references: ${u.count[t]}${lim < 99 ? ` / ${lim}` : ""}`}
              className="sos-ws-ref-type sos-pill-btn relative h-9 pl-2.5 pr-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5 overflow-hidden disabled:cursor-default"
              style={{ background: over ? "var(--sos-danger-bg)" : "var(--sos-surface-2)", color: over ? "var(--sos-danger-text)" : "var(--sos-text-1)", boxShadow: adding === t ? `inset 0 0 0 1.5px ${TYPE_META[t].fg}` : undefined }}>
              <span className="absolute left-0 bottom-0 h-[3px] transition-all duration-500" style={{ width: `${pct}%`, background: TYPE_META[t].fg, opacity: 0.6 }} />
              <span className="w-5 h-5 rounded-full grid place-items-center" style={{ background: TYPE_META[t].bg, color: TYPE_META[t].fg }}>{TYPE_META[t].icon}</span>
              <span className="sos-ws-ref-label">{TYPE_META[t].label}s</span>
              <span className="sos-tabular" style={{ color: over ? "inherit" : "var(--sos-text-3)" }}>{u.count[t]}<span className="sos-ws-ref-limit">{lim < 99 ? `/${lim}` : ""}</span></span>
              {editable && u.count[t] < lim && <Plus className="w-3.5 h-3.5 opacity-60" />}
            </button>
          );
        })}
        <span className={`sos-ws-ref-total text-[11.5px] sos-tabular${u.overTotal ? " is-over" : ""}`} style={{ color: u.overTotal ? "var(--sos-danger-text)" : "var(--sos-text-3)" }}>
          {model.total != null ? `${u.total}/${model.total} total` : ""}{!model.verified ? `${model.total != null ? " · " : ""}check limits` : ""}
        </span>
        {!compact && onFromMedia && <button type="button" onClick={onFromMedia} aria-label="Add references from media" title="Add references from media" className="sos-ws-ref-media sos-pill-btn h-9 px-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5" style={{ background: "var(--sos-violet-soft)", color: "var(--sos-primary)" }}><FolderOpen className="sos-ws-ref-media-icon w-4 h-4" aria-hidden="true" /><Plus className="w-3.5 h-3.5" aria-hidden="true" /><span className="sos-ws-ref-label">From media</span></button>}
        {compact && editable && <div className="sos-ws-ref-add-group" role="group" aria-label={`Add references; ${refs.length} attached`}>
          {onFromMedia && <button type="button" onClick={onFromMedia} aria-label="Add references from media" title="Add from media"><FolderOpen size={14} /><Plus size={11} /></button>}
          <button type="button" aria-label="Choose reference type to add" aria-controls={addMenuId} aria-expanded={chooseType} title="Add by link or media ID"
            onClick={() => setChooseType((open) => !open)}>{!onFromMedia && <Plus size={14} />}<ChevronDown size={13} /></button>
        </div>}
        {aside && <div className="sos-ws-ref-aside">{aside}</div>}
      </div>

      {compact && chooseType && <div className="sos-ws-ref-add-choices" id={addMenuId} onKeyDown={(event) => { if (event.key === "Escape") { setChooseType(false); (event.currentTarget.parentElement?.querySelector('[aria-controls="' + addMenuId + '"]') as HTMLElement | null)?.focus(); } }}>
        {(["image", "video", "audio"] as RefType[]).filter((t) => model.limits[t] > 0 || u.count[t] > 0).map((t) =>
          <button key={t} type="button" disabled={u.count[t] >= model.limits[t]} onClick={() => { setChooseType(false); setAdding(t); }}>
            {TYPE_META[t].icon} {TYPE_META[t].label} <span>{u.count[t]}{model.limits[t] < 99 ? "/" + model.limits[t] : ""}</span>
          </button>)}
        <span>{model.total != null ? `${u.total}/${model.total} total` : ""}{!model.verified ? " · Check limits" : ""}</span>
      </div>}
      <AnimatePresence initial={false}>
        {adding && editable && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.22, ease: EASE }} className="overflow-hidden">
            <div className="rounded-2xl p-3 grid gap-2 sm:grid-cols-[1fr_180px_130px_auto] items-center" style={{ background: "var(--sos-surface-2)" }}>
              <input autoFocus value={link} onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} placeholder={`${TYPE_META[adding].label}: Higgsfield media id, or an https link`} className={`${inputCls} !py-2`} style={inputStyle} />
              <input value={label} onChange={(e) => setLabel(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} placeholder="Label — e.g. Hero face" className={`${inputCls} !py-2`} style={inputStyle} />
              <ThemedSelect value={source} onChange={(e) => setSource(e.target.value)} className={`${inputCls} !py-2`} style={inputStyle}>
                <option value="higgsfield">Higgsfield</option><option value="pixverse">PixVerse</option><option value="link">Link</option>
              </ThemedSelect>
              <div className="flex gap-1.5 justify-end">
                <Btn size="sm" tone="primary" icon={<Plus className="w-3.5 h-3.5" />} disabled={!link.trim()} onClick={add}>Add @{nextKey(refs, adding)}</Btn>
                <button type="button" onClick={() => setAdding(null)} className="p-1.5 rounded-full" style={{ color: "var(--sos-text-3)" }} aria-label="Cancel"><X className="w-4 h-4" /></button>
              </div>
              <p className="sm:col-span-4 text-[11px]" style={{ color: "var(--sos-text-3)" }}>Only the media id or link is saved — the file stays in Higgsfield / PixVerse. Links are imported into Higgsfield at generation time and their media id is saved back.</p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {compact && peek && <RefPeek {...peek} hold={holdPeek} dismiss={leavePeek} />}
      {compact && <dialog ref={refDialog} className="sos-ref-detail" aria-labelledby={detailTitle}
        onClose={() => setDetail(null)} onClick={(event) => { if (event.target === event.currentTarget) refDialog.current?.close(); }}>
        {detail && detailRef && <div className="sos-ref-detail-body">
          <header><h3 id={detailTitle}>@{detailRef.key} <span>{detailRef.label || "Reference"}</span></h3>
            <button autoFocus type="button" aria-label="Close reference preview" onClick={() => refDialog.current?.close()}><X size={17} /></button></header>
          {!detail.rolesOnly && (detailRef.url && detailRef.type === "image" ? <img src={detailRef.url} alt={detailRef.label || "Reference " + detailRef.key} /> :
            detailRef.url && detailRef.type === "video" ? <div className="sos-ref-detail-video"><VideoPoster src={detailRef.url} thumb={studioVideoPreview(detailRef.url)?.poster} fit="contain" /></div> :
            <div className="sos-ref-detail-placeholder">{TYPE_META[detailRef.type].icon}{detailRef.media_id && <span>{detailRef.media_id}</span>}</div>)}
          {frameOptions(detailRef) && <div className="sos-ref-detail-roles" role="radiogroup" aria-label={`Role for @${detailRef.key}`} onKeyDown={roleKeyboard}>
            {roles.map(([role, , title]) => <button key={role} type="button" role="radio" aria-checked={roleOf(detailRef) === role}
              tabIndex={roleOf(detailRef) === role ? 0 : -1} disabled={!editable} onClick={() => setRole(detailRef.key, role)}>{title}</button>)}
          </div>}
          {fuserRole(detailRef)}
          {!detail.rolesOnly && <footer>
            {detailRef.url && <StudioPreviewLink original={detailRef.url} target="_blank" rel="noreferrer"><ExternalLink size={15} /> Open original</StudioPreviewLink>}
            {onSwap && <button type="button" onClick={() => { refDialog.current?.close(); onSwap(detailRef.key); }}><RefreshCw size={15} /> Swap</button>}
            {editable && <button type="button" onClick={() => { refDialog.current?.close(); onChange?.(refs.filter((x) => x.key !== detailRef.key)); }}><X size={15} /> Remove</button>}
          </footer>}
        </div>}
      </dialog>}
      {refs.length > 0 && (
        <div className={compact ? "sos-ws-ref-inline-rail" : undefined}>
        <HScrollRow count={refs.length} compact={compact}>
          <AnimatePresence initial={false}>
            {refs.map((r, ri) => {
              const showFrameRoles = frameOptions(r);
              return <motion.div key={r.key + ":" + (r.url || r.media_id || "")} layout={!compact} initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }} transition={{ duration: 0.2, ease: EASE }}
                className={`group/ref relative shrink-0 w-[132px] rounded-2xl p-1.5 border [scroll-snap-align:start] ${compact ? `sos-ws-ref-card${showFrameRoles ? " sos-ws-ref-card--frames" : ""}` : ""}${onReorder ? " sos-ref-draggable" : ""}${dragFrom === ri ? " is-dragging" : ""}${dragOver === ri && dragFrom != null && dragFrom !== ri ? (dragFrom < ri ? " is-drop-after" : " is-drop-before") : ""}`} style={{ background: "var(--sos-surface)", borderColor: "var(--sos-border)" }}
                {...(onReorder ? {
                  draggable: true,
                  onDragStartCapture: (e: React.DragEvent) => { setDragFrom(ri); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", r.key); },
                  onDragOverCapture: (e: React.DragEvent) => { if (dragFrom == null) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (dragOver !== ri) setDragOver(ri); },
                  onDropCapture: (e: React.DragEvent) => { e.preventDefault(); if (dragFrom != null && dragFrom !== ri) { const o = reorderRefs(refs, dragFrom, ri); onReorder(o.refs, o.map); } setDragFrom(null); setDragOver(null); },
                  onDragEndCapture: () => { setDragFrom(null); setDragOver(null); },
                } as any : {})}
                >
                {compact ? <div className="sos-ws-ref-identify">
                  <button type="button" className="sos-ws-ref-token" aria-label={`@${r.key}: ${r.label || r.media_id || "reference"}; ${onMention ? "insert mention" : "preview and actions"}`}
                    aria-haspopup={onMention ? undefined : "dialog"}
                    onClick={() => onMention ? onMention(r.key) : openDetail(r)}
                    onMouseEnter={(event) => peekOn(r, event.currentTarget)}
                    onMouseLeave={(event) => { if (!event.currentTarget.matches(":focus-visible")) leavePeek(); }}
                    onFocus={(event) => { if (event.currentTarget.matches(":focus-visible")) peekOn(r, event.currentTarget, 0); }}
                    onBlur={peekOff}>
                    {(density === "standard" || pictures) && <span className="sos-ws-ref-token-icon" aria-hidden="true">
                      {TYPE_META[r.type].icon}
                      {r.type === "image" && r.url && <img src={r.url} alt="" loading="lazy" decoding="async" onError={(e) => { e.currentTarget.style.display = "none"; }} />}
                    </span>}<span className="sos-ws-ref-token-tag"><i>@</i>{r.key}</span>
                  </button>
                  {onMention && <button type="button" className="sos-ws-ref-token-detail" aria-label={`Preview and actions for @${r.key}`} aria-haspopup="dialog" onClick={() => openDetail(r)}>···</button>}
                </div> :
                <button type="button" onClick={() => onMention?.(r.key)} className="block w-full text-left" title={`${r.label || r.media_id || "Reference"} · @${r.key}`} aria-label={`@${r.key}: ${r.label || r.media_id || "reference"}`}>
                  <div className={`relative w-full h-[76px] rounded-xl overflow-hidden ${compact ? "sos-ws-ref-thumb" : ""}`} style={{ background: "var(--sos-surface-2)" }}>
                    {r.url && r.type === "image" ? <><span className="absolute inset-0 grid place-items-center" style={{ background: TYPE_META.image.bg, color: TYPE_META.image.fg }}>{TYPE_META.image.icon}</span><img src={r.url} alt="" loading="lazy" decoding="async" className="sos-ref-img relative w-full h-full object-contain"
                      onLoad={(e) => { const i = e.currentTarget; if (i.naturalWidth && i.naturalHeight) (i.closest(".sos-ws-ref-card") as HTMLElement | null)?.style.setProperty("--ref-ar", String(Math.min(2.4, Math.max(0.5, i.naturalWidth / i.naturalHeight)))); }}
                      onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }} /></> :
                      r.url && r.type === "video" ? <VideoPoster src={r.url} thumb={studioVideoPreview(r.url)?.poster} fit="contain" /> :
                        <span className="w-full h-full grid place-items-center" style={{ background: TYPE_META[r.type].bg, color: TYPE_META[r.type].fg }}>{TYPE_META[r.type].icon}</span>}
                    <span className={`absolute h-5 px-1.5 rounded-full text-[10.5px] font-bold inline-flex items-center ${compact ? "sos-ws-ref-tag bottom-1 left-1" : "left-1.5 top-1.5"}`} style={{ background: TYPE_META[r.type].fg, color: r.type === "image" ? "var(--sos-on-reference-brand)" : "#fff" }}>@{r.key}</span>
                  </div>
                  <p className={`mt-1 px-0.5 text-[11.5px] font-medium truncate ${compact ? "sos-ws-ref-caption" : ""}`} style={{ color: "var(--sos-text-2)" }} title={r.label || r.media_id || "Reference"}>{r.label || (r.media_id ? `${r.source || "MCP"} · ${r.media_id}` : "Reference")}</p>
                </button>}
                {!compact && r.url && <StudioPreviewLink original={r.url} target="_blank" rel="noreferrer" className={`sos-touch-show absolute ${compact ? `sos-ws-ref-open ${editable ? "sos-ws-ref-open--editable" : ""}` : "right-8 top-2.5"} w-5 h-5 rounded-full grid place-items-center bg-black/55 text-white opacity-0 group-hover/ref:opacity-100 focus-visible:opacity-100 transition-opacity`} aria-label="Open"><ExternalLink className="w-3 h-3" /></StudioPreviewLink>}
                {showFrameRoles && compact && (
                  <button type="button" className="sos-ws-ref-role-badge" aria-haspopup="dialog"
                    aria-label={`@${r.key}: ${roles.find(([role]) => role === roleOf(r))?.[2]}; change role`} onClick={() => openDetail(r, true)}>
                    <span>{roles.find(([role]) => role === roleOf(r))?.[1]}</span><ChevronDown size={9} />
                  </button>
                )}
                {showFrameRoles && (!compact || density !== "micro") && (
                  <div role="radiogroup" onKeyDown={roleKeyboard} aria-label={`Role for @${r.key}`}
                    className={`mt-1 flex gap-0.5 p-0.5 rounded-full ${compact ? "sos-ws-ref-frame-roles" : ""}`} style={{ background: "var(--sos-surface-2)" }}>
                    {([["image_references", compact ? "R" : "Ref"], ["start_image", compact ? "F" : "First"], ["end_image", compact ? "L" : "Last"]] as const).map(([role, lbl]) => {
                      const on = roleOf(r) === role;
                      return (
                        <button key={role} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} disabled={!editable} onClick={() => setRole(r.key, role)}
                          className="sos-ws-ref-role relative flex-1 min-h-11 min-w-11 rounded-xl text-[11px] font-semibold transition-colors" style={on ? { background: "var(--sos-surface)", color: "var(--sos-primary)", boxShadow: "0 1px 4px -1px rgba(16,24,40,.2)" } : { color: "var(--sos-text-3)" }}
                          aria-label={`@${r.key}: ${role === "image_references" ? "reference image" : role === "start_image" ? "first frame" : "last frame"}`}
                          title={role === "image_references" ? "Ref — reference image (@mention)" : role === "start_image" ? "First — first frame of the video" : "Last — last frame of the video"}>{lbl}</button>
                      );
                    })}
                  </div>
                )}
                {!compact && fuserRole(r)}
                {!compact && onSwap && <button type="button" onClick={() => onSwap(r.key)} className="sos-touch-show sos-ws-ref-swap absolute left-1.5 top-1.5 h-5 px-1.5 rounded-full inline-flex items-center gap-0.5 text-[10px] font-bold bg-black/60 text-white opacity-0 group-hover/ref:opacity-100 focus-visible:opacity-100 transition-opacity" aria-label={`Swap ${r.key} for other media`} title="Swap for other media"><RefreshCw className="w-2.5 h-2.5" />Swap</button>}
                {!compact && editable && <button type="button" onClick={() => onChange?.(refs.filter((x) => x.key !== r.key))} className={`sos-touch-show absolute right-2.5 top-2.5 w-5 h-5 rounded-full grid place-items-center bg-black/55 text-white opacity-0 group-hover/ref:opacity-100 focus-visible:opacity-100 transition-opacity ${compact ? "sos-ws-ref-remove" : ""}`} aria-label={`Remove ${r.key}`}><X className="w-3 h-3" /></button>}
              </motion.div>;
            })}
          </AnimatePresence>
        </HScrollRow>
        </div>
      )}
      {model.note && editable && !onSwap && <p className="text-[11.5px]" style={{ color: "var(--sos-text-3)" }}>{model.note}</p>}
    </div>
  );
};
/** Memoised: typing in the prompt doesn't re-render the reference cards. */
export const ReferenceTray = React.memo(ReferenceTrayImpl);

/* ---------- duration: model-aware, snaps to every second ---------- */
export const DurationSlider: React.FC<{ value: number; onChange: (n: number) => void; max?: number; min?: number; limit?: number; options?: number[] | null; footer?: React.ReactNode }> = ({ value, onChange, max = 30, min = 1, limit = 30, options, footer }) => {
  const lo = Math.max(1, min), hi = Math.min(max, limit);
  const opts = options?.length ? [...options].sort((a, b) => a - b) : null;
  const clamp = (n: number) => {
    const c = Math.min(hi, Math.max(lo, n));
    return opts ? opts.reduce((best, o) => (Math.abs(o - c) < Math.abs(best - c) ? o : best), opts[0]) : c;
  };
  const step = (dir: 1 | -1) => { if (!opts) return onChange(clamp(value + dir)); const i = opts.indexOf(clamp(value)); onChange(opts[Math.min(opts.length - 1, Math.max(0, i + dir))]); };
  React.useEffect(() => { if (value !== clamp(value)) onChange(clamp(value)); }); // keep inside the model's range
  const pct = ((value - 1) / (max - 1)) * 100;
  return (
    <div className="rounded-2xl px-4 pt-3 pb-2.5" style={{ background: "var(--sos-surface-2)" }}>
      <div className="flex items-center justify-between mb-2">
        <span className="text-[12px] font-semibold" style={{ color: "var(--sos-text-2)" }}>Duration <span className="font-medium" style={{ color: "var(--sos-text-3)" }}>· this model {opts ? opts.map((o) => `${o}s`).join(" / ") : `${lo}–${hi}s`}</span></span>
        <div className="flex items-center gap-1.5">
          <button type="button" onClick={() => step(-1)} className="w-7 h-7 rounded-full grid place-items-center text-[15px] font-semibold active:scale-90 transition-transform" style={{ background: "var(--sos-surface)", color: "var(--sos-text-1)" }} aria-label="One second less">−</button>
          <motion.span key={value} initial={{ scale: 0.85, opacity: 0.4 }} animate={{ scale: 1, opacity: 1 }} transition={JELLY} className="min-w-[52px] text-center text-[15px] font-bold sos-tabular" style={{ color: "var(--sos-primary)" }}>{value}s</motion.span>
          <button type="button" onClick={() => step(1)} className="w-7 h-7 rounded-full grid place-items-center text-[15px] font-semibold active:scale-90 transition-transform" style={{ background: "var(--sos-surface)", color: "var(--sos-text-1)" }} aria-label="One second more">+</button>
        </div>
      </div>
      <div className="relative h-7 flex items-center">
        <div className="absolute inset-x-0 h-2 rounded-full" style={{ background: "var(--sos-border)" }} />
        <motion.div className="absolute left-0 h-2 rounded-full" animate={{ width: `${pct}%` }} transition={{ duration: 0.18, ease: EASE }} style={{ background: "var(--sos-grad-x)", boxShadow: "0 4px 12px -4px color-mix(in srgb, var(--sos-primary-fill) 60%, transparent)" }} />
        <input type="range" min={1} max={max} step={1} value={value} onChange={(e) => onChange(clamp(Number(e.target.value)))} aria-label="Duration in seconds" className="sos-duration relative w-full h-7 appearance-none bg-transparent cursor-pointer" />
      </div>
      <div className="relative h-4 mt-0.5">
        {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
          <button key={n} type="button" disabled={n < lo || n > hi || (opts ? !opts.includes(n) : false)} onClick={() => onChange(n)} className="absolute -translate-x-1/2 flex flex-col items-center disabled:opacity-30" style={{ left: `${((n - 1) / (max - 1)) * 100}%` }} aria-label={`${n} seconds`}>
            <span className="w-px rounded-full" style={{ height: n % 5 === 0 || n === 1 ? 7 : 4, background: n <= value ? "var(--sos-primary-fill)" : "var(--sos-text-3)", opacity: n <= value ? 0.8 : 0.35 }} />
            {(n === 1 || n % 5 === 0 || opts?.includes(n)) && <span className="text-[9.5px] font-semibold sos-tabular mt-px" style={{ color: n === value ? "var(--sos-primary)" : "var(--sos-text-3)" }}>{n}</span>}
          </button>
        ))}
      </div>
      {footer}
    </div>
  );
};

/* ---------- full composer ---------- */
export const PromptComposer: React.FC<{ initial?: Partial<ComposerValue>; kindDefaults?: Partial<Record<"image" | "video", Partial<ComposerValue>>>; codeLabel: string; heading: string; saveLabel: string; onSave: (v: ComposerValue) => Promise<void> | void; onCancel: () => void; library?: LibItem[]; onChange?: (v: ComposerValue) => void; notice?: React.ReactNode }> = ({ initial, kindDefaults, codeLabel, heading, saveLabel, onSave, onCancel, library = [], onChange, notice }) => {
  const [v, setV] = useState<ComposerValue>({ title: "", kind: "video", tool: "any", prompt: "", negative: "", model: "seedance_2_5", aspect: "16:9", duration: "5s", resolution: "720p", references: [], mcp: "", ...initial });
  // report every change (the Workspace keeps it as a local draft — nothing is saved until Save)
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  useEffect(() => { onChangeRef.current?.(v); }, [v]);
  const [busy, setBusy] = useState(false);
  const [askRef, setAskRef] = useState<RefType | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [quote, setQuote] = useState<{ credits: number | null; loading: boolean; exact?: boolean; estimate?: boolean; basis?: string; warnings?: string[]; error?: string; balance?: number | null; note?: string; free?: { mode: string; available: boolean | null; remaining: number | null } } | null>(null);
  const { servers, rows, reload, modelsVerified } = useMcpCatalog();
  const set = <K extends keyof ComposerValue>(k: K, val: ComposerValue[K]) => setV((x) => ({ ...x, [k]: val }));
  // Old prompts only stored tool; pick the matching server once the list loads.
  useEffect(() => {
    if (v.mcp || !servers.length || v.tool === "any") return;
    const s = servers.find((x) => toolFor(x.name) === v.tool);
    if (s) setV((x) => ({ ...x, mcp: s.id }));
  }, [servers]); // eslint-disable-line react-hooks/exhaustive-deps
  const server = servers.find((s) => s.id === v.mcp);
  const models = useMemo(() => modelsFor(server, rows, v.kind), [server, rows, v.kind]);
  const { balances: bals, refresh: refreshBal } = useMcpBalances([server?.id]);
  const bal = server ? bals[server.id] : undefined;
  const model: Spec = (models.find((m) => m.id === v.model || m.hf === v.model) || (models.length ? models[0] : modelById(v.model))) as Spec;
  const synced = !!server && rows.some((r) => r.server_id === server.id && r.kind === v.kind);
  const u = refUsage(v.references, model);
  // Stable callbacks (functional updates) so the memoised reference tray and shelf skip keystrokes.
  const withMention = (prompt: string, key: string) => `${prompt}${prompt && !/\s$/.test(prompt) ? " " : ""}@${key} `;
  const mention = useCallback((key: string) => setV((x) => ({ ...x, prompt: withMention(x.prompt, key) })), []);
  const setRefs = useCallback((r: PromptRef[]) => setV((x) => ({ ...x, references: r })), []);
  const reorderRefsCb = useCallback((r: PromptRef[], map: Record<string, string>) => setV((x) => ({ ...x, references: r, prompt: remapMentions(x.prompt, map), negative: remapMentions(x.negative, map) })), []);
  const clearAskRef = useCallback(() => setAskRef(null), []);
  const addFromShelf = useCallback((it: LibItem) => setV((x) => {
    const type: RefType = isVideoUrl(it.url, it.kind) ? "video" : "image";
    const ref: PromptRef = { key: nextKey(x.references, type), type, url: it.url, label: mediaName(it).name, source: "studio" };
    if (type === "image") ref.role = "image_references";
    return { ...x, references: [...x.references, ref], prompt: withMention(x.prompt, ref.key) };
  }), []);
  const usedUrls = useMemo(() => v.references.map((r) => r.url || ""), [v.references]);
  const secs = parseInt(v.duration, 10) || 5;
  const isImg = v.kind === "image";
  // Free mode only exists where the MCP says this model has it; otherwise it's hidden and never sent.
  const freeMode = model.freeMode || null;
  const freeModels = models.filter((m) => m.freeMode);
  const freeOn = !!v.free && !!freeMode;
  const FREE_LABEL = freeMode === "unlimited" ? "Unlimited" : "Relax mode";
  useEffect(() => { if (v.free && !freeMode && models.length) setV((x) => ({ ...x, free: false })); }, [freeMode, models.length]); // eslint-disable-line react-hooks/exhaustive-deps
  // Table/learned estimate: credits per second for video, per image for images.
  const cost = creditsFor(model.cps, v.resolution, isImg ? 1 : secs);
  // When a model change has to move the ratio, say so instead of switching quietly.
  const [aspectNote, setAspectNote] = useState<string | null>(null);
  const prevAspect = useRef({ model: model.id, aspect: v.aspect });
  useEffect(() => {
    const p = prevAspect.current;
    if (p.model !== model.id && p.aspect !== v.aspect) setAspectNote(`${model.label} doesn't offer ${p.aspect} — switched to ${v.aspect}.`);
    else if (p.aspect !== v.aspect) setAspectNote(null);
    prevAspect.current = { model: model.id, aspect: v.aspect };
  }, [model.id, v.aspect]); // eslint-disable-line react-hooks/exhaustive-deps
  const per = isImg ? "/image" : "/s";

  const fit = (m: Spec, x: ComposerValue): Partial<ComposerValue> => fitRun(m, x, x.kind);
  const pickServer = (id: string) => setV((x) => {
    const s = servers.find((y) => y.id === id);
    const list = modelsFor(s, rows, x.kind);
    const keep = list.find((m) => m.id === x.model || m.hf === x.model);
    return { ...x, mcp: id, tool: toolFor(s?.name), ...(list.length ? fit((keep || list[0]) as Spec, x) : { model:"any" }) };
  });
  // Keep the model valid when its catalog loads or the kind changes.
  useEffect(() => {
    if (!modelsVerified || !models.length || models.some((m) => m.id === v.model)) return;
    const alt = models.find((m) => m.hf === v.model) || models[0];
    setV((x) => ({ ...x, ...fit(alt as Spec, x) }));
  }, [models.map((m) => m.id).join(), v.model, modelsVerified]); // eslint-disable-line react-hooks/exhaustive-deps

  const syncModels = async () => {
    if (!server) return;
    setSyncing(true); setSyncMsg(null);
    try {
      const r = await studioApi<{ found: number; added: number; priced: number; tools: number; errors?: string[] }>("/api/studio-os/mcp-models/sync", { body: { server_id: server.id } });
      await reload();
      setSyncMsg(r.found
        ? { ok: true, text: `${r.found} models from ${server.name}${r.added ? ` · ${r.added} new` : ""}${r.priced ? ` · ${r.priced} with prices` : ""}` }
        : { ok: false, text: `${server.name} answered (${r.tools} tools) but doesn't list its models. Ask Claude to "sync ${server.name} models into Studio OS" — it can read them and save them here.` });
    } catch (e: any) {
      setSyncMsg({ ok: false, text: /signed in|sign-in|401/i.test(e.message) ? `Sign in to ${server.name} under MCP Connectors first.` : e.message || "Sync failed" });
    }
    setSyncing(false);
  };
  // Exact price from the MCP itself (e.g. Higgsfield estimate_video_cost), debounced.
  useEffect(() => {
    if (!server) { setQuote(null); return; }
    setQuote((q) => ({ credits: q?.credits ?? null, loading: true }));
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const r = await studioApi<{ credits: number | null; exact?: boolean; estimate?: boolean; basis?: string; warnings?: string[]; balance?: number | null; note?: string; free?: { mode: string; available: boolean | null; remaining: number | null } }>("/api/studio-os/mcp-quote", { body: { server_id: server.id, kind: v.kind, settings: { model: model.id, duration: v.duration, resolution: v.resolution, aspect: v.aspect, free: freeOn }, references: v.references.map((x) => ({ key: x.key, type: x.type, media_id: x.media_id, url: x.url })) } });
        if (!alive) return;
        setQuote({ credits: r.credits, loading: false, exact: r.exact !== false && !r.estimate, estimate: !!r.estimate, basis: r.basis, warnings: r.warnings, balance: r.balance, note: r.note, free: r.free });
      } catch (e: any) {
        if (!alive) return;
        setQuote({ credits: null, loading: false, error: /signed in|sign-in|401/i.test(e.message) ? "signin" : e.message });
      }
    }, 650);
    return () => { alive = false; clearTimeout(t); };
  }, [server?.id, model.id, v.kind, v.duration, v.resolution, v.aspect, freeOn, v.references.map((x) => x.type).join(",")]); // eslint-disable-line react-hooks/exhaustive-deps

  const freeStatus = quote?.free && quote.free.available === false
    ? `Unlimited isn't active on your ${server?.name || ""} plan right now — it won't switch to credits.`
    : quote?.free?.remaining != null ? `${quote.free.remaining} unlimited generations left` : null;
  // Said before Generate, never fixed silently: references the MCP has no slot for, and a ratio its schema doesn't list.
  const aspectUnverified = !!model.aspectsUnverified?.includes(v.aspect);
  const refAlerts = (quote?.warnings?.length || aspectUnverified || aspectNote) ? (
    <div className="mt-1.5 space-y-1">
      {(quote?.warnings || []).map((w) => <p key={w} className="text-[11.5px] font-semibold flex gap-1.5" style={{ color: "var(--sos-danger-text)" }}><AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />{w} Studio OS won't send this run until it fits.</p>)}
      {aspectUnverified && <p className="text-[11.5px] flex gap-1.5" style={{ color: "var(--sos-warn-text)" }}><AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />{v.aspect} is unverified on {server?.name}'s MCP — its schema lists only {(model.aspects || []).join(", ")} as examples and has no free way to check. Studio OS sends {v.aspect} unchanged; if {server?.name} refuses it you'll see its error, it won't switch to 16:9.</p>}
      {aspectNote && <p className="text-[11.5px] flex gap-1.5" style={{ color: "var(--sos-warn-text)" }}><AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />{aspectNote}</p>}
    </div>
  ) : null;
  const priceLine = freeOn ? (
    <div className="flex items-center gap-2 min-w-0">
      <span className="w-6 h-6 rounded-full grid place-items-center shrink-0" style={{ background: "var(--sos-ok-bg)", color: "var(--sos-ok-text)" }}>{freeMode === "unlimited" ? <InfinityIcon className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}</span>
      <span className="text-[14px] font-bold" style={{ color: "var(--sos-text-1)" }}>{freeMode === "unlimited" ? "0 credits" : "Relax"}</span>
      <span className="text-[11.5px] min-w-0" style={{ color: quote?.free?.available === false ? "var(--sos-warn-text)" : "var(--sos-text-3)" }}>
        {freeMode === "unlimited"
          ? `${FREE_LABEL} on ${server?.name} · ${model.label}${freeStatus ? ` · ${freeStatus}` : ""}`
          : `${server?.name}'s off-peak queue · slower, uses fewer or no credits depending on your plan · the real cost is measured after it finishes`}
      </span>
      {quote?.loading && <RefreshCw className="w-3 h-3 animate-spin shrink-0" style={{ color: "var(--sos-text-3)" }} />}
    </div>
  ) : (
    <div className="flex items-center gap-2">
              <span className="w-6 h-6 rounded-full grid place-items-center" style={{ background: "rgba(217,119,6,.16)", color: "#9A4A00" }}><Coins className="w-3.5 h-3.5" /></span>
              {quote?.credits != null ? (
                <>
                  <motion.span key={quote.credits} initial={{ scale: 0.85, opacity: 0.4 }} animate={{ scale: 1, opacity: 1 }} transition={JELLY} className="text-[14px] font-bold sos-tabular" style={{ color: "var(--sos-text-1)" }}>
                    {quote.credits} {model.unit || "credits"}
                  </motion.span>
                  <span className="text-[11.5px] sos-tabular" style={{ color: "var(--sos-text-3)" }}>{quote.estimate ? <><b className="font-semibold" style={{ color: "var(--sos-warn-text)" }}>Estimate</b> · {quote.basis || `${server?.name}'s published rate`}</> : <>{quote.exact === false ? `${server?.name}'s published price` : `exact quote from ${server?.name}`} · {isImg ? "1 image" : `${secs}s`}{v.resolution ? ` at ${v.resolution}` : ""} · {model.label}</>}</span>
                  {quote.loading && <RefreshCw className="w-3 h-3 animate-spin" style={{ color: "var(--sos-text-3)" }} />}
                </>
              ) : quote?.estimate && !quote.loading ? (
                <span className="text-[11.5px] min-w-0" style={{ color: "var(--sos-text-3)" }}>
                  <b className="text-[13px] font-bold" style={{ color: "var(--sos-text-1)" }}>Estimate unavailable</b>
                  {quote.note ? ` · ${quote.note.replace(/^Estimate unavailable\s*[—-]\s*/, "")}` : ""}. Studio OS measures the real cost of your first {model.label} run{v.resolution ? ` at ${v.resolution}` : ""} and estimates from then on.
                </span>
              ) : cost ? (
                <>
                  <motion.span key={cost.total} initial={{ scale: 0.85, opacity: 0.4 }} animate={{ scale: 1, opacity: 1 }} transition={JELLY} className="text-[14px] font-bold sos-tabular" style={{ color: "var(--sos-text-1)" }}>
                    {cost.total} {model.unit || "credits"}
                  </motion.span>
                  <span className="text-[11.5px] sos-tabular" style={{ color: "var(--sos-text-3)" }}>{isImg ? `${cost.rate} per image` : `${cost.rate}/s × ${secs}s`}{v.resolution ? ` at ${v.resolution}` : ""} · {model.label}{server ? ` on ${server.name}` : ""}</span>
                  {quote?.loading && <RefreshCw className="w-3 h-3 animate-spin" style={{ color: "var(--sos-text-3)" }} />}
                </>
              ) : quote?.loading ? (
                <span className="inline-flex items-center gap-2" role="status" aria-label={`Asking ${server?.name} for the price`}>
                  <span className="sos-skel-inline" style={{ ["--w" as any]: "8ch", height: 14 }} />
                  <span className="sos-skel-inline" style={{ ["--w" as any]: "22ch", height: 11 }} />
                </span>
              ) : (
                <span className="text-[11.5px] sos-enter-fade" style={{ color: "var(--sos-text-3)" }}>
                  {quote?.loading ? `Asking ${server?.name} for the price…`
                    : quote?.error === "signin" ? `Sign in to ${server?.name} under MCP Connectors to see the exact price.`
                    : !server ? "Pick an MCP to see the price."
                    : quote?.note ? `${quote.note}${quote.balance != null ? ` · balance ${quote.balance.toLocaleString()} credits` : ""}. Studio OS measures the real cost of your first ${model.label} run at ${v.resolution || "this quality"} and estimates from then on.`
                    : `${server.name} didn't return a price for ${model.label}${v.resolution ? ` at ${v.resolution}` : ""}${quote?.error ? ` (${quote.error})` : ""}.`}
                </span>
              )}
                </div>
  );

  return (
    <div data-no-swipe data-ai-editor className="sos-card sos-aurora relative overflow-hidden p-4 md:p-5">
      <span className="sos-orb" style={{ width: 200, height: 200, right: -70, top: -90, background: "color-mix(in srgb, var(--sos-primary-fill) 25%, transparent)" }} />
      <div className="flex items-center justify-between mb-3">
        <h3 className="sos-display text-[18px] font-semibold" style={{ color: "var(--sos-text-1)" }}>{heading} <span className="text-[12px] font-semibold sos-tabular" style={{ color: "var(--sos-text-3)" }}>{codeLabel}</span></h3>
        <button type="button" onClick={onCancel} className="p-1.5 rounded-full hover:bg-[var(--sos-surface-2)]" style={{ color: "var(--sos-text-3)" }} aria-label="Close"><X className="w-4 h-4" /></button>
      </div>
      {notice}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
        <div className="grid lg:grid-cols-[1fr_auto] gap-2.5 items-center">
          <input value={v.title} onChange={(e) => set("title", e.target.value)} placeholder="Title — e.g. Opening wide shot" className={inputCls} style={inputStyle} />
          <Pills id={`${codeLabel}-kind`} value={v.kind} onChange={(k) => setV((x) => { const kd = kindDefaults?.[k as "image" | "video"]; if (!kd) return { ...x, kind: k }; const s = kd.mcp ? servers.find((y) => y.id === kd.mcp) : undefined; return { ...x, ...kd, kind: k, ...(kd.mcp ? { tool: toolFor(s?.name) } : {}) }; })} options={[{ id: "video", label: "Video" }, { id: "image", label: "Image" }]} />
        </div>

        <div className="rounded-2xl p-3 grid grid-cols-[minmax(0,1fr)] gap-2.5" style={{ background: "var(--sos-surface-2)" }}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold mr-1" style={{ color: "var(--sos-text-2)" }}><Server className="w-3.5 h-3.5" /> Run on</span>
            <Pills id={`${codeLabel}-mcp`} value={v.mcp || ""} onChange={(id) => pickServer(id)} options={[...servers.map((s) => ({ id: s.id, label: s.name })), { id: "", label: "Any" }]} />
            {server && bal && (
              <button type="button" onClick={() => refreshBal(server.id)} className="ml-auto inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-[12px] font-semibold sos-tabular"
                style={{ background: "var(--sos-surface)", color: "var(--sos-text-1)", boxShadow: "inset 0 0 0 1px var(--sos-border)" }}
                title={bal.balance != null ? `Credits left on your ${server.name} account · tap to refresh` : `${server.name} doesn't report a balance through its MCP`}>
                <Coins className="w-3.5 h-3.5" style={{ color: "#D97706" }} />
                {bal.balance != null ? <>{fmtCredits(bal.balance)} <span className="font-medium" style={{ color: "var(--sos-text-3)" }}>left</span></> : <span style={{ color: "var(--sos-text-3)" }}>No balance</span>}
              </button>
            )}
          </div>
          <div className="grid sm:grid-cols-3 gap-2.5">
            <ThemedSelect value={model.id} onChange={(e) => { const m = models.find((x) => x.id === e.target.value); if (m) setV((x) => ({ ...x, ...fit(m as Spec, x) })); }} className={inputCls} style={inputStyle} aria-label="Model"
              searchable searchPlaceholder="Search models…" emptyText="No models found" resetKey={`${v.mcp || ""}|${v.kind}`}>
              {models.map((m) => {
                const c = creditsFor(m.cps, m.resolutions?.includes(v.resolution) ? v.resolution : m.resolutions?.[0], 1);
                return <option key={m.id} value={m.id} data-search={`${m.label} ${m.id}`}>{m.label}{m.freeMode ? (m.freeMode === "unlimited" ? " · ∞ Unlimited" : " · ☾ Relax") : ""}{c ? ` · from ${c.rate}${per}` : server ? "" : ` · ${m.via}`}</option>;
              })}
            </ThemedSelect>
            <ThemedSelect value={v.aspect} onChange={(e) => set("aspect", e.target.value)} className={inputCls} style={inputStyle} aria-label="Aspect">
              {(model.aspects || ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9", "auto"]).map((a) => <option key={a} value={a}>{a}</option>)}
              {(model.aspectsUnverified || []).map((a) => <option key={a} value={a}>{a} · unverified</option>)}
            </ThemedSelect>
            {isImg && !model.resolutions ? (
              <ThemedSelect disabled value="" onChange={() => {}} className={`${inputCls} opacity-70`} style={inputStyle} aria-label="Resolution"><option value="">Model's default size</option></ThemedSelect>
            ) : (
              <ThemedSelect value={v.resolution} onChange={(e) => set("resolution", e.target.value)} className={inputCls} style={inputStyle} aria-label="Resolution">
                {(model.resolutions || (isImg ? ["1k", "2k", "4k"] : ["480p", "720p", "1080p", "4k"])).map((a) => {
                  const c = creditsFor(model.cps, a, 1);
                  return <option key={a} value={a}>{/^\d+(\.\d+)?k$/i.test(a) ? a.toUpperCase() : a}{c ? ` · ${c.rate}${per}` : ""}</option>;
                })}
              </ThemedSelect>
            )}
          </div>
          {!freeMode && freeModels.length === 0 && v.kind === "image" && /pixverse/i.test(server?.name || "") && (
            <p className="flex items-center gap-1.5 text-[11.5px] px-1" style={{ color: "var(--sos-text-3)" }}>
              <Moon className="w-3.5 h-3.5 shrink-0" /> Relax for images is only on the PixVerse website for now — PixVerse's MCP doesn't offer it to apps yet (video Relax works here).
            </p>
          )}
          {!freeMode && freeModels.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] px-1" style={{ color: "var(--sos-text-3)" }}>
              {freeModels[0].freeMode === "unlimited" ? <InfinityIcon className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span>{freeModels[0].freeMode === "unlimited" ? "Unlimited" : "Relax mode"} on {server?.name} works with</span>
              {freeModels.slice(0, 6).map((m) => (
                <button key={m.id} type="button" onClick={() => setV((x) => ({ ...x, ...fit(m as Spec, x), free: true }))} className="h-6 px-2 rounded-full font-semibold hover:opacity-80" style={{ background: "var(--sos-surface-2)", color: "var(--sos-primary)" }}>{m.label}</button>
              ))}
            </div>
          )}
          <AnimatePresence initial={false}>
            {freeMode && (
              <motion.button key="free" type="button" role="switch" aria-checked={freeOn} onClick={() => set("free", !freeOn)}
                initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.22, ease: EASE }}
                className="w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-left border transition-colors overflow-hidden"
                style={{ background: freeOn ? "var(--sos-ok-bg)" : "var(--sos-surface)", borderColor: freeOn ? "transparent" : "var(--sos-border)" }}>
                <span className="w-8 h-8 rounded-lg grid place-items-center shrink-0" style={{ background: freeOn ? "rgba(255,255,255,.6)" : "var(--sos-surface-2)", color: freeOn ? "var(--sos-ok-text)" : "var(--sos-text-2)" }}>
                  {freeMode === "unlimited" ? <InfinityIcon className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-semibold" style={{ color: freeOn ? "var(--sos-ok-text)" : "var(--sos-text-1)" }}>{FREE_LABEL} on {server?.name || "this MCP"}</span>
                  <span className="block text-[11.5px]" style={{ color: freeOn ? "var(--sos-ok-text)" : "var(--sos-text-3)" }}>
                    {freeMode === "unlimited" ? `${model.label} can run on your unlimited generations instead of credits. Higgsfield allows this only from Claude chat or Cowork, so these prompts generate through Claude.` : `${model.label} can run in the off-peak queue — slower, cheaper or free on your plan.`}
                  </span>
                </span>
                <span className="relative w-10 h-6 rounded-full shrink-0 transition-colors" style={{ background: freeOn ? "var(--sos-ok-text)" : "var(--sos-border)" }}>
                  <motion.span layout transition={JELLY} className="absolute top-0.5 w-5 h-5 rounded-full bg-white shadow" style={{ left: freeOn ? 18 : 2 }} />
                </span>
              </motion.button>
            )}
          </AnimatePresence>
          {server && (
            <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
              <Btn size="sm" tone={synced ? "ghost" : "soft"} icon={<RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`} />} disabled={syncing} onClick={syncModels}>
                {syncing ? `Syncing ${server.name}…` : `Sync ${server.name} models`}
              </Btn>
              <AnimatePresence mode="wait" initial={false}>
                <motion.span key={syncMsg?.text || (synced ? "s" : "n")} initial={{ opacity: 0, y: 3 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.2, ease: EASE }} className="min-w-0 flex-1"
                  style={{ color: syncMsg ? (syncMsg.ok ? "var(--sos-ok-text)" : "var(--sos-warn-text)") : "var(--sos-text-3)" }}>
                  {syncMsg ? syncMsg.text : synced ? `${models.length} ${v.kind} models from ${server.name}` : `${server.name}'s models aren't synced yet — showing defaults.`}
                </motion.span>
              </AnimatePresence>
            </div>
          )}
        </div>

        {isImg && <div className="rounded-2xl px-3 py-2.5" style={{ background: "var(--sos-surface-2)" }}>{priceLine}{refAlerts}</div>}

        {v.kind === "video" && <DurationSlider value={secs} onChange={(n) => set("duration", `${n}s`)} min={model.duration?.min ?? 1} max={Math.max(30, model.duration?.max ?? 30)} limit={model.duration?.max ?? 30} options={model.options}
          footer={
            <div className="mt-2 pt-2 border-t" style={{ borderColor: "var(--sos-border)" }}>{priceLine}{refAlerts}</div>
          } />}

        <ReferenceTray compact refs={v.references} model={model} onChange={setRefs} onReorder={reorderRefsCb} onMention={mention} addType={askRef} onAddTypeHandled={clearAskRef} />
        <ReferenceShelf items={library} used={usedUrls} onAdd={addFromShelf} />

        <MentionEditor value={v.prompt} onChange={(p) => set("prompt", p)} refs={v.references} autoFocus onRequestRef={(t) => setAskRef(t)}
          placeholder="Describe the shot — subject, action, camera, lens, light, mood. Mention references with @image1, @video1, @audio1…" />
        <input value={v.negative} onChange={(e) => set("negative", e.target.value)} aria-label="Negative prompt" placeholder="Negative prompt (optional)" className={`sos-prompt-editor-negative ${inputCls}`} style={{ borderColor: "var(--sos-border)" }} />

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          {(u.over.length > 0 || u.overTotal) && <span className="mr-auto text-[12px] font-semibold inline-flex items-center gap-1" style={{ color: "var(--sos-danger-text)" }}><AlertTriangle className="w-3.5 h-3.5" /> More references than {model.label} takes</span>}
          <Btn tone="ghost" onClick={onCancel}>Cancel</Btn>
          <Btn tone="primary" icon={busy ? undefined : <Check className="w-4 h-4" />} disabled={!v.prompt.trim() || busy} onClick={async () => { setBusy(true); try { await onSave(v); } finally { setBusy(false); } }}>{busy ? "Saving…" : saveLabel}</Btn>
        </div>
      </div>
    </div>
  );
};


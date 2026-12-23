// Live AI presence in the top bar: shows when ChatGPT / Claude / Gemini is working in Studio OS
// through the connector, with a feed of what each one did. Click an entry to jump to it.
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { Activity, Bot, Check, Loader2, X } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { AI_SOURCES } from "./PromptRevisions";
import { EASE } from "../motion";

export interface AiEvent {
  id: string; client: string; tool: string; kind: "read" | "write"; target_type: string | null; target_key: string | null;
  summary: string; status: "running" | "done" | "failed"; error: string | null; ms: number | null; created_at: string; finished_at: string | null;
}
const STUCK_MS = 2 * 60e3; // a "running" row older than this is treated as lost
const DONE_MS = 6000;
const SHOW = 6; // the feed shows (and the server keeps) only the latest few calls
const AUTO_CLOSE_MS = 8000;

/** Ask the app to show an activity's target (WorkspaceScreen and the shell listen). */
export function openAiTarget(e: Pick<AiEvent, "target_type" | "target_key">) {
  if (e.target_type === "prompt" && e.target_key) {
    try { localStorage.setItem("sos-ws-pending-focus", e.target_key); } catch { /* */ }
    window.dispatchEvent(new CustomEvent("sos:route", { detail: "workspace" }));
    window.dispatchEvent(new Event("sos:pending-focus"));
  } else if (e.target_type === "settings") {
    try { localStorage.setItem("sos-ws-section", "settings"); } catch { /* */ }
    window.dispatchEvent(new CustomEvent("sos:route", { detail: "workspace" }));
    window.dispatchEvent(new CustomEvent("sos:ws-section", { detail: "settings" }));
  } else if (e.target_type === "project" && e.target_key) {
    window.dispatchEvent(new CustomEvent("sos:open-project-code", { detail: e.target_key }));
  }
}

// One shared live feed for the pill, the feed and the cursor layer (a single realtime channel).
type Transition = (row: AiEvent, prev: AiEvent["status"] | null) => void;
let feed: AiEvent[] = [];
const feedSubs = new Set<() => void>();
const transSubs = new Set<Transition>();
let started = false;
function startFeed() {
  if (started) return; started = true;
  supabase.from("studio_ai_activity").select("*").order("created_at", { ascending: false }).limit(SHOW).then(({ data }) => {
    if (!data) return; feed = (data as AiEvent[]).concat(feed.filter((x) => !data.some((d: any) => d.id === x.id))).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, SHOW); feedSubs.forEach((f) => f());
  });
  supabase.channel("sos-ai-activity")
    .on("postgres_changes", { event: "*", schema: "public", table: "studio_ai_activity" }, (m: any) => { if (m.eventType === "DELETE") { const id = m.old?.id; if (id && feed.some((x) => x.id === id)) { feed = feed.filter((x) => x.id !== id); feedSubs.forEach((f) => f()); } } else pushAiEvent(m.new as AiEvent); })
    .subscribe();
}
/** Add or update one activity row (realtime calls this; exported for tests and previews). */
export function pushAiEvent(row: AiEvent) {
  if (!row?.id) return;
  const prev = feed.find((x) => x.id === row.id)?.status ?? null;
  feed = [row, ...feed.filter((x) => x.id !== row.id)].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, SHOW);
  feedSubs.forEach((f) => f());
  if (prev !== row.status) transSubs.forEach((f) => f(row, prev));
}
export const onAiTransition = (f: Transition) => { startFeed(); transSubs.add(f); return () => { transSubs.delete(f); }; };
export function useAiActivity() {
  startFeed();
  return useSyncExternalStore((f) => { feedSubs.add(f); return () => { feedSubs.delete(f); }; }, () => feed, () => feed);
}

const ago = (d: string) => {
  const s = Math.max(0, Math.round((Date.now() - new Date(d).getTime()) / 1000));
  return s < 10 ? "just now" : s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : new Date(d).toLocaleDateString([], { day: "numeric", month: "short" });
};
const tone = (client: string) => AI_SOURCES[client] || AI_SOURCES.mcp;

export const AiPresence: React.FC = () => {
  const events = useAiActivity();
  const [open, setOpen] = useState(false);
  const [, tick] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 3000); return () => clearInterval(t); }, []);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => { const n = e.target as Node; if (!box.current?.contains(n) && !panel.current?.contains(n)) setOpen(false); };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", off); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", off); document.removeEventListener("keydown", esc); };
  }, [open]);

  // "Working" means a call is running right now. A call that just ended shows as "done" for a few seconds.
  const now = Date.now();
  const active = useMemo(() => {
    const m = new Map<string, AiEvent>();
    for (const e of events) if (e.status === "running" && now - new Date(e.created_at).getTime() < STUCK_MS && !m.has(e.client)) m.set(e.client, e);
    return [...m.values()];
  }, [events, now]);
  const justDone = useMemo(() => {
    if (active.length) return null;
    const e = events.find((x) => x.status !== "running" && x.finished_at);
    return e && now - new Date(e.finished_at!).getTime() < DONE_MS ? e : null;
  }, [events, active, now]);
  const lead = active[0];

  // The panel lives in a portal so nothing on the page can sit on top of it; it follows the pill.
  const btn = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => { const r = btn.current?.getBoundingClientRect(); const vw = document.documentElement.clientWidth, w = Math.min(380, vw - 24); if (r) setPos({ top: r.bottom + 10, right: Math.max(12, Math.min(vw - r.right, vw - w - 12)) }); /* never off the left edge */ };
    place();
    window.addEventListener("resize", place); window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [open]);
  // The panel dismisses itself after a few seconds unless the pointer is on it.
  const [hover, setHover] = useState(false);
  useEffect(() => {
    if (!open || hover) return;
    const tm = window.setTimeout(() => setOpen(false), AUTO_CLOSE_MS);
    return () => window.clearTimeout(tm);
  }, [open, hover, events]);
  useEffect(() => { if (!open) setHover(false); }, [open]);
  if (!events.length) return null;
  const pillTone = lead ? tone(lead.client) : justDone ? tone(justDone.client) : null;

  const label = lead ? (active.length > 1 ? `${active.map((a) => tone(a.client).label).join(" + ")} working` : `${tone(lead.client).label} is working`)
    : justDone ? `${tone(justDone.client).label} ${justDone.status === "failed" ? "hit an error" : "finished"}` : "AI activity";
  return (
    <div ref={box} className="relative" data-ai-home>
      <motion.button ref={btn} type="button" layout onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="dialog"
        transition={{ layout: { duration: 0.28, ease: EASE } }}
        className="sos-pill-btn inline-flex items-center gap-2 h-9 px-3 text-[12.5px] font-semibold border max-w-[260px] transition-[background-color,border-color,color,box-shadow] duration-300"
        style={pillTone ? { borderColor: pillTone.ring, color: pillTone.fg, background: pillTone.bg, boxShadow: lead ? `0 0 0 3px color-mix(in srgb, ${pillTone.ring} 18%, transparent), 0 0 22px -6px ${pillTone.ring}` : "none" }
          : { borderColor: "var(--sos-border)", color: "var(--sos-text-2)", background: "var(--sos-surface)" }}
        title={lead ? `${tone(lead.client).label}: ${lead.summary}` : "AI activity in Studio OS"} aria-label={label}>
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span key={lead ? "run" : justDone ? "done" : "idle"} className="inline-flex items-center gap-2 min-w-0"
            initial={{ opacity: 0, y: 6, filter: "blur(3px)" }} animate={{ opacity: 1, y: 0, filter: "blur(0px)" }} exit={{ opacity: 0, y: -6, filter: "blur(3px)" }} transition={{ duration: 0.22, ease: EASE }}>
            {lead ? (
              <span className="relative grid place-items-center w-2.5 h-2.5 shrink-0">
                <span className="absolute inset-0 rounded-full animate-ping" style={{ background: pillTone!.ring, opacity: 0.55 }} />
                <span className="relative w-2 h-2 rounded-full" style={{ background: pillTone!.ring }} />
              </span>
            ) : justDone ? (justDone.status === "failed" ? <X className="w-3.5 h-3.5 shrink-0" /> : <Check className="w-3.5 h-3.5 shrink-0" />) : <Activity className="w-4 h-4 shrink-0" />}
            <span className={`${pillTone ? "sos-top-ai hidden md:inline" : "sos-top-label hidden lg:inline"} truncate`}>{label}</span>
            {pillTone && <span className="md:hidden">{(lead ? tone(lead.client) : pillTone).label}</span>}
          </motion.span>
        </AnimatePresence>
      </motion.button>

      {createPortal(
        <AnimatePresence>
          {open && pos && (
            <motion.div ref={panel} role="dialog" aria-label="AI activity" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} onPointerDown={() => setHover(true)} onFocus={() => setHover(true)}
              initial={{ opacity: 0, y: -8, scale: 0.97, filter: "blur(4px)" }} animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }} exit={{ opacity: 0, y: -6, scale: 0.98, filter: "blur(3px)" }}
              transition={{ duration: 0.22, ease: EASE }}
              className="sos-ai-panel fixed z-[95] w-[min(380px,calc(100vw-24px))] rounded-2xl border overflow-hidden"
              style={{ top: pos.top, right: pos.right, transformOrigin: "top right" }}>
              <div className="flex items-start justify-between gap-3 px-4 py-3 border-b" style={{ borderColor: "var(--sos-border)" }}>
                <div className="min-w-0"><p className="text-[14px] font-semibold" style={{ color: "var(--sos-text-1)" }}>AI activity</p>
                  <p className="text-[11.5px]" style={{ color: "var(--sos-text-3)" }}>The last 6 things your AIs did here, live.</p></div>
                <button type="button" onClick={() => setOpen(false)} className="p-1.5 -mr-1 rounded-full shrink-0 hover:bg-[var(--sos-surface-2)]" style={{ color: "var(--sos-text-3)" }} aria-label="Close"><X className="w-4 h-4" /></button>
              </div>
              <div className="px-4 py-2.5 flex flex-wrap items-center gap-1.5 border-b text-[11.5px]" style={{ borderColor: "var(--sos-border)", color: "var(--sos-text-3)" }}>
                {active.length ? active.map((a) => <span key={a.client} className="inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full font-semibold" style={{ background: tone(a.client).bg, color: tone(a.client).fg }}><span className="w-1.5 h-1.5 rounded-full animate-pulse" style={{ background: tone(a.client).ring }} />{tone(a.client).label} working now</span>)
                  : <span className="inline-flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full" style={{ background: "var(--sos-text-3)" }} />Nothing running right now</span>}
              </div>
              <ul className="max-h-[min(440px,60dvh)] overflow-y-auto overscroll-contain py-1.5">
              <AnimatePresence initial={false}>
                {events.slice(0, SHOW).map((e) => {
                  const t = tone(e.client);
                  const jump = !!e.target_type && (e.target_type !== "mcp");
                  return (
                    <motion.li key={e.id} layout initial={{ opacity: 0, y: -6, backgroundColor: `color-mix(in srgb, ${t.ring} 14%, transparent)` }} animate={{ opacity: 1, y: 0, backgroundColor: "rgba(0,0,0,0)" }} transition={{ duration: 0.6, ease: EASE }}>
                      <button type="button" disabled={!jump} onClick={() => { openAiTarget(e); setOpen(false); }} className="w-full text-left px-4 py-2 flex items-start gap-2.5 hover:bg-[var(--sos-surface-2)] disabled:hover:bg-transparent disabled:cursor-default">
                        <span className="mt-0.5 w-6 h-6 rounded-full grid place-items-center shrink-0" style={{ background: t.bg, color: t.fg }}><Bot className="w-3.5 h-3.5" /></span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-[12.5px] leading-snug" style={{ color: "var(--sos-text-1)" }}><b style={{ color: t.fg }}>{t.label}</b> · {e.summary}</span>
                          <span className="block text-[11px] mt-0.5" style={{ color: e.status === "failed" ? "var(--sos-danger-text)" : "var(--sos-text-3)" }}>
                            {e.status === "failed" ? `Failed${e.error ? ` · ${e.error}` : ""}` : e.kind === "read" ? "Read" : "Changed"} · {ago(e.created_at)}{e.ms != null && e.status !== "running" ? ` · ${e.ms < 1000 ? `${e.ms}ms` : `${(e.ms / 1000).toFixed(1)}s`}` : ""}
                          </span>
                        </span>
                        <span className="mt-1 shrink-0" style={{ color: e.status === "failed" ? "var(--sos-danger-text)" : e.status === "running" ? t.fg : "var(--sos-ok-text)" }}>
                          {e.status === "running" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : e.status === "failed" ? <X className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />}
                        </span>
                      </button>
                    </motion.li>
                  );
                })}
              </AnimatePresence>
            </ul>
            </motion.div>
          )}
        </AnimatePresence>,
        (box.current?.closest(".studio-os-root") as HTMLElement) || document.querySelector(".studio-os-root") || document.body,
      )}
    </div>
  );
};

// Lets the screenshot QA (and a console) replay activity without a live connector call. Client-side only.
if (typeof window !== "undefined") (window as any).__sosAiPreview = pushAiEvent;

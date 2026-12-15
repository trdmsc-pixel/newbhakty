// Live AI presence in the top bar: shows when ChatGPT / Claude / Gemini is working in Studio OS
// through the connector, with a feed of what each one did. Click an entry to jump to it.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Activity, Bot, Check, Loader2, X } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { AI_SOURCES } from "./PromptRevisions";
import { EASE } from "../motion";

export interface AiEvent {
  id: string; client: string; tool: string; kind: "read" | "write"; target_type: string | null; target_key: string | null;
  summary: string; status: "running" | "done" | "failed"; error: string | null; ms: number | null; created_at: string; finished_at: string | null;
}
const ACTIVE_MS = 20000;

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

function useAiActivity() {
  const [events, setEvents] = useState<AiEvent[]>([]);
  useEffect(() => {
    let alive = true;
    supabase.from("studio_ai_activity").select("*").order("created_at", { ascending: false }).limit(40).then(({ data }) => { if (alive && data) setEvents(data as AiEvent[]); });
    const ch = supabase.channel(`sos-ai-activity-${Math.random().toString(36).slice(2, 8)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "studio_ai_activity" }, (m: any) => {
        const row = m.new as AiEvent;
        if (!row?.id) return;
        setEvents((list) => [row, ...list.filter((x) => x.id !== row.id)].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 60));
      }).subscribe();
    return () => { alive = false; supabase.removeChannel(ch); };
  }, []);
  return events;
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
    const off = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", off); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", off); document.removeEventListener("keydown", esc); };
  }, [open]);

  // Who is active right now: anything running, or anything that finished in the last 20 s.
  const now = Date.now();
  const active = useMemo(() => {
    const m = new Map<string, AiEvent>();
    for (const e of events) {
      const last = new Date(e.finished_at || e.created_at).getTime();
      if ((e.status === "running" && now - new Date(e.created_at).getTime() < 5 * 60e3) || now - last < ACTIVE_MS) if (!m.has(e.client)) m.set(e.client, e);
    }
    return [...m.values()];
  }, [events, now]);
  const lead = active[0];
  if (!events.length) return null;

  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="dialog"
        className="sos-pill-btn inline-flex items-center gap-2 h-9 px-3 text-[12.5px] font-semibold border max-w-[260px]"
        style={lead ? { borderColor: tone(lead.client).ring, color: tone(lead.client).fg, background: tone(lead.client).bg, boxShadow: `0 0 0 3px color-mix(in srgb, ${tone(lead.client).ring} 18%, transparent), 0 0 22px -6px ${tone(lead.client).ring}` }
          : { borderColor: "var(--sos-border)", color: "var(--sos-text-2)", background: "var(--sos-surface)" }}
        title={lead ? `${tone(lead.client).label}: ${lead.summary}` : "AI activity in Studio OS"} aria-label={lead ? `${active.map((a) => tone(a.client).label).join(", ")} working in Studio OS` : "AI activity"}>
        {lead ? (
          <>
            <span className="relative grid place-items-center w-2.5 h-2.5 shrink-0">
              <span className="absolute inset-0 rounded-full animate-ping" style={{ background: tone(lead.client).ring, opacity: 0.55 }} />
              <span className="relative w-2 h-2 rounded-full" style={{ background: tone(lead.client).ring }} />
            </span>
            <span className="hidden md:inline truncate">{active.length > 1 ? `${active.map((a) => tone(a.client).label).join(" + ")} working` : `${tone(lead.client).label} is working`}</span>
            <span className="md:hidden">{tone(lead.client).label}</span>
          </>
        ) : (<><Activity className="w-4 h-4" /><span className="hidden lg:inline">AI activity</span></>)}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div role="dialog" aria-label="AI activity" initial={{ opacity: 0, y: -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.98 }} transition={{ duration: 0.18, ease: EASE }}
            className="absolute right-0 top-11 z-[70] w-[min(380px,calc(100vw-24px))] rounded-2xl border overflow-hidden"
            style={{ background: "var(--sos-surface)", borderColor: "var(--sos-border)", boxShadow: "0 24px 60px -24px rgba(16,24,40,.45)" }}>
            <div className="flex items-center justify-between px-4 py-3 border-b" style={{ borderColor: "var(--sos-border)" }}>
              <div><p className="text-[14px] font-semibold" style={{ color: "var(--sos-text-1)" }}>AI activity</p>
                <p className="text-[11.5px]" style={{ color: "var(--sos-text-3)" }}>What ChatGPT, Claude and Gemini do through the connector, live.</p></div>
              <button type="button" onClick={() => setOpen(false)} className="p-1.5 rounded-full" style={{ color: "var(--sos-text-3)" }} aria-label="Close"><X className="w-4 h-4" /></button>
            </div>
            {active.length > 0 && (
              <div className="px-4 py-2.5 flex flex-wrap gap-1.5 border-b" style={{ borderColor: "var(--sos-border)" }}>
                {active.map((a) => <span key={a.client} className="inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full text-[11.5px] font-semibold" style={{ background: tone(a.client).bg, color: tone(a.client).fg }}><span className="w-1.5 h-1.5 rounded-full animate-pulse" style={{ background: tone(a.client).ring }} />{tone(a.client).label} active</span>)}
              </div>
            )}
            <ul className="max-h-[min(440px,60vh)] overflow-y-auto py-1.5">
              <AnimatePresence initial={false}>
                {events.slice(0, 40).map((e) => {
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
      </AnimatePresence>
    </div>
  );
};

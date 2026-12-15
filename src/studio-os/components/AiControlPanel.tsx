// Settings → AI control: one switch per area per AI (Claude, ChatGPT, Gemini), in collapsible groups.
// Saves instantly; the server checks every connector call against it.
import React, { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ChevronDown } from "lucide-react";
import { AI_AREAS, AI_CLIENTS, type AiClient, type AiControl } from "../aiControl";
import { AI_SOURCES } from "./PromptRevisions";
import { setDeckPrefs, useDeckPrefs, readDeckPrefs } from "./WorkspaceDeck";
import { EASE } from "../motion";

const GROUPS = ["Workspace", "Studio OS", "Anywhere in the app"] as const;

const Chip: React.FC<{ client: AiClient; on: boolean; onClick: () => void; label?: string }> = ({ client, on, onClick, label }) => {
  const t = AI_SOURCES[client];
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label || t.label} onClick={onClick}
      className="inline-flex items-center gap-1.5 h-7 pl-1.5 pr-2.5 rounded-full text-[11.5px] font-semibold border transition-[background-color,border-color,color,opacity] duration-200"
      style={on ? { background: t.bg, color: t.fg, borderColor: t.ring } : { background: "transparent", color: "var(--sos-text-3)", borderColor: "var(--sos-border)" }}>
      <span className="relative w-6 h-3.5 rounded-full transition-colors duration-200" style={{ background: on ? t.ring : "color-mix(in srgb, var(--sos-text-3) 35%, transparent)" }}>
        <motion.span className="absolute top-0.5 w-2.5 h-2.5 rounded-full bg-white" animate={{ left: on ? 12 : 2 }} transition={{ duration: 0.18, ease: EASE }} />
      </span>
      {t.label}
    </button>
  );
};

export const AiControlPanel: React.FC<{ compact?: boolean }> = ({ compact }) => {
  const prefs = useDeckPrefs();
  const ctrl = prefs.aiControl;
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const save = (next: AiControl) => setDeckPrefs({ ...readDeckPrefs(), aiControl: next });
  const set = (ids: string[], client: AiClient, v: boolean) => save({ ...ctrl, ...Object.fromEntries(ids.map((id) => [id, { ...ctrl[id], [client]: v }])) });
  const allIds = AI_AREAS.map((a) => a.id);
  const onCount = (ids: string[], c: AiClient) => ids.filter((id) => ctrl[id]?.[c]).length;

  return (
    <div data-ai-noclick className={compact ? "space-y-2.5" : "space-y-3"}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-3 rounded-[12px]" style={{ boxShadow: "0 0 0 1px var(--sos-border)" }}>
        <div className="min-w-0">
          <p className="text-[13.5px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Everything</p>
          <p className="text-[12px]" style={{ color: "var(--sos-text-2)" }}>Switch an AI fully on or off in Studio OS.</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {AI_CLIENTS.map((c) => { const n = onCount(allIds, c); return <Chip key={c} client={c} on={n === allIds.length} label={`${AI_SOURCES[c].label}: everything`} onClick={() => set(allIds, c, n !== allIds.length)} />; })}
        </div>
      </div>

      {GROUPS.map((g) => {
        const areas = AI_AREAS.filter((a) => a.group === g);
        const ids = areas.map((a) => a.id);
        const isOpen = !!open[g];
        return (
          <div key={g} className="rounded-[12px] overflow-hidden" style={{ boxShadow: "0 0 0 1px var(--sos-border)" }}>
            <button type="button" aria-expanded={isOpen} onClick={() => setOpen((o) => ({ ...o, [g]: !o[g] }))}
              className="w-full flex items-center justify-between gap-3 px-3.5 py-3 text-left hover:bg-[var(--sos-surface-2)] transition-colors">
              <span className="min-w-0">
                <span className="block text-[13.5px] font-semibold" style={{ color: "var(--sos-text-1)" }}>{g}</span>
                <span className="block text-[11.5px] mt-0.5" style={{ color: "var(--sos-text-3)" }}>
                  {AI_CLIENTS.map((c) => `${AI_SOURCES[c].label} ${onCount(ids, c)}/${ids.length}`).join(" · ")}
                </span>
              </span>
              <motion.span animate={{ rotate: isOpen ? 180 : 0 }} transition={{ duration: 0.22, ease: EASE }} style={{ color: "var(--sos-text-3)" }}><ChevronDown className="w-4 h-4" /></motion.span>
            </button>
            <AnimatePresence initial={false}>
              {isOpen && (
                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.26, ease: EASE }} className="overflow-hidden">
                  <div className="px-3.5 pb-2 flex flex-wrap items-center gap-1.5 border-t pt-2.5" style={{ borderColor: "var(--sos-border)" }}>
                    <span className="text-[11.5px] mr-1" style={{ color: "var(--sos-text-3)" }}>Whole group:</span>
                    {AI_CLIENTS.map((c) => { const n = onCount(ids, c); return <Chip key={c} client={c} on={n === ids.length} label={`${AI_SOURCES[c].label}: all of ${g}`} onClick={() => set(ids, c, n !== ids.length)} />; })}
                  </div>
                  <ul>
                    {areas.map((a) => (
                      <li key={a.id} className="flex flex-col md:flex-row md:items-center justify-between gap-2 px-3.5 py-2.5 border-t" style={{ borderColor: "var(--sos-border)" }}>
                        <div className="min-w-0">
                          <p className="text-[13px] font-semibold" style={{ color: "var(--sos-text-1)" }}>{a.label}</p>
                          <p className="text-[12px] mt-0.5 max-w-xl" style={{ color: "var(--sos-text-2)" }}>{a.body}</p>
                        </div>
                        <div className="flex flex-wrap gap-1.5 shrink-0">
                          {AI_CLIENTS.map((c) => <Chip key={c} client={c} on={!!ctrl[a.id]?.[c]} label={`${AI_SOURCES[c].label}: ${a.label}`} onClick={() => set([a.id], c, !ctrl[a.id]?.[c])} />)}
                        </div>
                      </li>
                    ))}
                  </ul>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        );
      })}
      <p className="text-[11.5px]" style={{ color: "var(--sos-text-3)" }}>Saved instantly for the whole studio. Every connector call is checked against these switches; an AI can't change them.</p>
    </div>
  );
};
export default AiControlPanel;

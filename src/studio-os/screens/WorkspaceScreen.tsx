/**
 * Workspace — where the actual production work happens.
 * Left: clients → projects (with prompt + open-task counts).
 * Right: the selected project — its prompts (pushed by Claude through the Studio OS connector,
 * or written here) and its pending tasks. Generation runs in Claude via the Higgsfield / PixVerse
 * MCPs; results are saved back onto the prompt with save_prompt_result.
 */
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { differenceInCalendarDays, format, parseISO } from "date-fns";
import {
  Archive, ArrowUpRight, Bot, Check, ChevronDown, Copy, ExternalLink, Film, FolderKanban, Image as ImageIcon,
  Link2, Pencil, Plus, RefreshCw, Search, Sparkles, Wand2, X,
} from "lucide-react";
import { useStudioOS } from "../StudioOSContext";
import { ActivePill, EASE } from "../motion";
import { supabase } from "../../lib/supabase";
import type { StudioProject, StudioTask } from "../types";

/* ---------- data ---------- */
type Kind = "image" | "video";
type Tool = "higgsfield" | "pixverse" | "any";
type PStatus = "draft" | "ready" | "generating" | "generated" | "approved";
interface PromptResult { url: string; thumb?: string; tool?: string; model?: string; note?: string; at?: string }
interface PromptRow {
  id: string; code: string; project_id: string; title: string; kind: Kind; tool: Tool; prompt: string; negative: string | null;
  settings: Record<string, any>; tags: string[]; status: PStatus; results: PromptResult[]; position: number;
  source: "studio" | "claude"; created_at: string; updated_at: string;
}

const TOOLS: Record<Exclude<Tool, "any">, { label: string; href: string }> = {
  higgsfield: { label: "Higgsfield", href: "https://higgsfield.ai" },
  pixverse: { label: "PixVerse", href: "https://app.pixverse.ai" },
};
const STATUS: Record<PStatus, { label: string; bg: string; fg: string }> = {
  draft: { label: "Draft", bg: "var(--sos-surface-2)", fg: "var(--sos-text-2)" },
  ready: { label: "Ready", bg: "var(--sos-violet-soft)", fg: "var(--sos-primary)" },
  generating: { label: "Generating", bg: "var(--sos-warn-bg)", fg: "var(--sos-warn-text)" },
  generated: { label: "Generated", bg: "#E8F0FF", fg: "#1D4FD8" },
  approved: { label: "Approved", bg: "var(--sos-ok-bg)", fg: "var(--sos-ok-text)" },
};
const STATUS_ORDER: PStatus[] = ["draft", "ready", "generating", "generated", "approved"];
const PRIORITY: Record<string, { label: string; color: string }> = {
  urgent: { label: "Urgent", color: "#E5484D" }, high: { label: "High", color: "#F59E0B" },
  normal: { label: "Normal", color: "#8B93A1" }, low: { label: "Low", color: "#C3C8D0" },
};
const LIVE: StudioProject["status"][] = ["active", "on_hold", "quoted", "lead"];
const JELLY = { type: "spring" as const, stiffness: 520, damping: 14, mass: 0.6 };

const fullText = (p: PromptRow) => (p.negative ? `${p.prompt}\n\nNegative: ${p.negative}` : p.prompt);
const settingsLine = (s: Record<string, any> = {}) =>
  [s.model && `model ${s.model}`, s.aspect && `aspect ${s.aspect}`, s.duration && `${s.duration}`, s.resolution && s.resolution].filter(Boolean).join(" · ");
const claudeGenerate = (p: PromptRow) => {
  const tool = p.tool === "any" ? "Higgsfield or PixVerse" : TOOLS[p.tool].label;
  const s = settingsLine(p.settings);
  return `Generate Studio OS prompt ${p.code} (${p.kind}) with the ${tool} MCP${s ? ` — ${s}` : ""}. Use the prompt text from list_prompts, then save each result link back with save_prompt_result.`;
};
const claudeWrite = (pr: StudioProject, n: number, kind: Kind) =>
  `Read Studio OS project ${pr.code} — ${pr.title} (get_studio_overview + list_prompts), then write ${n} ${kind} prompts for it and push them to the Studio OS Workspace with add_prompts. Keep the look consistent across shots and set tool/settings for Higgsfield or PixVerse.`;
const dueLabel = (d?: string) => {
  if (!d) return null;
  try {
    const n = differenceInCalendarDays(parseISO(d.slice(0, 10)), new Date());
    return { text: n === 0 ? "Today" : n === 1 ? "Tomorrow" : n < 0 ? `${-n}d late` : format(parseISO(d.slice(0, 10)), "d MMM"), late: n < 0, soon: n >= 0 && n <= 2 };
  } catch { return null; }
};

/* ---------- building blocks (same hierarchy as the rest of Studio OS) ---------- */
const Btn: React.FC<React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: "primary" | "soft" | "ghost"; icon?: React.ReactNode; size?: "sm" | "md" }> = ({ tone = "soft", icon, size = "md", children, className, ...rest }) => {
  const reduce = useReducedMotion();
  return (
    <motion.button
      type="button"
      whileHover={reduce || rest.disabled ? undefined : { scale: 1.035, y: -1 }}
      whileTap={reduce || rest.disabled ? undefined : { scale: 0.92 }}
      transition={JELLY}
      {...(rest as any)}
      className={`sos-pill-btn sos-shimmer ${tone === "primary" ? "sos-glow-primary" : ""} ${size === "sm" ? "h-8 px-3 text-[12px]" : "h-10 px-4 text-[13px]"} rounded-full font-semibold inline-flex items-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed ${className || ""}`}
      style={tone === "primary" ? { background: "var(--sos-primary)", color: "#fff" } : tone === "ghost" ? { background: "transparent", color: "var(--sos-text-2)" } : { background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }}
    >
      <span className="relative z-[3] inline-flex items-center gap-1.5">{icon}{children}</span>
    </motion.button>
  );
};

function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = useCallback(async (key: string, text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(key); setTimeout(() => setCopied((c) => (c === key ? null : c)), 1500); } catch { /* blocked */ }
  }, []);
  return { copied, copy };
}

const Pills = <T extends string>({ id, value, options, onChange }: { id: string; value: T; options: { id: T; label: string; count?: number }[]; onChange: (v: T) => void }) => (
  <div className="inline-flex flex-wrap p-1 rounded-full gap-0.5" style={{ background: "var(--sos-surface-2)" }}>
    {options.map((o) => (
      <button key={o.id} type="button" onClick={() => onChange(o.id)} className="relative h-8 px-3.5 rounded-full text-[12.5px] font-semibold transition-colors" style={{ color: value === o.id ? "#fff" : "var(--sos-text-2)" }}>
        {value === o.id && <ActivePill layoutId={id} style={{ background: "var(--sos-primary)", boxShadow: "0 6px 16px -8px rgba(91,63,228,.7)" }} />}
        <span className="relative z-[1] inline-flex items-center gap-1.5">{o.label}{o.count != null && <span className="sos-tabular opacity-75">{o.count}</span>}</span>
      </button>
    ))}
  </div>
);

const Chip: React.FC<{ bg: string; fg: string; children: React.ReactNode }> = ({ bg, fg, children }) => (
  <span className="inline-flex items-center gap-1 h-6 px-2.5 rounded-full text-[11.5px] font-semibold whitespace-nowrap" style={{ background: bg, color: fg }}>{children}</span>
);

const inputCls = "w-full rounded-xl px-3.5 py-2.5 text-[13.5px] outline-none border transition-shadow focus:shadow-[0_0_0_4px_rgba(91,63,228,0.12)]";
const inputStyle: React.CSSProperties = { background: "var(--sos-surface)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" };

/* ---------- screen ---------- */
export const WorkspaceScreen: React.FC = () => {
  const { projects, clients, tasks, openProject, toggleTaskDone, pushToast, isOwner } = useStudioOS() as any;
  const { copied, copy } = useCopy();
  const [prompts, setPrompts] = useState<PromptRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [clientId, setClientId] = useState<string>("all");
  const [q, setQ] = useState("");
  const [projectId, setProjectId] = useState<string | null>(() => { try { return localStorage.getItem("sos-workspace-project"); } catch { return null; } });
  const [tab, setTab] = useState<"prompts" | "tasks">("prompts");
  const [kind, setKind] = useState<"all" | Kind>("all");
  const [adding, setAdding] = useState(false);
  const [askN, setAskN] = useState(6);
  const [askKind, setAskKind] = useState<Kind>("video");

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    const { data, error } = await supabase.from("studio_prompts").select("*").is("archived_at", null).order("position").order("created_at");
    if (!error && data) setPrompts(data as PromptRow[]);
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);
  // Claude pushes prompts from outside — keep the panel live.
  useEffect(() => {
    const ch = supabase.channel("studio-prompts-live").on("postgres_changes", { event: "*", schema: "public", table: "studio_prompts" }, () => load(true)).subscribe();
    const t = setInterval(() => document.visibilityState === "visible" && load(true), 30000);
    return () => { supabase.removeChannel(ch); clearInterval(t); };
  }, [load]);

  const allProjects: StudioProject[] = projects || [];
  const clientName = useCallback((id?: string) => (clients || []).find((c: any) => c.id === id)?.name || "", [clients]);
  const openTasks = useCallback((pid: string) => (tasks || []).filter((t: StudioTask) => t.project_id === pid && t.status !== "done"), [tasks]);
  const promptCount = useMemo(() => {
    const m: Record<string, number> = {};
    prompts.forEach((p) => { m[p.project_id] = (m[p.project_id] || 0) + 1; });
    return m;
  }, [prompts]);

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

  const current = allProjects.find((p) => p.id === projectId) || list[0] || null;
  useEffect(() => { if (current) try { localStorage.setItem("sos-workspace-project", current.id); } catch { /* */ } }, [current]);
  const pPrompts = prompts.filter((p) => current && p.project_id === current.id && (kind === "all" || p.kind === kind));
  const pTasks = current ? openTasks(current.id).sort((a: StudioTask, b: StudioTask) => (a.due_date || "9999").localeCompare(b.due_date || "9999")) : [];
  const allForProject = prompts.filter((p) => current && p.project_id === current.id);

  const patch = async (id: string, change: Partial<PromptRow>) => {
    setPrompts((ps) => ps.map((p) => (p.id === id ? { ...p, ...change } : p)));
    const { error } = await supabase.from("studio_prompts").update(change).eq("id", id);
    if (error) { pushToast?.("Couldn't save — " + error.message, "warn"); load(true); }
  };
  const archive = async (id: string) => {
    setPrompts((ps) => ps.filter((p) => p.id !== id));
    const { error } = await supabase.from("studio_prompts").update({ archived_at: new Date().toISOString() }).eq("id", id);
    if (error) { pushToast?.("Couldn't archive — " + error.message, "warn"); load(true); } else pushToast?.("Prompt archived", "info");
  };
  const create = async (draft: { title: string; kind: Kind; tool: Tool; prompt: string; negative: string; aspect: string; duration: string }) => {
    if (!current) return;
    const nums = allForProject.map((p) => Number(p.code.split("-P").pop()) || 0);
    const code = `${current.code}-P${(nums.length ? Math.max(...nums) : 0) + 1}`;
    const settings: Record<string, string> = {};
    if (draft.aspect) settings.aspect = draft.aspect;
    if (draft.duration && draft.kind === "video") settings.duration = draft.duration;
    const { data, error } = await supabase.from("studio_prompts").insert({
      code, project_id: current.id, title: draft.title || code, kind: draft.kind, tool: draft.tool, prompt: draft.prompt,
      negative: draft.negative || null, settings, status: "ready", source: "studio", position: allForProject.length,
    }).select("*").single();
    if (error) { pushToast?.("Couldn't add — " + error.message, "warn"); return; }
    setPrompts((ps) => [...ps, data as PromptRow]);
    setAdding(false);
    pushToast?.(`${code} added`, "success");
  };

  const counts = { all: allForProject.length, image: allForProject.filter((p) => p.kind === "image").length, video: allForProject.filter((p) => p.kind === "video").length };
  const done = allForProject.filter((p) => p.status === "generated" || p.status === "approved").length;
  const progress = allForProject.length ? Math.round((done / allForProject.length) * 100) : 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-3">
        <div>
          <h1 className="sos-display text-[32px] md:text-[36px] font-semibold tracking-[-0.02em]"><span className="sos-gradient-text">Workspace</span></h1>
          <p className="text-[14px] max-w-2xl" style={{ color: "var(--sos-text-2)" }}>
            Pick a project, work its prompts and pending tasks. Ask Claude to write prompts — they land here live — then generate through the Higgsfield / PixVerse MCP.
          </p>
        </div>
        <div className="flex items-center gap-2 self-start">
          <span className="inline-flex items-center gap-2 h-9 px-3.5 rounded-full text-[12px] font-semibold" style={{ background: "var(--sos-ok-bg)", color: "var(--sos-ok-text)" }}>
            <span className="sos-live-dot" /> Live with Claude
          </span>
          <Btn icon={<RefreshCw className="w-4 h-4" />} onClick={() => load()} aria-label="Refresh">Refresh</Btn>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[300px_minmax(0,1fr)] gap-5 items-start">
        {/* Left — clients & projects */}
        <aside className="sos-card p-3 lg:sticky lg:top-4">
          <div className="p-2 space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2" style={{ color: "var(--sos-text-3)" }} />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a project" className={`${inputCls} pl-9 !py-2 !rounded-full`} style={inputStyle} />
            </div>
            <div className="relative">
              <select value={clientId} onChange={(e) => setClientId(e.target.value)} className={`${inputCls} !py-2 !rounded-full appearance-none pr-9 font-medium`} style={inputStyle}>
                <option value="all">All clients</option>
                {clientOptions.map((c: any) => <option key={c.id} value={c.id}>{c.name}{c.organisation && c.organisation !== c.name ? ` · ${c.organisation}` : ""}</option>)}
              </select>
              <ChevronDown className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: "var(--sos-text-3)" }} />
            </div>
          </div>
          <div className="mt-1 max-h-[62vh] overflow-y-auto pr-0.5 space-y-0.5">
            {list.length === 0 && <p className="px-3 py-6 text-[13px] text-center" style={{ color: "var(--sos-text-3)" }}>No live projects{clientId !== "all" ? " for this client" : ""}.</p>}
            {list.map((p, i) => {
              const active = current?.id === p.id;
              const open = openTasks(p.id).length;
              const pc = promptCount[p.id] || 0;
              return (
                <motion.button
                  key={p.id} type="button" onClick={() => { setProjectId(p.id); setAdding(false); }}
                  initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.24, ease: EASE, delay: Math.min(i, 10) * 0.025 }}
                  className="relative w-full text-left px-3 py-2.5 rounded-[14px] group"
                >
                  {active && <ActivePill layoutId="ws-project-pill" className="!rounded-[14px]" style={{ background: "var(--sos-violet-soft)", borderRadius: 14 }} />}
                  <span className="relative z-[1] flex items-center gap-3">
                    <span className="w-9 h-9 rounded-xl grid place-items-center text-[11px] font-bold shrink-0 transition-transform group-hover:scale-105"
                      style={active ? { background: "linear-gradient(135deg,#8B6CFF,#5B3FE4 55%,#4338CA)", color: "#fff", boxShadow: "0 6px 16px -8px rgba(91,63,228,.8)" } : { background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }}>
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
        </aside>

        {/* Right — the work */}
        <div className="min-w-0 space-y-5">
          {!current ? (
            <div className="sos-card p-10 text-center">
              <Sparkles className="w-8 h-8 mx-auto mb-3" style={{ color: "var(--sos-primary)" }} />
              <p className="text-[15px] font-semibold" style={{ color: "var(--sos-text-1)" }}>No live projects yet</p>
              <p className="text-[13px] mt-1" style={{ color: "var(--sos-text-2)" }}>Create a project, or ask Claude to set one up through the Studio OS connector.</p>
            </div>
          ) : (
            <AnimatePresence mode="wait">
              <motion.div key={current.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.28, ease: EASE }} className="space-y-5">
                {/* Project hero */}
                <section className="sos-card sos-aurora relative overflow-hidden p-5 md:p-6">
                  <span className="sos-orb" style={{ width: 220, height: 220, right: -60, top: -80, background: "rgba(124,92,255,.35)" }} />
                  <span className="sos-orb" style={{ width: 160, height: 160, right: 140, bottom: -90, background: "rgba(59,130,246,.25)", animationDelay: "-4s" }} />
                  <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 mb-1.5">
                        <Chip bg="var(--sos-surface-2)" fg="var(--sos-text-2)">{current.code}</Chip>
                        {clientName(current.client_id) && <Chip bg="var(--sos-violet-soft)" fg="var(--sos-primary)">{clientName(current.client_id)}</Chip>}
                        {(() => { const d = dueLabel(current.promised_date || current.hard_deadline); return d ? <Chip bg={d.late ? "var(--sos-danger-bg)" : d.soon ? "var(--sos-warn-bg)" : "var(--sos-surface-2)"} fg={d.late ? "var(--sos-danger-text)" : d.soon ? "var(--sos-warn-text)" : "var(--sos-text-2)"}>Due {d.text}</Chip> : null; })()}
                      </div>
                      <h2 className="sos-display text-[24px] md:text-[28px] font-semibold leading-tight truncate" style={{ color: "var(--sos-text-1)" }}>{current.title}</h2>
                      <div className="mt-3 flex items-center gap-3 max-w-md">
                        <div className="sos-bar flex-1 h-2 rounded-full overflow-hidden" style={{ background: "var(--sos-surface-2)" }}>
                          <span className="block h-full rounded-full" style={{ width: `${progress}%`, background: "linear-gradient(90deg,#8B6CFF,#5B3FE4)" }} />
                        </div>
                        <span className="text-[12px] font-semibold sos-tabular whitespace-nowrap" style={{ color: "var(--sos-text-2)" }}>{done}/{allForProject.length} generated</span>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button type="button" onClick={() => openProject(current.id)} className="sos-jelly sos-jelly-ghost inline-flex items-center gap-1.5 h-10 px-4 text-[13px]">
                        Open project <ArrowUpRight className="w-4 h-4" />
                      </button>
                      <button type="button" onClick={() => { setTab("prompts"); setAdding(true); }} className="sos-jelly inline-flex items-center gap-1.5 h-10 px-4 text-[13px]">
                        <Plus className="w-4 h-4" /> New prompt
                      </button>
                    </div>
                  </div>
                </section>

                {/* Ask Claude */}
                <section className="sos-card p-4 md:p-5">
                  <div className="flex flex-col md:flex-row md:items-center gap-3">
                    <span className="w-10 h-10 rounded-2xl grid place-items-center shrink-0" style={{ background: "linear-gradient(135deg,#F3EEFF,#E6EEFF)", color: "var(--sos-primary)" }}><Bot className="w-5 h-5" /></span>
                    <div className="flex-1 min-w-0">
                      <p className="text-[14px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Ask Claude to write prompts</p>
                      <p className="text-[12.5px]" style={{ color: "var(--sos-text-2)" }}>Copy the request, paste it in Claude (Studio OS connector on). New prompts appear below automatically.</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="inline-flex items-center h-10 rounded-full px-1" style={{ background: "var(--sos-surface-2)" }}>
                        {[3, 6, 10].map((n) => (
                          <button key={n} type="button" onClick={() => setAskN(n)} className="relative h-8 w-9 rounded-full text-[12.5px] font-semibold sos-tabular" style={{ color: askN === n ? "var(--sos-text-1)" : "var(--sos-text-3)" }}>
                            {askN === n && <ActivePill layoutId="ws-ask-n" style={{ background: "var(--sos-surface)", boxShadow: "0 2px 8px -3px rgba(16,24,40,.25)" }} />}
                            <span className="relative z-[1]">{n}</span>
                          </button>
                        ))}
                      </div>
                      <Pills id="ws-ask-kind" value={askKind} onChange={setAskKind} options={[{ id: "video", label: "Video" }, { id: "image", label: "Image" }]} />
                      <Btn tone="primary" icon={copied === "ask" ? <Check className="w-4 h-4" /> : <Wand2 className="w-4 h-4" />} onClick={() => copy("ask", claudeWrite(current, askN, askKind))}>
                        {copied === "ask" ? "Copied" : "Copy request"}
                      </Btn>
                    </div>
                  </div>
                </section>

                {/* Tabs */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Pills id="ws-tab" value={tab} onChange={setTab} options={[{ id: "prompts", label: "Prompts", count: allForProject.length }, { id: "tasks", label: "Pending tasks", count: pTasks.length }]} />
                  {tab === "prompts" && (
                    <div className="inline-flex p-1 rounded-full gap-0.5" style={{ background: "var(--sos-surface-2)" }}>
                      {(["all", "video", "image"] as const).map((k) => (
                        <button key={k} type="button" onClick={() => setKind(k)} className="relative h-8 px-3 rounded-full text-[12px] font-semibold capitalize" style={{ color: kind === k ? "var(--sos-text-1)" : "var(--sos-text-3)" }}>
                          {kind === k && <ActivePill layoutId="ws-kind" style={{ background: "var(--sos-surface)", boxShadow: "0 2px 8px -3px rgba(16,24,40,.25)" }} />}
                          <span className="relative z-[1] inline-flex items-center gap-1">{k === "video" ? <Film className="w-3.5 h-3.5" /> : k === "image" ? <ImageIcon className="w-3.5 h-3.5" /> : null}{k} <span className="sos-tabular opacity-70">{counts[k]}</span></span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {tab === "prompts" ? (
                  <div className="space-y-3">
                    <AnimatePresence initial={false}>
                      {adding && <NewPromptCard key="new" code={`${current.code}-P${allForProject.length + 1}`} onCancel={() => setAdding(false)} onSave={create} />}
                    </AnimatePresence>
                    {loading && !prompts.length ? (
                      <div className="grid gap-3">{[0, 1, 2].map((i) => <div key={i} className="sos-card h-36 animate-pulse" style={{ opacity: 0.6 }} />)}</div>
                    ) : pPrompts.length === 0 && !adding ? (
                      <div className="sos-card p-10 text-center">
                        <div className="w-14 h-14 rounded-2xl mx-auto grid place-items-center mb-3 sos-pop" style={{ background: "var(--sos-violet-soft)", color: "var(--sos-primary)" }}><Sparkles className="w-6 h-6" /></div>
                        <p className="text-[15px] font-semibold" style={{ color: "var(--sos-text-1)" }}>No prompts for {current.code} yet</p>
                        <p className="text-[13px] mt-1 mb-4" style={{ color: "var(--sos-text-2)" }}>Copy the request above into Claude, or write one here.</p>
                        <button type="button" onClick={() => setAdding(true)} className="sos-jelly inline-flex items-center gap-1.5 h-10 px-4 text-[13px]"><Plus className="w-4 h-4" /> Write a prompt</button>
                      </div>
                    ) : (
                      <motion.div layout className="grid gap-3">
                        <AnimatePresence initial={false}>
                          {pPrompts.map((p, i) => (
                            <PromptCard key={p.id} p={p} index={i} copied={copied} copy={copy} onPatch={(c) => patch(p.id, c)} onArchive={() => archive(p.id)} />
                          ))}
                        </AnimatePresence>
                      </motion.div>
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
                {!isOwner && <p className="text-[11.5px]" style={{ color: "var(--sos-text-3)" }}>You see prompts for projects you're on.</p>}
              </motion.div>
            </AnimatePresence>
          )}
        </div>
      </div>
    </div>
  );
};

/* ---------- prompt card ---------- */
const PromptCard: React.FC<{
  p: PromptRow; index: number; copied: string | null; copy: (k: string, t: string) => void;
  onPatch: (c: Partial<PromptRow>) => void; onArchive: () => void;
}> = ({ p, index, copied, copy, onPatch, onArchive }) => {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(p.prompt);
  const [neg, setNeg] = useState(p.negative || "");
  const [title, setTitle] = useState(p.title);
  const [expanded, setExpanded] = useState(false);
  const [addUrl, setAddUrl] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  useEffect(() => { if (!editing) { setText(p.prompt); setNeg(p.negative || ""); setTitle(p.title); } }, [p, editing]);
  const st = STATUS[p.status];
  const long = p.prompt.length > 320;
  const tool = p.tool !== "any" ? TOOLS[p.tool] : null;
  const results = p.results || [];

  const saveUrl = () => {
    const u = addUrl.trim();
    if (!/^https:\/\//i.test(u)) return;
    onPatch({ results: [...results, { url: u, at: new Date().toISOString() }].slice(-24), status: p.status === "approved" ? "approved" : "generated" });
    setAddUrl(""); setShowAdd(false);
  };

  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 12, scale: 0.985 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, x: -20, scale: 0.97 }}
      transition={{ duration: 0.3, ease: EASE, delay: Math.min(index, 8) * 0.03 }}
      className="sos-card p-4 md:p-5 group"
    >
      <div className="flex items-start gap-3">
        <span className="w-10 h-10 rounded-xl grid place-items-center shrink-0" style={p.kind === "video" ? { background: "linear-gradient(135deg,#EEE9FF,#E1E9FF)", color: "#5B3FE4" } : { background: "linear-gradient(135deg,#FFF2E2,#FFE7EC)", color: "#C2410C" }}>
          {p.kind === "video" ? <Film className="w-[18px] h-[18px]" /> : <ImageIcon className="w-[18px] h-[18px]" />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {editing ? (
              <input value={title} onChange={(e) => setTitle(e.target.value)} className={`${inputCls} !py-1.5 max-w-sm font-semibold`} style={inputStyle} />
            ) : (
              <h3 className="text-[15px] font-semibold truncate" style={{ color: "var(--sos-text-1)" }}>{p.title}</h3>
            )}
            <span className="text-[11.5px] font-semibold sos-tabular" style={{ color: "var(--sos-text-3)" }}>{p.code}</span>
            {p.source === "claude" && <Chip bg="linear-gradient(135deg,#F3EEFF,#E6EEFF)" fg="var(--sos-primary)"><Bot className="w-3 h-3" /> Claude</Chip>}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
            <StatusPicker value={p.status} onChange={(s) => onPatch({ status: s })} />
            {tool && <Chip bg="var(--sos-surface-2)" fg="var(--sos-text-2)">{tool.label}</Chip>}
            {settingsLine(p.settings) && <Chip bg="var(--sos-surface-2)" fg="var(--sos-text-2)">{settingsLine(p.settings)}</Chip>}
            {(p.tags || []).slice(0, 4).map((t) => <Chip key={t} bg="transparent" fg="var(--sos-text-3)">#{t}</Chip>)}
          </div>
        </div>
        <div className="flex items-center gap-0.5 opacity-70 group-hover:opacity-100 transition-opacity">
          <button type="button" onClick={() => setEditing((e) => !e)} className="p-2 rounded-full hover:bg-[var(--sos-surface-2)]" style={{ color: "var(--sos-text-3)" }} aria-label="Edit"><Pencil className="w-4 h-4" /></button>
          <button type="button" onClick={onArchive} className="p-2 rounded-full hover:bg-[var(--sos-surface-2)]" style={{ color: "var(--sos-text-3)" }} aria-label="Archive"><Archive className="w-4 h-4" /></button>
        </div>
      </div>

      {editing ? (
        <div className="mt-3 space-y-2">
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} className={`${inputCls} leading-relaxed resize-y`} style={inputStyle} />
          <input value={neg} onChange={(e) => setNeg(e.target.value)} placeholder="Negative prompt (optional)" className={inputCls} style={inputStyle} />
          <div className="flex justify-end gap-2">
            <Btn tone="ghost" size="sm" onClick={() => setEditing(false)}>Cancel</Btn>
            <Btn tone="primary" size="sm" icon={<Check className="w-3.5 h-3.5" />} disabled={!text.trim()} onClick={() => { onPatch({ prompt: text.trim(), negative: neg.trim() || null, title: title.trim() || p.code }); setEditing(false); }}>Save</Btn>
          </div>
        </div>
      ) : (
        <div className="mt-3 rounded-2xl p-3.5 relative" style={{ background: "var(--sos-surface-2)" }}>
          <p className={`text-[13.5px] leading-relaxed whitespace-pre-wrap ${!expanded && long ? "line-clamp-4" : ""}`} style={{ color: "var(--sos-text-1)" }}>{p.prompt}</p>
          {p.negative && (expanded || !long) && <p className="text-[12.5px] mt-2" style={{ color: "var(--sos-text-3)" }}><span className="font-semibold">Negative:</span> {p.negative}</p>}
          {long && <button type="button" onClick={() => setExpanded((x) => !x)} className="mt-1.5 text-[12px] font-semibold" style={{ color: "var(--sos-primary)" }}>{expanded ? "Show less" : "Show all"}</button>}
        </div>
      )}

      {results.length > 0 && (
        <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
          {results.slice().reverse().map((r, i) => (
            <a key={r.url + i} href={r.url} target="_blank" rel="noreferrer" className="sos-row-thumb relative shrink-0 w-28 h-20 rounded-xl overflow-hidden border hover:-translate-y-0.5" style={{ borderColor: "var(--sos-border)", background: "var(--sos-surface-2)" }} title={r.note || r.url}>
              {r.thumb || /\.(png|jpe?g|webp|gif|avif)(\?|$)/i.test(r.url) ? (
                <img src={r.thumb || r.url} alt="" loading="lazy" className="w-full h-full object-cover" />
              ) : /\.(mp4|webm|mov)(\?|$)/i.test(r.url) ? (
                <video src={r.url} muted playsInline preload="metadata" className="w-full h-full object-cover" />
              ) : (
                <span className="w-full h-full grid place-items-center" style={{ color: "var(--sos-text-3)" }}><ExternalLink className="w-4 h-4" /></span>
              )}
              {r.tool && <span className="absolute left-1 bottom-1 text-[9.5px] font-semibold px-1.5 py-0.5 rounded-full bg-black/55 text-white">{r.tool}</span>}
            </a>
          ))}
        </div>
      )}

      {!editing && (
        <div className="mt-3.5 flex flex-wrap items-center gap-2">
          <Btn tone="primary" size="sm" icon={copied === p.id + ":c" ? <Check className="w-3.5 h-3.5" /> : <Bot className="w-3.5 h-3.5" />} onClick={() => copy(p.id + ":c", claudeGenerate(p))}>
            {copied === p.id + ":c" ? "Copied" : "Generate with Claude"}
          </Btn>
          <Btn size="sm" icon={copied === p.id + ":p" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />} onClick={() => copy(p.id + ":p", fullText(p))}>
            {copied === p.id + ":p" ? "Copied" : "Copy prompt"}
          </Btn>
          {(tool ? [tool] : Object.values(TOOLS)).map((t) => (
            <a key={t.label} href={t.href} target="_blank" rel="noreferrer" className="sos-pill-btn sos-shimmer h-8 px-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5" style={{ background: "transparent", color: "var(--sos-text-2)", boxShadow: "inset 0 0 0 1px var(--sos-border)" }}>
              <span className="relative z-[3] inline-flex items-center gap-1">{t.label} <ExternalLink className="w-3 h-3" /></span>
            </a>
          ))}
          <div className="ml-auto">
            <AnimatePresence mode="wait" initial={false}>
              {showAdd ? (
                <motion.div key="f" initial={{ opacity: 0, width: 0 }} animate={{ opacity: 1, width: "auto" }} exit={{ opacity: 0, width: 0 }} transition={{ duration: 0.22, ease: EASE }} className="flex items-center gap-1.5 overflow-hidden">
                  <input autoFocus value={addUrl} onChange={(e) => setAddUrl(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") saveUrl(); if (e.key === "Escape") setShowAdd(false); }} placeholder="https://… result link" className={`${inputCls} !py-1.5 !rounded-full w-56`} style={inputStyle} />
                  <Btn tone="primary" size="sm" disabled={!/^https:\/\//i.test(addUrl.trim())} onClick={saveUrl}>Add</Btn>
                  <button type="button" onClick={() => setShowAdd(false)} className="p-1.5 rounded-full" style={{ color: "var(--sos-text-3)" }} aria-label="Cancel"><X className="w-4 h-4" /></button>
                </motion.div>
              ) : (
                <motion.div key="b" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                  <Btn tone="ghost" size="sm" icon={<Link2 className="w-3.5 h-3.5" />} onClick={() => setShowAdd(true)}>Add result</Btn>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      )}
    </motion.article>
  );
};

const StatusPicker: React.FC<{ value: PStatus; onChange: (s: PStatus) => void }> = ({ value, onChange }) => {
  const [open, setOpen] = useState(false);
  const st = STATUS[value];
  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} onBlur={() => setTimeout(() => setOpen(false), 120)}
        className="inline-flex items-center gap-1 h-6 pl-2.5 pr-1.5 rounded-full text-[11.5px] font-semibold transition-transform active:scale-95" style={{ background: st.bg, color: st.fg }}>
        {value === "generating" && <span className="sos-live-dot !w-1.5 !h-1.5" />}
        {st.label}<ChevronDown className="w-3 h-3" />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div initial={{ opacity: 0, y: -4, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -4, scale: 0.97 }} transition={{ duration: 0.16, ease: EASE }}
            className="absolute z-20 left-0 mt-1 p-1 rounded-2xl border min-w-[150px]" style={{ background: "var(--sos-surface)", borderColor: "var(--sos-border)", boxShadow: "var(--sos-shadow-hover)" }}>
            {STATUS_ORDER.map((s) => (
              <button key={s} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange(s); setOpen(false); }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[12.5px] font-medium hover:bg-[var(--sos-surface-2)]" style={{ color: "var(--sos-text-1)" }}>
                <span className="w-2 h-2 rounded-full" style={{ background: STATUS[s].fg }} />{STATUS[s].label}{s === value && <Check className="w-3.5 h-3.5 ml-auto" />}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

/* ---------- new prompt ---------- */
const NewPromptCard: React.FC<{ code: string; onCancel: () => void; onSave: (d: { title: string; kind: Kind; tool: Tool; prompt: string; negative: string; aspect: string; duration: string }) => Promise<void> }> = ({ code, onCancel, onSave }) => {
  const [d, setD] = useState({ title: "", kind: "video" as Kind, tool: "any" as Tool, prompt: "", negative: "", aspect: "16:9", duration: "5s" });
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof d>(k: K, v: (typeof d)[K]) => setD((x) => ({ ...x, [k]: v }));
  return (
    <motion.section initial={{ opacity: 0, y: -10, height: 0 }} animate={{ opacity: 1, y: 0, height: "auto" }} exit={{ opacity: 0, y: -8, height: 0 }} transition={{ duration: 0.3, ease: EASE }} className="overflow-hidden">
      <div className="sos-card sos-aurora relative overflow-hidden p-4 md:p-5">
        <div className="flex items-center justify-between mb-3">
          <h3 className="sos-display text-[18px] font-semibold" style={{ color: "var(--sos-text-1)" }}>New prompt <span className="text-[12px] font-semibold sos-tabular" style={{ color: "var(--sos-text-3)" }}>{code}</span></h3>
          <button type="button" onClick={onCancel} className="p-1.5 rounded-full hover:bg-[var(--sos-surface-2)]" style={{ color: "var(--sos-text-3)" }} aria-label="Close"><X className="w-4 h-4" /></button>
        </div>
        <div className="grid gap-2.5">
          <div className="grid sm:grid-cols-[1fr_auto_auto] gap-2.5 items-center">
            <input value={d.title} onChange={(e) => set("title", e.target.value)} placeholder="Title — e.g. Opening wide shot" className={inputCls} style={inputStyle} />
            <Pills id="ws-new-kind" value={d.kind} onChange={(v) => set("kind", v)} options={[{ id: "video", label: "Video" }, { id: "image", label: "Image" }]} />
            <Pills id="ws-new-tool" value={d.tool} onChange={(v) => set("tool", v)} options={[{ id: "any", label: "Any" }, { id: "higgsfield", label: "Higgsfield" }, { id: "pixverse", label: "PixVerse" }]} />
          </div>
          <textarea autoFocus value={d.prompt} onChange={(e) => set("prompt", e.target.value)} rows={5} placeholder="Describe the shot: subject, action, camera, lens, light, mood, style…" className={`${inputCls} leading-relaxed resize-y`} style={inputStyle} />
          <div className="grid sm:grid-cols-[1fr_140px_120px] gap-2.5">
            <input value={d.negative} onChange={(e) => set("negative", e.target.value)} placeholder="Negative prompt (optional)" className={inputCls} style={inputStyle} />
            <select value={d.aspect} onChange={(e) => set("aspect", e.target.value)} className={inputCls} style={inputStyle}>
              {["16:9", "9:16", "1:1", "4:5", "21:9"].map((a) => <option key={a}>{a}</option>)}
            </select>
            <select value={d.duration} onChange={(e) => set("duration", e.target.value)} disabled={d.kind !== "video"} className={`${inputCls} disabled:opacity-50`} style={inputStyle}>
              {["5s", "8s", "10s"].map((a) => <option key={a}>{a}</option>)}
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Btn tone="ghost" onClick={onCancel}>Cancel</Btn>
            <Btn tone="primary" icon={<Plus className="w-4 h-4" />} disabled={!d.prompt.trim() || busy} onClick={async () => { setBusy(true); await onSave(d); setBusy(false); }}>{busy ? "Saving…" : "Add prompt"}</Btn>
          </div>
        </div>
      </div>
    </motion.section>
  );
};

import { StudioActionOverflow, confirmStudioDestruction, logStudioDestruction, PROJECT_DELETE_EFFECTS } from "../components/StudioActionOverflow";
import { PrismProjectProgress } from "../components/PrismProjectProgress";
import { useTheme as usePrismTheme } from "../aura";
import { FeedbackIdentity, feedbackProjectStyle } from "./ClientFeedbackPills";
import "./client-feedback.css";
import {Handoffs} from "../../review/Handoffs";
import React, { useEffect, useMemo, useState } from "react";
import { ProjectBillingButton } from "../components/ProjectBillingButton";
import { AnimatePresence, motion } from "motion/react";
import { EpisodeTracker, currentEpisode } from "../../review/EpisodeTracker";
import { StageHistoryButton, StageNoteBox, StageTimelineList, useStageTimeline } from "../components/StageHistory";
import { usePortalPresence } from "../components/PortalPresence";
import { DeliveryTimelineCard } from "../components/DeliveryTimelineCard";
import { ActivePill } from "../motion";
import { format, parseISO } from "date-fns";
import { ArrowLeft, ChevronDown, MessageSquare, X, Calendar, Check, CheckCircle2, Diamond, Film, Lock, Minus, Plus, RotateCcw, Send, Sparkles, UserPlus } from "lucide-react";
import { FeedbackBadge, useClientFeedback, useProjectFeedback } from "../components/ClientFeedbackContext";
import { ProjectFeedbackPanel } from "../components/FeedbackBoard";
import { useStudioOS } from "../StudioOSContext";
import { GateStatusChip, HealthPill, StackedAvatars } from "../components/StatusChip";
import { BoardScreen } from "./BoardScreen";
import { TableScreen } from "./TableScreen";
import { ProjectEmailsTab } from "../components/ProjectEmailsTab";
import { AssignMembersModal, MemberStack } from "../components/Team";
import { ProjectMoneyTab } from "../components/Money";
import { supabase } from "../../lib/supabase";
import { ProjectDeliverablesTab, SendForApprovalModal } from "../components/ProjectDeliverables";
import { ApprovalHistory, AssetsAdmin, ChangeRequestsAdmin, ProjectMessagesPanel, ReviewCommentsAdmin, ShotsAdmin, useFocusFlash } from "../components/ProductionAdmin";
import { computeGenerationEstimate } from "../forecastEngine";
import { GateStatus, GenerationBlockStatus, type StudioGate, type StudioTask, type StudioProject } from "../types";
import { ThemedSelect } from "../../components/ThemedSelect";
import { askConfirm, askPrompt } from "../../components/ConfirmDialog";

const GATE_LABEL: Record<GateStatus, string> = { not_started: "Not started", in_work: "In work", waiting_on_client: "Awaiting client review", revising: "Revising", approved: "Completed", skipped: "Skipped" };
const GATE_TONE: Record<GateStatus, { bg: string; fg: string }> = {
  not_started: { bg: "var(--sos-surface-2)", fg: "var(--sos-text-2)" },
  in_work: { bg: "#E8F0FF", fg: "#1D4FD8" },
  waiting_on_client: { bg: "#FFF3E0", fg: "#9A4A00" },
  revising: { bg: "#FDF2F8", fg: "#BE185D" },
  approved: { bg: "#E7F7EE", fg: "#17663F" },
  skipped: { bg: "var(--sos-surface-2)", fg: "var(--sos-text-3)" },
};
/** Milestone status as a coloured dropdown pill. */
export const GateStatusSelect: React.FC<{ status: GateStatus; needsApproval?: boolean; onChange: (s: GateStatus) => void }> = ({ status, needsApproval, onChange }) => {
  const t = GATE_TONE[status];
  return (
    <span className="relative inline-flex items-center">
      <ThemedSelect
        value={status}
        onChange={(e) => onChange(e.target.value as GateStatus)}
        className="appearance-none h-7 pl-3 pr-7 rounded-full text-[12px] font-semibold cursor-pointer transition-shadow hover:shadow-[0_0_0_3px_color-mix(in srgb, var(--sos-primary-fill) 12%, transparent)]"
        style={{ background: t.bg, color: t.fg }}
        aria-label="Milestone status"
        title="Change status — the client portal shows it"
      >
        {(["not_started", "in_work", ...(needsApproval ? (["waiting_on_client", "revising"] as GateStatus[]) : []), "approved", "skipped"] as GateStatus[]).map((s) => (
          <option key={s} value={s}>{s === "waiting_on_client" && status !== s ? "Send for client review…" : GATE_LABEL[s]}</option>
        ))}
      </ThemedSelect>
      <ChevronDown className="w-3.5 h-3.5 absolute right-2 pointer-events-none" style={{ color: t.fg }} />
    </span>
  );
};

/** Compact milestone row: tick, name + status side by side, small facts, and actions. */
const MilestoneRow: React.FC<{ gate: StudioGate; revisions: StudioTask[]; onToggle: () => void; onStatus: (s: GateStatus) => void; onOpen: () => void; onSend: () => void }> = ({ gate: g, revisions, onToggle, onStatus, onOpen, onSend }) => {
  const open = revisions.filter((t) => t.status !== "done").length;
  const done = g.status === "approved";
  return (
    <div data-focus={`gate:${g.id}`} className="sos-tile sos-row flex flex-wrap md:flex-nowrap items-center gap-3 px-4 py-3">
      <button
        type="button"
        onClick={onToggle}
        className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-all duration-300 hover:scale-110"
        style={done ? { background: "linear-gradient(135deg, #34D399, #16A34A)", color: "#fff", boxShadow: "0 6px 14px -6px rgba(22,163,74,0.7)" } : { background: "var(--sos-surface)", color: "var(--sos-text-3)", border: "1.5px solid var(--sos-border)" }}
        aria-label={done ? `Mark ${g.name} not completed` : `Mark ${g.name} completed`}
        title={done ? "Completed — click to undo" : "Mark completed"}
      >
        <Check className="w-4 h-4" />
      </button>
      <div className="min-w-0 flex-1 flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="text-[15px] font-semibold min-w-0 truncate" style={{ color: done ? "var(--sos-text-2)" : "var(--sos-text-1)" }}>
          {g.name.replace(/^Ep \d+ · /, "")}
          {g.needs_client_approval && <Diamond className="inline w-2.5 h-2.5 ml-1.5 -mt-0.5 fill-current" style={{ color: "#D97706" }} aria-label="Needs client approval" />}
        </span>
        <GateStatusSelect status={g.status} needsApproval={g.needs_client_approval} onChange={onStatus} />
        {g.episode ? <span className="text-[11px] font-bold px-2 py-0.5 rounded-full" style={{ background: "var(--sos-violet-soft)", color: "var(--sos-primary)" }}>Ep {g.episode}</span> : null}
        {g.revision_round > 0 && <span className="text-[11px] sos-tabular" style={{ color: g.revision_round > g.revisions_included ? "#B42318" : "var(--sos-text-3)" }}>round {g.revision_round}/{g.revisions_included}</span>}
      </div>
      <div className="flex items-center gap-2 shrink-0 ml-auto">
        <button type="button" onClick={onOpen} className="sos-jelly sos-jelly-ghost inline-flex items-center gap-1.5 h-8 px-3 text-[12px]" title="Client changes, notes, files and history">
          <MessageSquare className="w-3.5 h-3.5" /> {open ? <span style={{ color: "#B42318" }}>{open} change{open > 1 ? "s" : ""}</span> : "Details"}
        </button>
        {!done && (
          <button type="button" onClick={onSend} className="sos-jelly inline-flex items-center gap-1.5 h-8 px-3.5 text-[12px]" title="Send a file and/or note to the client">
            <Send className="w-3.5 h-3.5" /> {g.status === "waiting_on_client" ? "Resend" : g.needs_client_approval ? "Send for approval" : "Send"}
          </button>
        )}
      </div>
    </div>
  );
};

/** Side panel for one milestone: status, client change requests (all rounds, collapsible), notes, files and history. */
const MilestoneDrawer: React.FC<{ project: StudioProject; gate: StudioGate; revisions: StudioTask[]; onStatus: (s: GateStatus) => void; onTask: (id: string, st: "todo" | "in_progress" | "done") => void; onSend: () => void; onClose: () => void }> = ({ project, gate, revisions, onStatus, onTask, onSend, onClose }) => {
  const tl = useStageTimeline(project, gate);
  return (
    <motion.div className="fixed inset-0 z-50 flex justify-end bg-black/35" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
      <motion.aside initial={{ x: 40, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 40, opacity: 0 }} transition={{ type: "spring", stiffness: 380, damping: 34 }} onClick={(e) => e.stopPropagation()} className="h-full w-full sm:max-w-[520px] flex flex-col shadow-2xl" style={{ background: "var(--sos-surface)" }}>
        <div className="p-5 border-b space-y-3" style={{ borderColor: "var(--sos-border)" }}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-wider" style={{ color: "var(--sos-text-3)" }}>{project.code}{gate.episode ? ` · Episode ${gate.episode}` : ""}</p>
              <h3 className="sos-display text-[20px] font-semibold" style={{ color: "var(--sos-text-1)" }}>{gate.name.replace(/^Ep \d+ · /, "")}</h3>
            </div>
            <button type="button" onClick={onClose} className="w-9 h-9 rounded-full flex items-center justify-center shrink-0" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }} aria-label="Close">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <GateStatusSelect status={gate.status} needsApproval={gate.needs_client_approval} onChange={onStatus} />
            {gate.status !== "approved" && (
              <button type="button" onClick={onSend} className="sos-jelly inline-flex items-center gap-1.5 h-8 px-3.5 text-[12px]">
                <Send className="w-3.5 h-3.5" /> {gate.needs_client_approval ? "Send for approval" : "Send file / note"}
              </button>
            )}
          </div>
        </div>
        <div className="flex-1 overflow-y-auto overscroll-contain p-5 space-y-5">
          {revisions.length > 0 && <RevisionChecklist project={project} gate={gate} tasks={revisions} onStatus={onTask} />}
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider mb-2" style={{ color: "var(--sos-text-3)" }}>Sent & received</p>
            <StageTimelineList events={tl.events} />
          </div>
        </div>
        <div className="p-4 border-t" style={{ borderColor: "var(--sos-border)", paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}>
          <StageNoteBox gate={gate} canSend={Boolean(project.client_id)} note={tl.note} setNote={tl.setNote} busy={tl.busy} send={tl.send} />
        </div>
      </motion.aside>
    </motion.div>
  );
};

/** Episode grid + "work on several episodes" bulk tools. */
const EpisodePanel: React.FC<{ gates: StudioGate[]; selected: number; onSelect: (n: number) => void; multi: number[]; setMulti: (m: number[]) => void; onBulk: (eps: number[], stage: string, status: GateStatus) => void }> = ({ gates, selected, onSelect, multi, setMulti, onBulk }) => {
  const [multiMode, setMultiMode] = React.useState(false);
  const stages = [...new Set(gates.filter((g) => g.episode).map((g) => g.name.replace(/^Ep \d+ · /, "")))];
  const [stage, setStage] = React.useState(stages[0] || "");
  const [status, setStatus] = React.useState<GateStatus>("in_work");
  return (
    <div className="p-4 rounded-[18px] space-y-3" style={{ background: "var(--sos-surface-2)" }}>
      <EpisodeTracker
        gates={gates}
        selected={multiMode ? -1 : selected}
        multi={multiMode ? multi : undefined}
        onSelect={(ep) => (multiMode ? setMulti(multi.includes(ep) ? multi.filter((x) => x !== ep) : [...multi, ep].sort((a, b) => a - b)) : onSelect(ep))}
      />
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            setMultiMode((m) => !m);
            setMulti(multiMode ? [] : [selected]);
          }}
          className="h-8 px-3 rounded-full text-[12px] font-semibold border"
          style={multiMode ? { background: "var(--sos-ink)", color: "var(--sos-ink-text)", borderColor: "var(--sos-ink)" } : { background: "var(--sos-surface)", color: "var(--sos-text-2)", borderColor: "var(--sos-border)" }}
        >
          {multiMode ? `Working on ${multi.length} episode${multi.length === 1 ? "" : "s"} · done` : "Work on several episodes"}
        </button>
        {multiMode && multi.length > 0 && (
          <>
            <span className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>Set</span>
            <ThemedSelect value={stage} onChange={(e) => setStage(e.target.value)} className="h-8 px-2.5 rounded-full border text-[12px] font-semibold" style={{ background: "var(--sos-surface)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" }}>
              {stages.map((s) => <option key={s} value={s}>{s}</option>)}
            </ThemedSelect>
            <span className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>to</span>
            <ThemedSelect value={status} onChange={(e) => setStatus(e.target.value as GateStatus)} className="h-8 px-2.5 rounded-full border text-[12px] font-semibold" style={{ background: "var(--sos-surface)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" }}>
              {(["not_started", "in_work", "revising", "approved", "skipped"] as GateStatus[]).map((s) => <option key={s} value={s}>{GATE_LABEL[s]}</option>)}
            </ThemedSelect>
            <button type="button" onClick={() => onBulk(multi, stage, status)} className="sos-jelly inline-flex items-center h-8 px-3.5 text-[12px]">Apply to Ep {multi.join(", ")}</button>
          </>
        )}
      </div>
    </div>
  );
};

const REV_STATUS: Array<{ id: "todo" | "in_progress" | "done"; label: string; bg: string; fg: string }> = [
  { id: "todo", label: "To do", bg: "var(--sos-surface-2)", fg: "var(--sos-text-2)" },
  { id: "in_progress", label: "In progress", bg: "#E8F0FF", fg: "#1D4FD8" },
  { id: "done", label: "Addressed", bg: "#E7F7EE", fg: "#17663F" },
];

/** The client's change requests for one stage, as a live checklist. The client sees every status change. */
const RevisionChecklist: React.FC<{ project: StudioProject; gate: StudioGate; tasks: StudioTask[]; onStatus: (id: string, st: "todo" | "in_progress" | "done") => void }> = ({ project, gate, tasks, onStatus }) => {
  const [showAll, setShowAll] = React.useState(false);
  if (!tasks.length) return null;
  const round = (t: StudioTask) => Number(String(t.source_ref || "").match(/:r(\d+)$/)?.[1] || 1);
  const maxRound = Math.max(...tasks.map(round));
  const list = (showAll ? tasks : tasks.filter((t) => round(t) === maxRound)).slice().sort((a, b) => round(b) - round(a) || a.created_at.localeCompare(b.created_at));
  const current = tasks.filter((t) => round(t) === maxRound);
  const done = current.filter((t) => t.status === "done").length;
  const approved = gate.status === "approved";
  return (
    <div className="ml-4 sm:ml-10 -mt-1 mb-1 p-3 rounded-[20px] space-y-1.5" style={{ background: "var(--sos-surface-2)" }}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-[12px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
          Client changes · round {maxRound}
        </p>
        <span className="text-[11px] font-bold px-2 py-0.5 rounded-full sos-tabular" style={approved || done === current.length ? { background: "#E7F7EE", color: "#17663F" } : { background: "#FFF3E0", color: "#9A4A00" }}>
          {approved ? "Approved by client" : `${done}/${current.length} addressed`}
        </span>
        <div className="sos-bar h-1.5 flex-1 min-w-[60px] max-w-[160px]">
          <span className={done === current.length ? "done" : ""} style={{ width: `${current.length ? Math.round((done / current.length) * 100) : 0}%` }} />
        </div>
        {tasks.length > current.length && (
          <button type="button" onClick={() => setShowAll((v) => !v)} className="text-[11px] font-semibold ml-auto" style={{ color: "var(--sos-primary)" }}>
            {showAll ? "Latest round only" : "All rounds"}
          </button>
        )}
      </div>
      {list.map((t) => {
        const st = REV_STATUS.find((x) => x.id === (t.status === "done" ? "done" : ["in_progress", "in_review", "revising"].includes(t.status) ? "in_progress" : "todo"))!;
        const title = t.title.replace(/^.*? R\d+:\s*/, "");
        return (
          <div key={t.id} className="flex flex-wrap sm:flex-nowrap items-center gap-2 px-2.5 py-2 rounded-[12px]" style={{ background: "var(--sos-surface)" }}>
            <div className="flex-1 min-w-0 text-[13px]" style={feedbackProjectStyle(project.id)}>
              <FeedbackIdentity project={project} episode={gate.episode} />
              <span className="scf-title-pill" style={{ textDecoration: st.id === "done" ? "line-through" : undefined }}>
                {showAll && <span className="text-[10px] font-bold mr-1.5" style={{ color: "var(--sos-text-3)" }}>R{round(t)}</span>}
                {title}
              </span>
            </div>
            <div className="inline-flex p-0.5 rounded-full shrink-0" style={{ background: "var(--sos-surface-2)" }}>
              {REV_STATUS.map((o) => (
                <button key={o.id} type="button" onClick={() => onStatus(t.id, o.id)} className="h-7 px-2.5 rounded-full text-[11px] font-semibold transition-colors" style={st.id === o.id ? { background: o.bg === "var(--sos-surface-2)" ? "var(--sos-surface)" : o.bg, color: o.fg, boxShadow: "0 1px 2px rgba(0,0,0,0.06)" } : { color: "var(--sos-text-3)" }}>
                  {o.id === "done" ? "✓ Addressed" : o.label}
                </button>
              ))}
            </div>
          </div>
        );
      })}
      <p className="text-[10.5px]" style={{ color: "var(--sos-text-3)" }}>The client sees each status live and gets a notification when you mark a change addressed.</p>
    </div>
  );
};

/** One milestone in the Client changes tab: status, the client's change requests, and the full back-and-forth. */
const MilestoneCommsCard: React.FC<{ project: StudioProject; gate: StudioGate; tasks: StudioTask[]; defaultOpen: boolean; onStatus: (s: GateStatus) => void; onTask: (id: string, st: "todo" | "in_progress" | "done") => void; onSend: () => void }> = ({ project, gate, tasks, defaultOpen, onStatus, onTask, onSend }) => {
  const [open, setOpen] = React.useState(defaultOpen);
  const tl = useStageTimeline(project, gate);
  const openRevs = tasks.filter((t) => t.status !== "done").length;
  return (
    <div className="sos-card overflow-hidden" style={{ boxShadow: gate.status === "waiting_on_client" ? "0 0 0 1.5px rgba(245,158,11,0.45), 0 12px 30px -16px rgba(245,158,11,0.5)" : undefined }}>
      <div className="flex flex-wrap items-center gap-3 p-4">
        <button type="button" onClick={() => setOpen((o) => !o)} className="flex items-center gap-2 min-w-0 flex-1 text-left" aria-expanded={open}>
          <span className="text-[11px] font-bold sos-tabular shrink-0" style={{ color: "var(--sos-primary)" }}>{gate.code}</span>
          <span className="text-[15px] font-semibold truncate" style={{ color: "var(--sos-text-1)" }}>{gate.name}</span>
          {openRevs > 0 && <span className="shrink-0 text-[11px] font-bold px-2 py-0.5 rounded-full" style={{ background: "#FFF3E0", color: "#9A4A00" }}>{openRevs} open change{openRevs > 1 ? "s" : ""}</span>}
          {tl.events && tl.events.length > 0 && <span className="shrink-0 text-[11px]" style={{ color: "var(--sos-text-3)" }}>· {tl.events.length} event{tl.events.length > 1 ? "s" : ""}</span>}
          <ChevronDown className={`w-4 h-4 shrink-0 ml-auto transition-transform ${open ? "rotate-180" : ""}`} style={{ color: "var(--sos-text-3)" }} />
        </button>
        <GateStatusSelect status={gate.status} needsApproval={gate.needs_client_approval} onChange={onStatus} />
        {gate.needs_client_approval && gate.status !== "approved" && (
          <button type="button" onClick={onSend} className="sos-jelly inline-flex items-center gap-1.5 h-8 px-3.5 text-[12px]">
            <Send className="w-3.5 h-3.5" /> {gate.status === "waiting_on_client" ? "Resend" : "Send for review"}
          </button>
        )}
      </div>
      {open && (
        <div className="px-4 pb-4 space-y-4">
          <RevisionChecklist project={project} gate={gate} tasks={tasks} onStatus={onTask} />
          <StageTimelineList events={tl.events} compact />
          <StageNoteBox gate={gate} canSend={Boolean(project.client_id)} note={tl.note} setNote={tl.setNote} busy={tl.busy} send={tl.send} />
        </div>
      )}
    </div>
  );
};

const ClientChangesTab: React.FC<{ project: StudioProject; gates: StudioGate[]; tasks: StudioTask[]; onStatus: (gateId: string, s: GateStatus) => void; onTask: (id: string, st: "todo" | "in_progress" | "done") => void; onSend: (gateId: string) => void }> = ({ project, gates, tasks, onStatus, onTask, onSend }) => {
  const [all, setAll] = React.useState(false);
  const hasEps = gates.some((g) => g.episode);
  const [ep, setEp] = React.useState(() => currentEpisode(gates));
  const revs = tasks.filter((t) => t.source === "portal" && !t.archived_at);
  const inEp = (g: StudioGate) => !hasEps || !g.episode || g.episode === ep;
  const active = gates.filter((g) => inEp(g) && (g.status !== "not_started" || revs.some((t) => t.gate_id === g.id)));
  const shown = all ? gates.filter(inEp) : active;
  const open = revs.filter((t) => t.status !== "done").length;
  const waiting = gates.filter((g) => g.status === "waiting_on_client");
  return (
    <div className="space-y-4">
      <div className="sos-card sos-hero p-5 flex flex-wrap items-center gap-x-8 gap-y-3">
        <div>
          <h2 className="sos-display text-[22px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Client changes & communication</h2>
          <p className="text-[13px]" style={{ color: "var(--sos-text-2)" }}>Every milestone: its status (as the client sees it), their change requests, and everything sent and received.</p>
        </div>
        <div className="flex gap-6 ml-auto">
          {[
            ["Open changes", open, open ? "#9A4A00" : "var(--sos-text-1)"],
            ["Awaiting client", waiting.length, waiting.length ? "#D97706" : "var(--sos-text-1)"],
            ["Addressed", revs.filter((t) => t.status === "done").length, "#17663F"],
          ].map(([k, v, c]) => (
            <div key={k as string}>
              <p className="sos-num text-[26px] font-semibold leading-none" style={{ color: c as string }}>{v as number}</p>
              <p className="text-[11px] font-bold uppercase tracking-wider mt-1" style={{ color: "var(--sos-text-3)" }}>{k}</p>
            </div>
          ))}
        </div>
      </div>
      {hasEps && (
        <div className="sos-card p-4">
          <EpisodeTracker gates={gates} selected={ep} onSelect={setEp} />
        </div>
      )}
      {shown.map((g) => (
        <MilestoneCommsCard
          key={g.id}
          project={project}
          gate={g}
          tasks={revs.filter((t) => t.gate_id === g.id)}
          defaultOpen={g.status === "waiting_on_client" || g.status === "revising" || revs.some((t) => t.gate_id === g.id && t.status !== "done")}
          onStatus={(st) => onStatus(g.id, st)}
          onTask={onTask}
          onSend={() => onSend(g.id)}
        />
      ))}
      {gates.length > active.length && (
        <button type="button" onClick={() => setAll((v) => !v)} className="text-[13px] font-semibold" style={{ color: "var(--sos-primary)" }}>
          {all ? "Hide milestones that haven't started" : `Show all ${gates.length} milestones`}
        </button>
      )}
    </div>
  );
};

export const ProjectDetailScreen: React.FC = () => {
  const { theme: visualTheme, allowPrism } = usePrismTheme();
  const {
    projects,
    selectedProjectId,
    openProject,
    clients,
    gates,
    tasks,
    activity,
    settings,
    generationBlocks,
    updateGate,
    updateProject,
    deleteProject,
    updateTask,
    initGenerationBlocks,
    addGenerationBlock,
    updateGenerationBlock,
    getProjectForecast,
    setQuickAddOpen,
    pushToast,
    isOwner,
    supabaseSyncStatus,
    viewer,
    setRoute,
    projectFocus,
  } = useStudioOS();
  const feedback = useClientFeedback();
  const [assignOpen, setAssignOpen] = useState(false);
  const [projectTeamIds, setProjectTeamIds] = useState<string[]>([]);
  useEffect(() => {
    if (!selectedProjectId || supabaseSyncStatus !== "synced" || !supabase) return;
    supabase
      .from("studio_project_members")
      .select("member_id")
      .eq("project_id", selectedProjectId)
      .then(({ data }) => setProjectTeamIds((data || []).map((r: any) => r.member_id)));
  }, [selectedProjectId, supabaseSyncStatus, assignOpen]);

  const [tab, setTab] = useState<"approvals" | "changes" | "overview" | "generation" | "list" | "board" | "emails" | "deliverables" | "money" | "production" | "assets" | "feedback">("approvals");
  // Deep links (Today feed, bell, notification URLs) land on the exact tab + item.
  useEffect(() => {
    if (!projectFocus?.tab && !projectFocus?.focus) return;
    const map: Record<string, typeof tab> = { feedback: "feedback", files: "deliverables", deliverables: "deliverables", changes: "changes", tasks: "list", emails: "emails", messages: "emails", production: "production", assets: "assets", overview: "overview", milestones: "approvals", approvals: "approvals", money: "money" };
    const t = projectFocus.tab ? map[projectFocus.tab] : projectFocus.focus?.startsWith("gate:") ? "approvals" : undefined;
    if (t) setTab(t);
    if (projectFocus.focus?.startsWith("gate:")) {
      const g = gates.find((x) => `gate:${x.id}` === projectFocus.focus);
      if (g?.episode) setEpSel(g.episode);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectFocus?.n]);
  const focusKey = projectFocus?.focus;
  useFocusFlash(tab === "approvals" && focusKey?.startsWith("gate:") ? focusKey : undefined, true);
  const [sendGateId, setSendGateId] = useState<string | null>(null);
  const project = selectedProjectId ? projects.find((p) => p.id === selectedProjectId) : projects[0];
  const client = clients.find((c) => c.id === project?.client_id);
  const projectFeed = useProjectFeedback(project, tab === "feedback" || tab === "deliverables");
  const feedbackHere = project ? feedback.unreadByProject[project.id] : undefined;
  const feedbackFor = (id: string) => (feedbackHere?.tabs[id] || 0) + (id === "emails" ? feedbackHere?.tabs.messages || 0 : id === "approvals" ? feedbackHere?.tabs.milestones || 0 : id === "deliverables" ? feedbackHere?.tabs.files || 0 : 0);
  const projectGates = useMemo(
    () =>
      gates
        // "Invoice" is no longer a stage (it lives in Invoices); old projects keep it as skipped.
        .filter((g) => g.project_id === project?.id && !(g.code === "G9" && g.status === "skipped"))
        .sort((a, b) => a.order_index - b.order_index),
    [gates, project?.id]
  );
  const projectTasks = useMemo(() => tasks.filter((t) => t.project_id === project?.id), [tasks, project?.id]);
  const projectBlocks = useMemo(
    () =>
      generationBlocks
        .filter((b) => b.project_id === project?.id)
        .sort((a, b) => a.block_number - b.block_number),
    [generationBlocks, project?.id]
  );
  const genEstimate = useMemo(
    () => computeGenerationEstimate(projectBlocks, settings),
    [projectBlocks, settings]
  );
  const forecast = project ? getProjectForecast(project.id) : null;
  const hasEpisodes = projectGates.some((g) => g.episode);
  const [epSel, setEpSel] = useState<number>(() => currentEpisode(projectGates));
  const [multiEps, setMultiEps] = useState<number[]>([]);
  const [drawerGateId, setDrawerGateId] = useState<string | null>(null);
  /** Same stage, several episodes at once (e.g. "Generation" for Ep 3–5 → In work). */
  const bulkEpisodeStatus = async (eps: number[], stageSuffix: string, status: GateStatus) => {
    const targets = projectGates.filter((g) => g.episode && eps.includes(g.episode) && g.name.replace(/^Ep \d+ · /, "") === stageSuffix && g.status !== status);
    if (!targets.length) return pushToast("Nothing to change", "info");
    if (!await askConfirm(`Set "${stageSuffix}" to ${GATE_LABEL[status]} for episodes ${eps.join(", ")}?\n\nThe client portal shows the change.`)) return;
    for (const g of targets) updateGate(g.id, { status });
    pushToast(`${stageSuffix} → ${GATE_LABEL[status]} for ${targets.length} episode${targets.length > 1 ? "s" : ""}`, "success");
  };
  useEffect(() => {
    setEpSel(currentEpisode(projectGates));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id]);
  const presence = usePortalPresence();

  if (!project) return null;

  const approvedCount = projectGates.filter((g) => g.status === "approved").length;
  const progressPct = projectGates.length ? Math.round((approvedCount / projectGates.length) * 100) : 0;
  const nextGate = projectGates.find((g) => g.status !== "approved" && g.status !== "skipped");

  const feeDisplay = project.fee_amount
    ? project.currency === "USD"
      ? `$${project.fee_amount.toLocaleString()}`
      : project.currency === "EUR"
      ? `€${project.fee_amount.toLocaleString()}`
      : `₹${project.fee_amount.toLocaleString("en-IN")}`
    : "—";

  /** Every milestone status change is visible in the client portal, so completing / un-completing asks first. */
  const handleGateStatusChange = async (gateId: string, status: GateStatus) => {
    const g = projectGates.find((x) => x.id === gateId);
    if (!g || g.status === status) return;
    if (status === "waiting_on_client") {
      setSendGateId(gateId); // goes through "Send for approval" so the client gets the file + note
      return;
    }
    const shown = project?.portal_visible && g.portal_visible;
    if (status === "approved" && !await askConfirm(`Mark "${g.name}" as completed?${shown ? "\n\nThis shows as completed in the client portal." : ""}`)) return;
    if (g.status === "approved" && !await askConfirm(`Remove the completion from "${g.name}" and set it to ${GATE_LABEL[status]}?${shown ? "\n\nThe client portal will show it as not completed again." : ""}`)) return;
    updateGate(gateId, { status });
    pushToast(`${g.name} → ${GATE_LABEL[status]}${shown ? " · client portal updated" : ""}`, "success");
  };

  const sendGate = projectGates.find((g) => g.id === sendGateId);
  const isClosed = Boolean(project.closed_at);
  const openTaskList = tasks.filter((t) => t.project_id === project.id && t.status !== "done");
  const openGateList = projectGates.filter((g) => g.status !== "approved" && g.status !== "skipped");

  const closeProject = async () => {
    const lines = [
      `Complete and close ${project.code} — ${project.title}?`,
      "",
      "• The client portal will show it as Completed & closed",
      openGateList.length ? `• ${openGateList.length} remaining stage${openGateList.length > 1 ? "s" : ""} will be marked approved` : null,
      openTaskList.length ? `• ${openTaskList.length} open task${openTaskList.length > 1 ? "s" : ""} will be marked done` : null,
      "• Needs at least one final file shared in Deliverables, so the client has something to download",
    ].filter(Boolean);
    if (!await askConfirm(lines.join("\n"))) return;
    const now = new Date().toISOString();
    // Checked first: nothing is approved or completed if the final files aren't there yet.
    if (!(await updateProject(project.id, { status: project.status === "paid" ? "paid" : "delivered", closed_at: now, health: "on_track" }))) {
      setTab("deliverables");
      return;
    }
    for (const g of openGateList) updateGate(g.id, { status: "approved", approved_at: g.approved_at || now });
    for (const t of openTaskList) updateTask(t.id, { status: "done", is_in_now: false });
    pushToast(`${project.code} completed & closed`, "success");
    setTab("deliverables");
  };
  const removeProject = async () => {
    if (!isOwner || !await confirmStudioDestruction("Delete " + project.code + " — " + project.title + "?", PROJECT_DELETE_EFFECTS, project.code)) return;
    const err = await deleteProject(project.id);
    if (err) return pushToast("Couldn't delete: " + err, "warn");
    pushToast(project.code + " deleted", "success");
    if (supabaseSyncStatus === "synced" && !(await logStudioDestruction(viewer.name, "project", project.id, "Deleted project " + project.code))) {
      pushToast("Deletion succeeded, but the activity log entry could not be saved.", "warn");
    }
    setRoute("projects");
  };
  const reopenProject = async () => {
    if (!await askConfirm(`Reopen ${project.code}? It will show as active again in the client portal.`)) return;
    updateProject(project.id, { status: "active", closed_at: undefined });
    pushToast(`${project.code} reopened`, "info");
  };

  return (
    <div className="space-y-6">
      {sendGate && project && <SendForApprovalModal project={project} gate={sendGate} onClose={() => setSendGateId(null)} />}
      <AnimatePresence>
        {drawerGateId && project && projectGates.find((g) => g.id === drawerGateId) && (
          <MilestoneDrawer
            project={project}
            gate={projectGates.find((g) => g.id === drawerGateId)!}
            revisions={tasks.filter((t) => t.gate_id === drawerGateId && t.source === "portal" && !t.archived_at)}
            onStatus={(st) => handleGateStatusChange(drawerGateId, st)}
            onTask={(id, st) => updateTask(id, { status: st, ...(st === "done" ? { completed_at: new Date().toISOString(), is_in_now: false } : { completed_at: undefined }) })}
            onSend={() => setSendGateId(drawerGateId)}
            onClose={() => setDrawerGateId(null)}
          />
        )}
      </AnimatePresence>
      {assignOpen && project && <AssignMembersModal project={project} onClose={() => setAssignOpen(false)} />}
      <button
        type="button"
        onClick={() => {
          if (allowPrism && visualTheme === "signal") {
            // Use Studio OS navigation immediately instead of waiting for a history traversal.
            setRoute("projects");
          } else if (window.history.state?.sosRoute && window.history.length > 1) window.history.back();
          else setRoute("projects");
        }}
        className="group inline-flex items-center gap-1.5 h-9 pl-2.5 pr-3.5 -mb-2 rounded-full text-[13px] font-semibold transition-colors hover:bg-black/[0.04]"
        style={{ color: "var(--sos-text-2)" }}
      >
        <ArrowLeft className="w-4 h-4 transition-transform group-hover:-translate-x-0.5" /> Back
      </button>
      {/* Project Header */}
      <div className="sos-card sos-hero p-5 md:p-7">
        <span className="sos-orb" style={{ width: 260, height: 260, top: -140, right: -60, background: "radial-gradient(circle, color-mix(in srgb, var(--sos-primary-fill) 22%, transparent), transparent 70%)" }} />
        <div className="relative z-[1] flex flex-col xl:flex-row xl:items-end justify-between gap-5">
          <div className="min-w-0 space-y-3">
            {/* Eyebrow: code · client · type */}
            <div className="flex flex-wrap items-center gap-2 text-[12px] font-semibold" style={{ color: "var(--sos-text-3)" }}>
              <span className="px-2 py-0.5 rounded-md sos-tabular" style={{ background: "var(--sos-violet-soft)", color: "var(--sos-primary)" }}>{project.code}</span>
              <FeedbackBadge count={feedbackHere?.total} />
              {client && (
                <button type="button" onClick={() => setRoute("clients")} className="hover:underline" style={{ color: "var(--sos-text-2)" }}>
                  {client.name}
                </button>
              )}
              <span aria-hidden>·</span>
              <span className="capitalize">{project.type.replace(/_/g, " ")}</span>
              {project.is_confidential && (
                <span className="inline-flex items-center gap-1" style={{ color: "var(--sos-primary)" }}>
                  <Lock className="w-3 h-3" /> Confidential
                </span>
              )}
            </div>

            {/* Title with a quiet project switcher */}
            <div className="relative inline-flex items-center gap-2 max-w-full group">
              <h1 className="sos-display text-[28px] md:text-[36px] font-semibold tracking-[-0.025em] leading-[1.1] min-w-0" style={{ color: "var(--sos-text-1)" }}>
                <span className="mr-2">{project.emoji}</span>
                {project.title}
              </h1>
              <span className="shrink-0 w-8 h-8 rounded-full flex items-center justify-center transition-colors group-hover:bg-black/[0.05]" style={{ color: "var(--sos-text-3)" }} aria-hidden>
                <ChevronDown className="w-4 h-4" />
              </span>
              <ThemedSelect
                value={project.id}
                onChange={(e) => openProject(e.target.value)}
                className="absolute inset-0 opacity-0 cursor-pointer"
                aria-label="Switch project"
                title="Switch project"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.emoji} {p.code} — {p.title}
                  </option>
                ))}
              </ThemedSelect>
            </div>

            {/* Status chips */}
            <div className="flex flex-wrap items-center gap-2">
              {isClosed ? (
                <span className="inline-flex items-center gap-1 h-7 px-3 rounded-full text-[12px] font-semibold" style={{ background: "#E7F7EE", color: "#17663F" }}>
                  <CheckCircle2 className="w-3.5 h-3.5" /> Completed & closed · {format(parseISO(project.closed_at!), "d MMM yyyy")}
                </span>
              ) : (
                <HealthPill health={project.health} />
              )}
              {isOwner && (
                <button
                  type="button"
                  onClick={() => {
                    updateProject(project.id, { portal_visible: !project.portal_visible });
                    pushToast(project.portal_visible ? "Hidden from the client portal" : "Now visible in the client portal", "success");
                  }}
                  className="inline-flex items-center gap-1.5 h-7 px-3 rounded-full text-[12px] font-semibold transition-colors"
                  style={project.portal_visible ? { background: "#E7F7EE", color: "#17663F" } : { background: "var(--sos-surface-2)", color: "var(--sos-text-3)" }}
                  title="Whether the client can see this project in their portal"
                >
                  <span className={project.portal_visible ? "sos-live-dot" : "w-1.5 h-1.5 rounded-full"} style={{ width: 6, height: 6, background: project.portal_visible ? undefined : "var(--sos-text-3)", color: "#1F7A52" }} />
                  {project.portal_visible ? "Live in client portal" : "Hidden from portal"}
                </button>
              )}
              {(presence[project.id] || []).map((v, i) => (
                <span key={i} className="inline-flex items-center gap-1.5 h-7 px-3 rounded-full text-[12px] font-semibold" style={{ background: "#E7F7EE", color: "#17663F" }} title={`Since ${new Date(v.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`}>
                  <span className="sos-live-dot" style={{ width: 6, height: 6 }} /> {v.name.split(" ")[0]} · {v.activity.toLowerCase()} now
                </span>
              ))}
              {isOwner && project.portal_visible && project.status !== "lost" && client && !client.contacts.some((ct) => ct.is_portal_user) && (
                <button type="button" onClick={() => setRoute("clients")} className="inline-flex items-center gap-1 h-7 px-3 rounded-full text-[12px] font-semibold" style={{ background: "#FFF3E0", color: "#9A4A00" }} title="Create a portal login for this client in Clients">
                  No portal login yet →
                </button>
              )}
            </div>

            {/* Key facts */}
            <dl className="flex flex-wrap gap-x-6 gap-y-2 pt-1">
              {[
                ["Planned delivery", project.promised_date ? format(parseISO(project.promised_date), "d MMM yyyy") : "Not set"],
                ["Hard deadline", project.hard_deadline ? format(parseISO(project.hard_deadline), "d MMM yyyy") : "—"],
                ...(isOwner ? [["Fee", feeDisplay]] : []),
                ["Updated", format(parseISO(project.updated_at), "d MMM")],
              ].map(([k, v]) => (
                <div key={k} className="min-w-0">
                  <dt className="text-[10.5px] font-bold uppercase tracking-wider" style={{ color: "var(--sos-text-3)" }}>{k}</dt>
                  <dd className="text-[14px] font-semibold sos-tabular" style={{ color: "var(--sos-text-1)" }}>{v}</dd>
                </div>
              ))}
            </dl>
          </div>

          {/* Team + actions */}
          <div className="flex flex-wrap items-center gap-3 xl:justify-end shrink-0">
            <div className="flex items-center gap-2 pr-1">
              <MemberStack memberIds={[project.owner_member_id, ...projectTeamIds, ...tasks.filter((t) => t.project_id === project.id && t.status !== "done").map((t) => t.assignee_member_id)]} size={32} />
            </div>
            <button
              type="button"
              onClick={() => (isOwner ? setAssignOpen(true) : pushToast("Only the studio owner can change the project team", "info"))}
              className="sos-jelly sos-jelly-ghost inline-flex items-center gap-2 h-11 px-5 text-[13px]"
            >
              <UserPlus className="w-4 h-4" /> Team
            </button>
            {isOwner && <ProjectBillingButton project={project} />}
            {isOwner &&
              (isClosed ? (
                <button type="button" onClick={reopenProject} className="sos-jelly sos-jelly-ink inline-flex items-center gap-2 h-11 px-5 text-[13px]">
                  <RotateCcw className="w-4 h-4" /> Reopen
                </button>
              ) : (
                <button type="button" onClick={closeProject} className="sos-jelly sos-jelly-green inline-flex items-center gap-2 h-11 px-5 text-[13px]">
                  <CheckCircle2 className="w-4 h-4" /> Complete & close
                </button>
              ))}
            {isOwner && <StudioActionOverflow label={"More actions for " + project.code} actions={[
              { label: "Delete project", tone: "danger", hint: "Permanent; requires typing the project code", run: removeProject },
            ]} />}
          </div>
        </div>

        {isOwner && feedbackHere?.total ? (
          <div className="relative z-[1] mt-4 inline-flex flex-wrap items-center gap-2 text-[12px]" style={{ color: "var(--sos-text-2)" }}>
            <button type="button" className="sos-jelly sos-jelly-ghost px-3 h-8 text-[12px] font-semibold" onClick={() => {
              setTab("feedback");
            }}>Open this project’s feedback</button>
            <span>{feedbackHere.total} new</span>
          </div>
        ) : null}

        {allowPrism && visualTheme === "signal" && <div className="relative z-[1] mt-5"><PrismProjectProgress gates={projectGates} onOpen={() => setTab("approvals")} /></div>}
        {/* Project Tabs */}
        <div className="relative z-[1] mt-6">
          <div className="sos-tabbar" role="tablist">
            {(
              [
                { id: "approvals", label: "Milestones" },
                ...(isOwner ? ([{ id: "feedback", label: "Client feedback" }] as const) : []),
                { id: "changes", label: "Client changes", badge: tasks.filter((t) => t.project_id === project.id && t.source === "portal" && t.status !== "done" && !t.archived_at).length },
                { id: "overview", label: "Overview" },
                { id: "production", label: "Production" },
                { id: "assets", label: "Creative & Bible" },
                { id: "list", label: `Tasks (${projectTasks.filter((t) => t.status !== "done").length})` },
                { id: "board", label: "Board" },
                { id: "deliverables", label: "Files & versions" },
                { id: "emails", label: "Messages & emails" },
                ...(isOwner ? ([{ id: "money", label: "Money" }] as const) : []),
              ] as Array<{ id: typeof tab; label: string; badge?: number }>
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className="relative shrink-0 px-4 h-10 rounded-full text-[13px] font-semibold transition-colors duration-200 inline-flex items-center gap-1.5"
                style={{ color: tab === t.id ? "var(--sos-ink-text)" : "var(--sos-text-2)" }}
              >
                {tab === t.id && <ActivePill layoutId="sos-project-tab" style={{ background: "var(--sos-ink)", boxShadow: "0 6px 18px -8px rgba(15,17,21,0.6)" }} />}
                <span className="relative z-[1]">{t.label}</span>
                {feedbackFor(t.id) > 0 && <span className="relative z-[1]"><FeedbackBadge compact count={feedbackFor(t.id)} label={`new updates in ${t.label}`} /></span>}
                {t.badge ? (
                  <span className="relative z-[1] min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold flex items-center justify-center " title="Open portal tasks" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }}>{t.badge}</span>
                ) : null}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Main Content + Right Rail */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className={tab==="deliverables" || tab==="feedback" ? "lg:col-span-12 min-w-0 space-y-5" : "lg:col-span-8 min-w-0 space-y-5"}>
          {tab === "approvals" && (
            <div className="sos-card p-5 md:p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="sos-display text-[22px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
                    Production Gate Rail (G0 → G10)
                  </h2>
                  <p className="text-[13px]" style={{ color: "var(--sos-text-2)" }}>
                    ◆ marks client approval gates. Set each stage&apos;s due date — the timeline shifts automatically when the client takes longer to approve.
                  </p>
                </div>
                <span className="sos-num text-[14px] font-semibold px-3 py-1 rounded-full bg-[#E7F7EE] text-[#17663F]">
                  {progressPct}% complete
                </span>
              </div>

              {/* Progress bar */}
              <div className="h-3 w-full rounded-full overflow-hidden" style={{ background: "var(--sos-surface-2)" }}>
                <div className="h-full rounded-full sos-stripe-green transition-all duration-300" style={{ width: `${progressPct}%` }} />
              </div>

              {/* Gate Rows */}
              <div className="space-y-2.5">
                {hasEpisodes && (
                  <EpisodePanel gates={projectGates} selected={epSel} onSelect={setEpSel} multi={multiEps} setMulti={setMultiEps} onBulk={bulkEpisodeStatus} />
                )}
                {(hasEpisodes ? projectGates.filter((g) => !g.episode || (multiEps.length ? multiEps.includes(g.episode) : g.episode === epSel)) : projectGates).map((g) => (
                  <MilestoneRow
                    key={g.id}
                    gate={g}
                    revisions={tasks.filter((t) => t.gate_id === g.id && t.source === "portal" && !t.archived_at)}
                    onToggle={() => handleGateStatusChange(g.id, g.status === "approved" ? "in_work" : "approved")}
                    onStatus={(st) => handleGateStatusChange(g.id, st)}
                    onOpen={() => setDrawerGateId(g.id)}
                    onSend={() => setSendGateId(g.id)}
                  />
                ))}
              </div>
            </div>
          )}

          {tab === "overview" && (
            <div className="sos-card p-5 md:p-6 space-y-4">
              <h2 className="sos-display text-[22px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
                Project Brief &amp; Specs
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="sos-tile p-4">
                  <p className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>Runtime</p>
                  <p className="sos-num text-[22px] font-semibold mt-1" style={{ color: "var(--sos-text-1)" }}>
                    {project.runtime_seconds ? `${Math.floor(project.runtime_seconds / 60)}:${String(project.runtime_seconds % 60).padStart(2, "0")}` : "TBD"}
                  </p>
                </div>
                <div className="sos-tile p-4">
                  <p className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>Versions</p>
                  <p className="sos-num text-[22px] font-semibold mt-1" style={{ color: "var(--sos-text-1)" }}>
                    {project.versions}
                  </p>
                </div>
                <div className="sos-tile p-4">
                  <p className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>Hard Deadline</p>
                  <p className="sos-num text-[18px] font-semibold mt-1" style={{ color: "var(--sos-text-1)" }}>
                    {project.hard_deadline ? format(parseISO(project.hard_deadline), "d MMM yyyy") : "Open"}
                  </p>
                </div>
                <div className="sos-tile p-4">
                  <p className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>Open Tasks</p>
                  <p className="sos-num text-[22px] font-semibold mt-1" style={{ color: "var(--sos-text-1)" }}>
                    {projectTasks.filter((t) => t.status !== "done").length}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setQuickAddOpen(true)}
                className="sos-pill-btn inline-flex items-center gap-1.5 px-4 h-10 text-[13px] font-semibold text-white"
                style={{ background: "var(--sos-green)" }}
              >
                <Plus className="w-4 h-4" /> Add Task to {project.code}
              </button>
            </div>
          )}

          {tab === "generation" && (
            <div className="sos-card p-5 md:p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="sos-display text-[22px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
                    AI Generation Blocks ({settings.block_seconds}s units)
                  </h2>
                  <p className="text-[13px]" style={{ color: "var(--sos-text-2)" }}>
                    {genEstimate.keepers} / {genEstimate.total} keepers · {genEstimate.totalTakes} total takes · Est{" "}
                    <strong className="sos-tabular" style={{ color: "var(--sos-primary)" }}>
                      {genEstimate.remainingDays}d remaining
                    </strong>{" "}
                    ({settings.takes_per_keeper} takes/keeper · {settings.work_hours_per_day}h/day)
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {projectBlocks.length === 0 ? (
                    <button
                      type="button"
                      onClick={() => initGenerationBlocks(project.id)}
                      className="sos-pill-btn inline-flex items-center gap-1.5 px-4 h-10 text-[13px] font-semibold text-white"
                      style={{ background: "var(--sos-primary-fill)" }}
                    >
                      <Film className="w-4 h-4" />
                      Auto-generate {Math.max(1, Math.ceil((project.runtime_seconds || 60) / (settings.block_seconds || 20)) * (project.versions || 1))} blocks
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => addGenerationBlock(project.id)}
                      className="sos-pill-btn inline-flex items-center gap-1.5 px-4 h-9 text-[13px] font-semibold text-white"
                      style={{ background: "var(--sos-green)" }}
                    >
                      <Plus className="w-4 h-4" /> Add Block
                    </button>
                  )}
                </div>
              </div>

              {projectBlocks.length === 0 ? (
                <div className="sos-tile p-8 text-center space-y-2" style={{ color: "var(--sos-text-2)" }}>
                  <p className="text-[14px] font-medium">
                    No generation blocks initialized for {project.code}.
                  </p>
                  <p className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>
                    Click Auto-generate above to create ceil({project.runtime_seconds || 60}s / {settings.block_seconds}s) × {project.versions || 1} version(s).
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {projectBlocks.map((b) => (
                    <div
                      key={b.id}
                      className="sos-tile p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <span
                          className="w-8 h-8 rounded-full flex items-center justify-center text-[12px] font-bold shrink-0 sos-tabular"
                          style={{ background: "var(--sos-surface)", color: "var(--sos-text-1)" }}
                        >
                          #{b.block_number}
                        </span>
                        <div className="min-w-0 flex-1 grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            value={b.label || ""}
                            onChange={(e) => updateGenerationBlock(b.id, { label: e.target.value })}
                            placeholder="Scene / block description..."
                            className="h-9 px-3 rounded-[10px] border text-[13px] font-medium"
                            style={{
                              background: "var(--sos-surface)",
                              borderColor: "var(--sos-border)",
                              color: "var(--sos-text-1)",
                            }}
                          />
                          <input
                            value={b.prompt_ref || ""}
                            onChange={(e) => updateGenerationBlock(b.id, { prompt_ref: e.target.value })}
                            placeholder="Prompt ref..."
                            className="h-9 px-3 rounded-[10px] border text-[12px] sos-tabular"
                            style={{
                              background: "var(--sos-surface)",
                              borderColor: "var(--sos-border)",
                              color: "var(--sos-text-2)",
                            }}
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {/* Takes Counter */}
                        <div
                          className="inline-flex items-center gap-1 px-2 h-8 rounded-full border text-[12px] sos-tabular"
                          style={{ background: "var(--sos-surface)", borderColor: "var(--sos-border)" }}
                        >
                          <button
                            type="button"
                            onClick={() => updateGenerationBlock(b.id, { takes: Math.max(0, b.takes - 1) })}
                            className="w-5 h-5 rounded-full flex items-center justify-center hover:opacity-70"
                            aria-label="Decrease takes"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="px-1 font-semibold" style={{ color: "var(--sos-text-1)" }}>
                            {b.takes} takes
                          </span>
                          <button
                            type="button"
                            onClick={() => updateGenerationBlock(b.id, { takes: b.takes + 1 })}
                            className="w-5 h-5 rounded-full flex items-center justify-center hover:opacity-70"
                            aria-label="Increase takes"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>

                        {/* Status Pills */}
                        <div className="inline-flex p-0.5 rounded-full" style={{ background: "var(--sos-surface)" }}>
                          {(["planned", "generating", "keeper", "rejected"] as GenerationBlockStatus[]).map((st) => {
                            const active = b.status === st;
                            const activeBg =
                              st === "keeper"
                                ? "#1F7A52"
                                : st === "generating"
                                ? "#1D4FD8"
                                : st === "rejected"
                                ? "#B42318"
                                : "var(--sos-ink)";
                            return (
                              <button
                                key={st}
                                type="button"
                                onClick={() => updateGenerationBlock(b.id, { status: st })}
                                className="px-2.5 py-1 rounded-full text-[11px] font-semibold capitalize transition-colors"
                                style={{
                                  background: active ? activeBg : "transparent",
                                  color: active ? "#FFFFFF" : "var(--sos-text-3)",
                                }}
                              >
                                {st}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === "changes" && (
            <ClientChangesTab
              project={project}
              gates={projectGates}
              tasks={projectTasks}
              onStatus={handleGateStatusChange}
              onTask={(id, st) => updateTask(id, { status: st, ...(st === "done" ? { completed_at: new Date().toISOString(), is_in_now: false } : { completed_at: undefined }) })}
              onSend={(gid) => setSendGateId(gid)}
            />
          )}
          {tab === "changes" && <ChangeRequestsAdmin project={project} focus={focusKey} />}
          {tab === "production" && <ShotsAdmin project={project} gates={projectGates} focus={focusKey} />}
          {tab === "assets" && <AssetsAdmin project={project} focus={focusKey} />}
          {tab === "overview" && <ApprovalHistory projectId={project.id} focus={focusKey} />}
          {tab === "list" && <TableScreen projectFilterId={project.id} />}
          {tab === "board" && <BoardScreen projectFilterId={project.id} />}
          {tab === "emails" && (
            <>
              <ProjectMessagesPanel project={project} focus={focusKey} />
              <ProjectEmailsTab projectId={project.id} />
            </>
          )}
          {tab === "feedback" && isOwner && <ProjectFeedbackPanel project={project} feed={projectFeed} focus={focusKey} />}
          {tab === "deliverables" && (
            <>
              {isOwner && <Handoffs key={project.id} db={supabase} studio projectId={project.id} clientId={project.client_id || ""}/>}
              {!isOwner && <ReviewCommentsAdmin projectId={project.id} focus={focusKey} />}
              <ProjectDeliverablesTab project={project} gates={projectGates} focus={focusKey} feed={projectFeed} />
            </>
          )}
          {tab === "money" && isOwner && <ProjectMoneyTab project={project} />}
        </div>

        {/* Right Rail: Forecast + Next Milestone + Recent Activity */}
        <aside className={tab==="deliverables" || tab==="feedback" ? "hidden" : "lg:col-span-4 space-y-5"}>
          {forecast && <DeliveryTimelineCard project={project} forecast={forecast} />}
          {nextGate && (
            <div className="sos-card px-5 py-3.5 text-[13px]" style={{ color: "var(--sos-text-2)" }}>
              Next milestone: <strong style={{ color: "var(--sos-text-1)" }}>{nextGate.code} {nextGate.name}</strong>
            </div>
          )}

          <div className="sos-card p-5 space-y-3">
            <h3 className="sos-display text-[18px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
              Recent activity
            </h3>
            <div className="space-y-3">
              {activity.slice(0, 6).map((a) => (
                <div key={a.id} className="flex items-start gap-2.5 text-[13px]">
                  <div
                    className="w-7 h-7 rounded-full flex items-center justify-center text-white text-[11px] font-semibold shrink-0"
                    style={{ background: a.actor === "client" ? "#1D4FD8" : "var(--sos-primary-fill)" }}
                  >
                    {a.actor_name.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <p style={{ color: "var(--sos-text-1)" }}>
                      <strong>{a.actor_name}</strong>{" "}
                      <span style={{ color: "var(--sos-text-2)" }}>{a.action}</span>
                    </p>
                    <p className="text-[11px] mt-0.5" style={{ color: "var(--sos-text-3)" }}>
                      {format(parseISO(a.at), "d MMM, HH:mm")}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
};

import React, { useEffect, useMemo, useRef, useState } from "react";
import { SegToggle } from "../../review/SegToggle";
import { AnimatePresence, motion } from "motion/react";
import { SwipeRow } from "../motion";
import { usePortalPresence } from "../components/PortalPresence";

const STATUS_ORDER: StudioProject["status"][] = ["lead", "quoted", "active", "on_hold", "parked", "delivered", "paid", "lost"];
const SOFT_STATUS: Record<string, React.CSSProperties> = {
  lead: { background: "#E8F0FF", color: "#1D4FD8" },
  quoted: { background: "#E8F0FF", color: "#1D4FD8" },
  active: { background: "var(--sos-violet-soft)", color: "var(--sos-primary)" },
  on_hold: { background: "#FFF3E0", color: "#9A4A00" },
  parked: { background: "var(--sos-surface-2)", color: "var(--sos-text-2)" },
  delivered: { background: "#E7F7EE", color: "#17663F" },
  paid: { background: "#E7F7EE", color: "#17663F" },
  lost: { background: "var(--sos-surface-2)", color: "var(--sos-text-3)" },
};
const STATUS_LABEL: Record<string, string> = { lead: "Lead", quoted: "Quoted", active: "Active", on_hold: "On hold", parked: "Parked", delivered: "Done · delivered", paid: "Paid", lost: "Lost / scrapped" };
import { GmailScanButton } from "../components/GmailScanButton";
import { supabase } from "../../lib/supabase";
import { ProjectThumb, thumbCandidates, type DeliverableLike } from "../../review/ProjectThumb";
import { resolveStudioReviewUrl } from "../components/ProjectDeliverables";
import type { StudioGate, StudioProject } from "../types";

/** Status shown on a project thumbnail. */
export function projectStatusBadge(p: StudioProject, pGates: StudioGate[]): { label: string; bg: string; fg: string } {
  if (p.closed_at) return { label: "✓ Completed & closed", bg: "#1F7A52", fg: "#FFFFFF" };
  if (p.status === "paid") return { label: "✓ Delivered · Paid", bg: "#1F7A52", fg: "#FFFFFF" };
  if (p.status === "delivered") return { label: "✓ Delivered", bg: "#1F7A52", fg: "#FFFFFF" };
  if (p.status === "lost") return { label: "Lost", bg: "rgba(15,17,21,0.75)", fg: "#FFFFFF" };
  if (p.status === "parked" || p.status === "on_hold") return { label: p.status === "parked" ? "Parked" : "On hold", bg: "#9A4A00", fg: "#FFFFFF" };
  if (p.status === "lead" || p.status === "quoted") return { label: p.status === "lead" ? "Lead" : "Quoted", bg: "#2563EB", fg: "#FFFFFF" };
  if (pGates.some((g) => g.status === "waiting_on_client")) return { label: "Awaiting client approval", bg: "#B45309", fg: "#FFFFFF" };
  if (pGates.some((g) => g.status === "revising")) return { label: "Revising", bg: "var(--sos-primary-fill)", fg: "var(--sos-on-primary)" };
  return { label: "In production", bg: "rgba(15,17,21,0.75)", fg: "#FFFFFF" };
}
import { PlanningEmpty, PlanningLink, PlanningRowsSkeleton, planningAction, planningLinkStyle } from "../components/PlanningStates";
import { ProjectsDesk } from "../components/ProjectsDesk";
import { ViewSwitcher } from "../components/ViewSwitcher";
import { fmtMoneyRaw as fmtMoney } from "../components/Money";
import { format, parseISO } from "date-fns";
import { ChevronDown, Lock, Plus } from "lucide-react";
import { FeedbackBadge, useClientFeedback } from "../components/ClientFeedbackContext";
import { useStudioOS } from "../StudioOSContext";
import { HealthPill } from "../components/StatusChip";
import { ThemedSelect } from "../../components/ThemedSelect";
import { StudioActionOverflow, confirmStudioDestruction, logStudioDestruction, PROJECT_DELETE_EFFECTS } from "../components/StudioActionOverflow";
import { askConfirm, askPrompt } from "../../components/ConfirmDialog";

const fmtProjectDate = (d?: string | null) => {
  try {
    return d ? format(parseISO(d), "d MMM yyyy") : "—";
  } catch {
    return d || "—";
  }
};

type ProjectsMode = "desk" | "list" | "cards";

export const ProjectsScreen: React.FC = () => {
  const { projects, clients, gates, tasks, openProject, setNewProjectOpen, updateProject, deleteProject, pushToast, viewer, isOwner, supabaseSyncStatus, initialStudioDataPending } = useStudioOS();
  const feedback = useClientFeedback();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const toggleSel = (id: string) =>
    setSelected((prev) => {
      const n = new Set(prev);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  const setStatus = async (ids: string[], status: StudioProject["status"]) => {
    const now = new Date().toISOString();
    let done = 0;
    for (const id of ids) {
      const closing = status === "delivered" || status === "paid";
      if (await updateProject(id, closing ? { status, closed_at: now, health: "on_track" } : status === "active" ? { status, closed_at: undefined } : { status })) done++;
    }
    if (done) pushToast(`${done} project${done > 1 ? "s" : ""} → ${STATUS_LABEL[status]}`, "success");
  };
  const removeProjects = async (ids: string[]) => {
    if (!isOwner) return;
    const targets = projects.filter((p) => ids.includes(p.id));
    if (!targets.length) return;
    const names = targets.map((p) => p.code).join(", ");
    if (!await confirmStudioDestruction("Delete " + names + "?", PROJECT_DELETE_EFFECTS, targets.length === 1 ? targets[0].code : "DELETE " + targets.length)) return;
    let ok = 0;
    const failed: string[] = [];
    let auditMissing = 0;
    const removedIds = new Set<string>();
    for (const p of targets) {
      const error = await deleteProject(p.id);
      if (error) failed.push(error);
      else {
        ok++;
        removedIds.add(p.id);
        if (supabaseSyncStatus === "synced" && !(await logStudioDestruction(viewer.name, "project", p.id, "Deleted project " + p.code))) auditMissing++;
      }
    }
    if (removedIds.size) setSelected((prev) => new Set([...prev].filter((id) => !removedIds.has(id))));
    if (!failed.length) pushToast(ok + " project" + (ok === 1 ? "" : "s") + " deleted", "success");
    else pushToast(targets.length === 1 ? "Couldn't delete: " + failed[0] : "Deleted " + ok + " of " + targets.length + ". " + failed[0], "warn");
    if (auditMissing) pushToast("Deletion succeeded, but " + auditMissing + " activity log " + (auditMissing === 1 ? "entry" : "entries") + " could not be saved.", "warn");
  };
  type PFilter = "active" | "waiting" | "risk" | "pipeline" | "paused" | "delivered" | "lost" | "feedback" | "all";
  const [filter, setFilter] = useState<PFilter>("active");
  const matches = (p: StudioProject, f: PFilter) => {
    const open = !p.closed_at && !["delivered", "paid", "lost"].includes(p.status);
    if (f === "feedback") return Boolean(feedback.unreadByProject[p.id]?.total);
    if (f === "active") return open && p.status === "active";
    if (f === "waiting") return open && gates.some((g) => g.project_id === p.id && g.status === "waiting_on_client");
    if (f === "risk") return open && (p.health === "late" || p.health === "at_risk");
    if (f === "pipeline") return p.status === "lead" || p.status === "quoted";
    if (f === "paused") return p.status === "on_hold" || p.status === "parked";
    if (f === "delivered") return !["lost"].includes(p.status) && (p.status === "delivered" || p.status === "paid" || Boolean(p.closed_at));
    if (f === "lost") return p.status === "lost";
    return true;
  };
  const [mode, setModeState] = useState<ProjectsMode>(() => {
    try {
      const kept = localStorage.getItem("sos-projects-look");
      return kept === "list" || kept === "cards" ? kept : "desk";
    } catch {
      return "desk";
    }
  });
  const setMode = (m: ProjectsMode) => {
    setModeState(m);
    try {
      localStorage.setItem("sos-projects-look", m);
    } catch {
      /* ignore */
    }
  };
  const [projectQuery, setProjectQuery] = useState("");
  const [clientFilter, setClientFilter] = useState<string>("");
  const [focusIdx, setFocusIdx] = useState(-1);
  const shortcutsRef = useRef<HTMLDivElement>(null);
  const [sheetFor, setSheetFor] = useState<string[] | null>(null);
  type SavedView = { id: string; name: string; filter: string; client: string; mode: ProjectsMode };
  const [views, setViews] = useState<SavedView[]>(() => {
    try {
      return JSON.parse(localStorage.getItem("sos-project-views") || "[]");
    } catch {
      return [];
    }
  });
  const persistViews = (v: SavedView[]) => {
    setViews(v);
    try {
      localStorage.setItem("sos-project-views", JSON.stringify(v));
    } catch {
      /* ignore */
    }
  };
  const presence = usePortalPresence();
  const [deliverables, setDeliverables] = useState<Record<string, DeliverableLike[]>>({});
  useEffect(() => {
    if (supabaseSyncStatus !== "synced" || !supabase) return;
    supabase
      .from("studio_deliverables")
      .select("project_id, url, is_final, download_url, created_at")
      .is("archived_at", null)
      .then(({ data }) => {
        const map: Record<string, DeliverableLike[]> = {};
        for (const d of (data || []) as Array<DeliverableLike & { project_id: string }>) (map[d.project_id] ||= []).push(d);
        setDeliverables(map);
      });
  }, [supabaseSyncStatus]);

  const filtered = useMemo(() => {
    return projects.filter((p) => {
      if (clientFilter && p.client_id !== clientFilter) return false;
      if (!matches(p, filter)) return false;
      if (projectQuery.trim() && ![p.title, p.code, clients.find(c => c.id === p.client_id)?.name].join(" ").toLowerCase().includes(projectQuery.trim().toLowerCase())) return false;
      return true;
    });
  }, [projects, filter, clientFilter, gates, projectQuery, clients, feedback.unreadByProject]);

  const changeScope = (nextFilter: PFilter, nextClient = clientFilter) => {
    setFilter(nextFilter);
    setClientFilter(nextClient);
    setSelected(new Set());
    setFocusIdx(-1);
  };
  const resetFilters = (nextFilter: PFilter = "active") => {
    setProjectQuery("");
    changeScope(nextFilter, "");
  };

  // Scope shortcuts to the list, not to page controls or the command palette.
  useEffect(() => {
    if (mode !== "list") return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.defaultPrevented || sheetFor || !shortcutsRef.current?.contains(t) || e.metaKey || e.ctrlKey || e.altKey || t.closest("input,textarea,select,button,a,[contenteditable=true]")) return;
      const k = e.key.toLowerCase();
      const cur = filtered[focusIdx];
      if (k === "j" || e.key === "ArrowDown") {
        e.preventDefault();
        setFocusIdx((i) => Math.min(filtered.length - 1, i + 1));
      } else if (k === "k" || e.key === "ArrowUp") {
        e.preventDefault();
        setFocusIdx((i) => Math.max(0, i - 1));
      } else if (k === "x" && cur) {
        toggleSel(cur.id);
      } else if (k === "d" && (selected.size || cur)) {
        setStatus(selected.size ? [...selected] : [cur!.id], "delivered");
        setSelected(new Set());
      } else if (k === "s" && (selected.size || cur)) {
        setSheetFor(selected.size ? [...selected] : [cur!.id]);
      } else if (e.key === "Enter" && cur) {
        openProject(cur.id);
      } else if (e.key === "Escape") {
        setSelected(new Set());
        setSheetFor(null);
        setFocusIdx(-1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, filtered, focusIdx, selected, sheetFor]);
  useEffect(() => {
    if (focusIdx >= 0) document.getElementById(`sos-prow-${filtered[focusIdx]?.id}`)?.scrollIntoView({ block: "nearest" });
  }, [focusIdx, filtered]);

  const statusPicker = (p: StudioProject) => (
    <ThemedSelect
      value={p.status}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setStatus([p.id], e.target.value as StudioProject["status"])}
      className="inline-flex h-7 pl-2.5 pr-6 rounded-full text-[11px] font-semibold cursor-pointer transition-shadow hover:shadow-[0_0_0_3px_color-mix(in srgb, var(--sos-primary-fill) 15%, transparent)]"
      style={SOFT_STATUS[p.status] || SOFT_STATUS.active}
      aria-label={`Status of ${p.code}`}
      title="Change status"
    >
      {STATUS_ORDER.map((st) => (
        <option key={st} value={st}>{STATUS_LABEL[st]}</option>
      ))}
    </ThemedSelect>
  );
  const rowMenu = (p: StudioProject) => isOwner && <StudioActionOverflow label={"More actions for " + p.code} actions={[
                          { label: "Delete project", tone: "danger", hint: "Permanent; requires typing the project code", run: () => removeProjects([p.id]) },
                        ]} />;

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h1 className="sos-display text-[32px] md:text-[36px] font-semibold tracking-[-0.02em]" style={{ color: "var(--sos-text-1)" }}>
            Projects
          </h1>
          <p className="text-[14px]" style={{ color: "var(--sos-text-2)" }}>
            Track delivery dates, approval stages, and project status.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start">
        <ViewSwitcher area="projects" />
        <GmailScanButton target="projects" />
        <button
          type="button"
          onClick={() => setNewProjectOpen(true)}
          className="sos-pill-btn inline-flex items-center gap-1.5 px-5 h-11 text-[14px] font-semibold text-[var(--sos-on-primary)]"
          style={{ background: "var(--sos-primary-fill)" }}
        >
          <Plus className="w-4 h-4" /> New Project
        </button>
        </div>
      </div>

      {/* Filter Tabs + client filter + view mode */}
      <div data-prism-project-toolbar className="flex flex-wrap items-center gap-2">
      <details className="group w-full order-last">
        <summary className="flex min-h-11 w-fit list-none cursor-pointer items-center gap-2 rounded-lg px-2 text-sm font-semibold" style={{ color: "var(--sos-text-2)" }}>
          Saved views{views.length ? ` (${views.length})` : ""} <ChevronDown aria-hidden="true" size={16} className="group-open:rotate-180" />
        </summary>
        <div className="flex flex-wrap items-center gap-2 px-2 pb-2">
        {views.map((v) => {
          const on = v.filter === filter && v.client === clientFilter && v.mode === mode;
          return (
            <span key={v.id} className="group shrink-0 inline-flex items-center h-11 rounded-full border text-[12px] font-semibold" style={on ? { background: "var(--sos-violet-soft)", color: "var(--sos-primary)", borderColor: "transparent" } : { background: "var(--sos-surface)", color: "var(--sos-text-2)", borderColor: "var(--sos-border)" }}>
              <button type="button" aria-pressed={on} onClick={() => { changeScope(v.filter as PFilter, v.client); setMode(v.mode); }} className="pl-3 pr-2 h-full">
                ★ {v.name}
              </button>
              <button type="button" onClick={() => persistViews(views.filter((x) => x.id !== v.id))} className="min-w-11 h-full rounded-full hover:opacity-80" aria-label={`Delete view ${v.name}`}>×</button>
            </span>
          );
        })}
        <button
          type="button"
          onClick={async () => {
            const cl = clients.find((c) => c.id === clientFilter)?.name;
            const name = await askPrompt("Name this view", [cl, filter !== "all" ? filter.replace("risk", "at risk").replace("waiting", "waiting on client") : ""].filter(Boolean).join(" · ") || "My view");
            if (name?.trim()) persistViews([...views, { id: String(Date.now()), name: name.trim().slice(0, 40), filter, client: clientFilter, mode }]);
          }}
          className="shrink-0 h-11 px-3 rounded-full border border-dashed text-[12px] font-semibold"
          style={{ borderColor: "var(--sos-border)", color: "var(--sos-text-2)" }}
        >
          + Save current view
        </button>
        </div>
      </details>
      <div role="group" aria-label="Filter projects by status" className="w-full flex gap-1.5 overflow-x-auto -mx-1 p-1">
        {(
          [
            { id: "active", label: "Active", tone: "var(--sos-primary)" },
            { id: "waiting", label: "Waiting on client", tone: "#D97706" },
            { id: "risk", label: "At risk", tone: "#DC2626" },
            { id: "pipeline", label: "Leads & quotes", tone: "#2563EB" },
            { id: "paused", label: "Paused", tone: "#64748B" },
            { id: "delivered", label: "Delivered", tone: "#16A34A" },
            { id: "lost", label: "Lost", tone: "#94A3B8" },
            { id: "feedback", label: "New feedback", tone: "#B42318" },
            { id: "all", label: "All", tone: "var(--sos-text-2)" },
          ] as const
        ).map((t) => {
          const count = projects.filter((p) => (!clientFilter || p.client_id === clientFilter) && matches(p, t.id)).length;
          if (!count && t.id !== "all" && t.id !== "active" && filter !== t.id) return null;
          const on = filter === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => changeScope(t.id)}
              aria-pressed={on}
              className="relative shrink-0 h-11 pl-3 pr-2 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5 border transition-colors"
              style={on ? { background: "var(--sos-ink)", color: "var(--sos-ink-text)", borderColor: "var(--sos-ink)" } : { background: "var(--sos-surface)", color: "var(--sos-text-2)", borderColor: "var(--sos-border)" }}
            >
              <span className="w-1.5 h-1.5 rounded-full" style={{ background: t.tone }} />
              {t.label}
              <span className="min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold flex items-center justify-center sos-tabular" style={{ background: on ? "rgba(255,255,255,0.18)" : "var(--sos-surface-2)" }}>{initialStudioDataPending ? "–" : count}</span>
            </button>
          );
        })}
      </div>
        <div className="workspace-filter flex-[1_1_22rem] min-w-0">
          <input className="max-w-full" aria-label="Search projects by title, code or client" placeholder="Title, code, or client" value={projectQuery} onChange={e=>{setProjectQuery(e.target.value);setSelected(new Set());setFocusIdx(-1);}}/>
          <output aria-live="polite">{initialStudioDataPending ? "Loading projects…" : `${filtered.length} ${filtered.length === 1 ? "project" : "projects"}`}</output>
          {(projectQuery || clientFilter || filter !== "active") && <button type="button" onClick={() => resetFilters()}>Reset filters</button>}
        </div>
        <ThemedSelect
          value={clientFilter}
          onChange={(e) => changeScope(filter, e.target.value)}
          className="h-11 pl-3.5 pr-8 rounded-full border text-[13px] font-semibold max-w-[220px]"
          style={{ background: clientFilter ? "var(--sos-violet-soft)" : "var(--sos-surface)", borderColor: "var(--sos-border)", color: clientFilter ? "var(--sos-primary)" : "var(--sos-text-2)" }}
          aria-label="Filter by client"
        >
          <option value="">All clients</option>
          {[...clients]
            .filter((c) => projects.some((p) => p.client_id === c.id))
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({projects.filter((p) => p.client_id === c.id).length})
              </option>
            ))}
        </ThemedSelect>
        <div className="ml-auto">
          <SegToggle id="sos-projects-mode" size="sm" value={mode} onChange={setMode} options={[{ id: "desk", label: "Overview" }, { id: "list", label: "List" }, { id: "cards", label: "Cards" }]} />
        </div>
      </div>

      {initialStudioDataPending ? <PlanningRowsSkeleton label="projects" cards={mode !== "list"} /> : filtered.length === 0 && (
        <PlanningEmpty
          title={projects.length === 0 ? "No projects yet" : "No projects in this view"}
          hint={projects.length === 0 ? "Create a project to start tracking production, tasks, and approvals." : "Try all projects, or change the search and filters."}
          action={projects.length === 0
            ? <button type="button" className={planningAction} style={planningLinkStyle} onClick={() => setNewProjectOpen(true)}><Plus size={16} /> Create a project</button>
            : <button type="button" className={planningAction} style={planningLinkStyle} onClick={() => resetFilters("all")}>Show all projects</button>}
        />
      )}

      {!initialStudioDataPending && mode === "desk" && filtered.length > 0 && (
        <ProjectsDesk projects={filtered} gates={gates} tasks={tasks} deliverables={deliverables} unread={feedback.unreadByProject} tools={(p) => <>{statusPicker(p)}{rowMenu(p)}</>} />
      )}

      {!initialStudioDataPending && mode === "list" && filtered.length > 0 && (
        <div key={`${filter}-${clientFilter}`} className="sos-card overflow-hidden">
            <div ref={shortcutsRef} tabIndex={0} role="region" aria-label="Project list" aria-describedby="project-shortcut-help" className="divide-y sos-rows focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--sos-primary)]" style={{ borderColor: "var(--sos-border)" }}>
              {filtered.map((p, idx) => {
                const client = clients.find((c) => c.id === p.client_id);
                const pGates = gates.filter((g) => g.project_id === p.id);
                const approved = pGates.filter((g) => g.status === "approved" || g.status === "skipped").length;
                const current = pGates.slice().sort((a, b) => a.order_index - b.order_index).find((g) => g.status !== "approved" && g.status !== "skipped");
                const due = p.hard_deadline || p.promised_date || p.forecast_date;
                return (
                  <SwipeRow
                    key={p.id}
                    radius={0}
                    onDone={() => setStatus([p.id], "delivered")}
                    onSnooze={() => setSheetFor([p.id])}
                    doneLabel={<>✓ Mark done</>}
                    snoozeLabel={<>Status ⋯</>}
                    snoozeBg="var(--sos-primary-fill)"
                  >
                    <div
                      id={`sos-prow-${p.id}`}
                      onClick={(e) => {
                        if (!(e.target as HTMLElement).closest("a,button,input,select,label")) openProject(p.id);
                      }}
                      style={{
                        ["--i" as any]: Math.min(idx, 14),
                        background: selected.has(p.id) ? "var(--sos-violet-soft)" : undefined,
                        boxShadow: focusIdx === idx ? "inset 0 0 0 2px color-mix(in srgb, var(--sos-primary-fill) 45%, transparent)" : undefined,
                      }}
                      className="sos-row group w-full text-left px-5 py-4 flex flex-wrap items-center gap-x-6 gap-y-1 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={selected.has(p.id)}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => toggleSel(p.id)}
                        className="w-4 h-4 shrink-0 accent-[var(--sos-primary)] cursor-pointer"
                        aria-label={`Select ${p.code}`}
                      />
                      <span className="w-[100px] sm:w-[120px] font-semibold sos-tabular text-[14px] inline-flex items-center gap-1.5" style={{ color: "var(--sos-text-1)" }}>
                        {p.code}
                        {p.is_confidential && <Lock className="w-3 h-3 shrink-0" style={{ color: "var(--sos-primary)" }} />}
                      </span>
                      <span className="flex-1 min-w-[180px]">
                        <PlanningLink route="project_detail" projectId={p.id} className="inline-flex max-w-full min-h-11 items-center rounded-sm text-[14px] font-semibold hover:underline focus-visible:outline-2 focus-visible:outline-[var(--sos-primary)]">
                          <span className="truncate">{p.title}</span>
                        </PlanningLink>
                        <span className="block text-[13px] truncate" style={{ color: "var(--sos-text-3)" }}>
                          {client?.name || "—"} · {current ? current.name : `${approved}/${pGates.length} stages`}
                        </span>
                      </span>
                      <span className="text-[13px] w-[110px] sos-tabular" style={{ color: "var(--sos-text-2)" }}>
                        {fmtProjectDate(due)}
                      </span>
                      <span className="text-[14px] font-semibold sos-tabular w-[130px] text-right" style={{ color: "var(--sos-text-1)" }}>
                        {p.fee_amount ? fmtMoney(p.fee_amount, p.currency) : "—"}
                      </span>
                      <span className="w-[140px] text-right">
                        {statusPicker(p)}
                      </span>
                      <span className="w-[150px] flex items-center justify-end gap-1.5 shrink-0">
                        <span className="flex items-center gap-1.5"><FeedbackBadge count={feedback.unreadByProject[p.id]?.total} /><HealthPill health={p.health} /></span>
                        {rowMenu(p)}
                      </span>
                    </div>
                  </SwipeRow>
                );
              })}
            </div>
        </div>
      )}

      {!initialStudioDataPending && mode === "list" && filtered.length > 0 && (
        <p id="project-shortcut-help" className="hidden md:block text-[11px] -mt-2" style={{ color: "var(--sos-text-3)" }}>
          <kbd className="px-1 rounded border" style={{ borderColor: "var(--sos-border)" }}>J</kbd>/<kbd className="px-1 rounded border" style={{ borderColor: "var(--sos-border)" }}>K</kbd> move · <kbd className="px-1 rounded border" style={{ borderColor: "var(--sos-border)" }}>X</kbd> select · <kbd className="px-1 rounded border" style={{ borderColor: "var(--sos-border)" }}>D</kbd> done · <kbd className="px-1 rounded border" style={{ borderColor: "var(--sos-border)" }}>S</kbd> status · <kbd className="px-1 rounded border" style={{ borderColor: "var(--sos-border)" }}>⏎</kbd> open · <kbd className="px-1 rounded border" style={{ borderColor: "var(--sos-border)" }}>Esc</kbd> clear
        </p>
      )}
      {!initialStudioDataPending && mode === "list" && filtered.length > 0 && <p className="md:hidden text-[11px] -mt-2" style={{ color: "var(--sos-text-3)" }}>Swipe a project right to mark it done, left to change its status.</p>}

      <AnimatePresence>
        {sheetFor && (
          <motion.div className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/40" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setSheetFor(null)}>
            <motion.div
              initial={{ y: 40, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 40, opacity: 0 }}
              transition={{ type: "spring", stiffness: 420, damping: 34 }}
              className="w-full md:max-w-sm rounded-t-[26px] md:rounded-[26px] p-4 space-y-1.5 shadow-2xl"
              style={{ background: "var(--sos-surface)", paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mx-auto w-10 h-1 rounded-full mb-2 md:hidden" style={{ background: "var(--sos-border)" }} />
              <p className="text-[13px] font-semibold px-2 pb-1" style={{ color: "var(--sos-text-1)" }}>
                Set status · {sheetFor.length === 1 ? projects.find((x) => x.id === sheetFor[0])?.code : `${sheetFor.length} projects`}
              </p>
              {STATUS_ORDER.map((st) => (
                <button key={st} type="button" onClick={() => { setStatus(sheetFor, st); setSheetFor(null); setSelected(new Set()); }} className="w-full text-left h-11 px-3 rounded-[14px] text-[14px] font-medium hover:bg-black/[0.04]" style={{ color: st === "lost" ? "#B42318" : "var(--sos-text-1)" }}>
                  {STATUS_LABEL[st]}
                </button>
              ))}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {selected.size > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 24, scale: 0.96 }}
            transition={{ type: "spring", stiffness: 380, damping: 30 }}
            className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-40 flex flex-wrap items-center gap-2 pl-4 pr-2 py-2 rounded-full text-[13px] font-medium max-w-[calc(100vw-24px)]"
            style={{ background: "#16181D", color: "#fff", boxShadow: "0 18px 50px -12px color-mix(in srgb, var(--sos-primary-fill) 55%, transparent), 0 0 0 1px rgba(255,255,255,0.06)" }}
          >
            <span className="font-semibold">{selected.size} selected</span>
            <button type="button" onClick={() => setSelected(new Set(filtered.map((p) => p.id)))} className="h-8 px-3 rounded-full text-[12px] hover:bg-white/10">Select all ({filtered.length})</button>
            <ThemedSelect
              value=""
              onChange={(e) => {
                if (!e.target.value) return;
                setStatus([...selected], e.target.value as StudioProject["status"]);
                setSelected(new Set());
              }}
              className="h-8 pl-3 pr-7 rounded-full text-[12px] font-semibold cursor-pointer"
              style={{ background: "rgba(255,255,255,0.12)", color: "#fff" }}
              aria-label="Set status for selected"
            >
              <option value="" style={{ color: "#000" }}>Set status…</option>
              {STATUS_ORDER.map((st) => (
                <option key={st} value={st} style={{ color: "#000" }}>{STATUS_LABEL[st]}</option>
              ))}
            </ThemedSelect>
            <button type="button" onClick={() => { setStatus([...selected], "delivered"); setSelected(new Set()); }} className="h-8 px-3.5 rounded-full text-[12px] font-semibold" style={{ background: "linear-gradient(135deg, #22C55E, #17A34A)" }}>
              ✓ Mark done
            </button>
            <StudioActionOverflow label="More actions for selected projects" actions={[
              { label: "Mark lost / scrapped", tone: "danger", hint: "Updates status; does not delete the projects", run: async () => {
                if (await askConfirm("Mark " + selected.size + " selected project(s) as lost / scrapped?")) { await setStatus([...selected], "lost"); setSelected(new Set()); }
              } },
              ...(isOwner ? [{ label: "Delete selected projects", tone: "danger" as const, hint: "Permanent; requires typing a confirmation", run: () => removeProjects([...selected]) }] : []),
            ]} />
            <button type="button" onClick={() => setSelected(new Set())} className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-white/10" aria-label="Clear selection">✕</button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Poster Cards Grid */}
      {!initialStudioDataPending && mode === "cards" && filtered.length > 0 && <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5 sos-stagger">
        {filtered.map((p) => {
          const client = clients.find((c) => c.id === p.client_id);
          const pGates = gates.filter((g) => g.project_id === p.id);
          const approved = pGates.filter((g) => g.status === "approved").length;
          const pct = pGates.length ? Math.round((approved / pGates.length) * 100) : 0;
          const currentGate = pGates.find((g) => g.status !== "approved" && g.status !== "skipped");
          const openTaskCount = tasks.filter((t) => t.project_id === p.id && t.status !== "done").length;
          const badge = projectStatusBadge(p, pGates);

          return (
            <button
              key={p.id}
              type="button"
              onClick={() => openProject(p.id)}
              className="sos-card p-5 text-left flex flex-col justify-between gap-4 hover:-translate-y-0.5 overflow-hidden"
            >
              <ProjectThumb
                candidates={thumbCandidates(p.cover_image_url, deliverables[p.id] || [])}
                resolveUrl={resolveStudioReviewUrl}
                emoji={p.emoji}
                className="-mx-5 -mt-5 h-36"
                style={{ background: "var(--sos-surface-2)" }}
              >
                <span className="absolute top-3 left-3 px-2.5 py-1 rounded-full text-[11px] font-bold shadow-sm backdrop-blur-sm" style={{ background: badge.bg, color: badge.fg }}>
                  {badge.label}
                </span>
              </ProjectThumb>
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[12px] font-bold"
                    style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }}
                  >
                    {p.emoji} {p.code}
                    {p.is_confidential && <Lock className="w-3 h-3 text-[var(--sos-primary)]" />}
                  </span>
                  <span className="flex items-center gap-1.5"><FeedbackBadge count={feedback.unreadByProject[p.id]?.total} /><HealthPill health={p.health} /></span>
                </div>

                <div>
                  <h3 className="sos-display text-[20px] font-semibold leading-snug" style={{ color: "var(--sos-text-1)" }}>
                    {p.title}
                  </h3>
                  <p className="text-[13px] mt-0.5" style={{ color: "var(--sos-text-2)" }}>
                    {client?.name}
                  </p>
                </div>

                {currentGate && (
                  <p className="text-[12px] font-medium" style={{ color: "var(--sos-text-2)" }}>
                    Stage: <strong style={{ color: "var(--sos-text-1)" }}>{currentGate.code} {currentGate.name}</strong>
                  </p>
                )}
              </div>

              <div className="space-y-2.5 pt-3 border-t" style={{ borderColor: "var(--sos-border)" }}>
                <div className="flex items-center justify-between text-[12px] sos-tabular" style={{ color: "var(--sos-text-2)" }}>
                  <span>
                    Forecast: <strong style={{ color: "var(--sos-text-1)" }}>{p.forecast_date ? format(parseISO(p.forecast_date), "d MMM") : "—"}</strong>
                  </span>
                  <span>
                    Deadline: <strong style={{ color: p.health === "late" ? "var(--sos-red)" : "var(--sos-text-1)" }}>{p.hard_deadline ? format(parseISO(p.hard_deadline), "d MMM") : "Open"}</strong>
                  </span>
                </div>
                <div className="h-2 w-full rounded-full overflow-hidden" style={{ background: "var(--sos-surface-2)" }}>
                  <div className="h-full rounded-full sos-stripe-green" style={{ width: `${pct}%` }} />
                </div>
                <div className="flex items-center justify-between text-[11px] sos-tabular" style={{ color: "var(--sos-text-3)" }}>
                  <span>{approved}/{pGates.length} gates approved</span>
                  <span>{openTaskCount} open tasks</span>
                </div>
              </div>
            </button>
          );
        })}
      </div>}
    </div>
  );
};

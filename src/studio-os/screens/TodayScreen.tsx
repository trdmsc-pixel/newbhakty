import { moneySummary } from "../components/money/data";
/**
 * Today — the studio's call sheet. Everything that happens elsewhere meets here.
 * 1. The day by the hour: meetings from Mail, edits from Edit Suite, the time now
 * 2. The studio in one line: Mail, Edit Suite, Projects, Clients, Money
 * 3. Needs you: one ranked list from every section, urgent first
 * 4. Now (WIP-limited) with a slim focus timer, then Up next — one smart queue:
 *    client changes → overdue → replies owed → promises due → due today → urgent
 * Side: meetings ahead, edits under way, deadlines, waiting on clients, 7-day load.
 */
import { useUnseenInquiries } from "../inquiries";
import React, { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { addDays, differenceInCalendarDays, format, formatDistanceToNowStrict, parseISO } from "date-fns";
import { ArrowRight, Bell, BellOff, Copy, Moon, Pause, Play, Plus, RotateCcw, Search, Square } from "lucide-react";
import { useStudioOS } from "../StudioOSContext";
import { generateBriefSummary } from "../forecastEngine";
import { PlanningEmpty, PlanningLink, PlanningRowsSkeleton, planningAction, planningLinkStyle } from "../components/PlanningStates";
import { TaskStatusSelect } from "../components/TaskStatusSelect";
import { TeamLoadCard } from "../components/Team";
import { AIBriefCard } from "../components/AIBriefCard";
import { TodayActivity } from "../components/TodayActivity";
import { CLIENT_FOCUS_KEY, useClientPulse } from "../components/ClientPulse";
import { useOpenUpdate } from "../components/useOpenUpdate";
import { BreathingRing, CompleteCheck, EASE, SwipeRow, TickDigits } from "../motion";
import type { StudioTask } from "../types";
import { editFace, edits, openEdit, useEdits, useTick } from "../editSuite/watch";
import { clashes, useCalendar, withGoogle } from "../today/calendar";
import { FitDay } from "../today/FitDay";
import { clockOf, calendarUrl, openMail, smartAct, untilText, useAgenda, whenText, type SmartMail } from "../today/agenda";
import { DayLine, meetingItem, type DayItem } from "../today/DayLine";
import { Mark, useLook, type Kind } from "../today/marks";
import "../today/today.css";

type QueueTag = "client" | "overdue" | "reply" | "promise" | "today" | "urgent";
const TAG: Record<QueueTag, { label: string; tone?: "hot" | "warn"; rank: number }> = {
  client: { label: "Client change", tone: "hot", rank: 0 },
  overdue: { label: "Overdue", tone: "hot", rank: 1 },
  reply: { label: "Reply owed", rank: 2 },
  promise: { label: "Promise", tone: "warn", rank: 3 },
  today: { label: "Due today", rank: 4 },
  urgent: { label: "Urgent", tone: "warn", rank: 5 },
};

const Card: React.FC<{ title: string; right?: React.ReactNode; className?: string; children: React.ReactNode }> = ({ title, right, className, children }) => (
  <section className={`sos-card td-card ${className || ""}`}>
    <div className="td-card-head"><h2 className="sos-display">{title}</h2>{right}</div>
    {children}
  </section>
);
const Count: React.FC<{ n: number; hot?: boolean }> = ({ n, hot }) => <span className="td-count" data-hot={(hot && n > 0) || undefined}>{n}</span>;

/** One line of "Needs you", whichever section it comes from. */
interface Ask { id: string; kind: Kind; tone?: "hot" | "ok" | "warn"; rank: number; title: string; sub: string; when?: string; open: () => void; main?: { label: string; run?: () => void; href?: string }; more?: { label: string; run: () => void } }

export const TodayScreen: React.FC = () => {
  const {
    tasks,
    isOwner,
    projects,
    gates,
    clients,
    holidays,
    settings,
    toggleTaskDone,
    toggleTaskInNow,
    moveTaskToNextWeek,
    setQuickAddOpen,
    setEveningShutdownOpen,
    openProject,
    activeTimerTaskId,
    timerRunning,
    timerSeconds,
    startTimerForTask,
    toggleTimer,
    resetTimer,
    stopTimer,
    pushToast,
    updateTask,
    setRoute,
    initialStudioDataPending,
  } = useStudioOS();
  const { updates, unread, markRead, markAllRead, soundOn, setSoundOn } = useClientPulse();
  const openUpdate = useOpenUpdate();
  const [now, setNow] = useState(() => new Date());
  const [showAll, setShowAll] = useState(false), [allAsks, setAllAsks] = useState(false);
  const look = useLook(), agenda = useAgenda(), cal = useCalendar(isOwner), cuts = useEdits(), fresh = useUnseenInquiries();
  useTick(isOwner && cuts.runs.some((r) => !edits.over(r)));

  const [finance, setFinance] = useState<{ overdue: number; toConfirm: number } | null>(null);
  const fy = now.getFullYear() - (now.getMonth() < 3 ? 1 : 0);
  useEffect(() => {
    setFinance(null);
    if (!isOwner) return;
    let active = true;
    // Use the same owner-only aggregate as Money; no invoice documents or client names are loaded here.
    moneySummary(fy).then((summary) => {
      if (active && summary?.outstanding && summary?.recorded_not_matched) {
        setFinance({ overdue: Number(summary.outstanding.overdue_count) || 0, toConfirm: Number(summary.recorded_not_matched.count) || 0 });
      }
    }).catch(() => { /* Leave unavailable counts undisplayed, never show a false zero. */ });
    return () => { active = false; };
  }, [isOwner, fy]);

  // Keep relative times and the closing countdown fresh.
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  const todayIso = format(now, "yyyy-MM-dd");
  const projectOf = (id?: string) => projects.find((p) => p.id === id);

  // ---- Now -----------------------------------------------------------------
  const nowTasks = useMemo(() => tasks.filter((t) => t.is_in_now && t.status !== "done").slice(0, settings.wip_limit), [tasks, settings.wip_limit]);
  const nowFull = nowTasks.length >= settings.wip_limit;

  // ---- Up next: one ranked queue --------------------------------------------
  const queue = useMemo(() => {
    const items: Array<{ task: StudioTask; tag: QueueTag; note: string }> = [];
    for (const t of tasks) {
      if (t.status === "done" || t.is_in_now) continue;
      const due = t.due_date ? t.due_date.slice(0, 10) : null;
      const dueDays = due ? differenceInCalendarDays(parseISO(due), now) : null;
      const age = Math.max(1, differenceInCalendarDays(now, parseISO(t.created_at)));
      let tag: QueueTag | null = null;
      let note = "";
      if (t.source === "portal" && t.status !== "waiting_on_client") {
        tag = "client";
        note = t.promised_to_name ? `from ${t.promised_to_name}` : "from the portal";
      } else if (dueDays !== null && dueDays < 0 && t.status !== "waiting_on_client") {
        tag = "overdue";
        note = `${Math.abs(dueDays)} days late`;
      } else if (t.type === "reply_owed") {
        tag = "reply";
        note = `${t.promised_to_name || "Client"}, ${age} days`;
      } else if (t.type === "promise" && dueDays !== null && dueDays <= 2) {
        tag = "promise";
        note = `to ${t.promised_to_name || "client"}, ${dueDays === 0 ? "today" : dueDays === 1 ? "tomorrow" : format(parseISO(due!), "EEE d MMM")}`;
      } else if (dueDays === 0 || t.do_date === todayIso) {
        tag = "today";
      } else if (t.priority === "urgent" && t.status !== "waiting_on_client") {
        tag = "urgent";
      }
      if (tag) items.push({ task: t, tag, note });
    }
    return items.sort((a, b) => TAG[a.tag].rank - TAG[b.tag].rank || (a.task.due_date || "9999").localeCompare(b.task.due_date || "9999"));
  }, [tasks, now, todayIso]);
  const visibleQueue = showAll ? queue : queue.slice(0, 7);
  const clientChanges = queue.filter((q) => q.tag === "client").length;

  // ---- Side column ------------------------------------------------------------
  const deadlines = useMemo(
    () =>
      projects
        .filter((p) => p.hard_deadline && !["delivered", "paid", "lost", "parked"].includes(p.status))
        .map((p) => ({ project: p, daysLeft: differenceInCalendarDays(parseISO(p.hard_deadline!), now) }))
        .sort((a, b) => a.daysLeft - b.daysLeft)
        .slice(0, 5),
    [projects, now]
  );

  const waiting = useMemo(() => {
    const items: Array<{ id: string; label: string; who: string; days: number; projectId: string }> = [];
    for (const g of gates) {
      if (g.status !== "waiting_on_client") continue;
      const proj = projectOf(g.project_id);
      const client = clients.find((c) => c.id === proj?.client_id);
      items.push({
        id: g.id,
        label: `${proj?.code || ""} ${g.name}`.trim(),
        who: client?.contacts[0]?.name || client?.name || "Client",
        days: g.sent_for_approval_at ? Math.max(0, differenceInCalendarDays(now, parseISO(g.sent_for_approval_at))) : 0,
        projectId: g.project_id,
      });
    }
    for (const t of tasks) {
      if (t.status === "waiting_on_client" && !items.some((i) => i.projectId === t.project_id)) {
        items.push({ id: t.id, label: `${t.key} ${t.title}`, who: t.waiting_on_name || "Client", days: Math.max(0, differenceInCalendarDays(now, parseISO(t.updated_at))), projectId: t.project_id });
      }
    }
    return items.sort((a, b) => b.days - a.days).slice(0, 6);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gates, tasks, projects, clients, now]);

  const load = useMemo(() => {
    const horizon = addDays(now, 7);
    const windowTasks = tasks.filter((t) => {
      if (t.status === "done") return false;
      if (!t.do_date && !t.due_date) return t.is_in_now;
      return parseISO(t.do_date || t.due_date!) <= horizon;
    });
    const planned = Math.round(windowTasks.reduce((acc, t) => acc + (t.estimate_hours || 1), 0) * 10) / 10;
    const available = settings.work_hours_per_day * 7;
    const rank: Record<string, number> = { low: 0, normal: 1, high: 2, urgent: 3 };
    const candidate =
      planned > available
        ? [...windowTasks].filter((t) => !t.is_in_now && t.source !== "portal").sort((a, b) => (rank[a.priority] ?? 1) - (rank[b.priority] ?? 1) || b.estimate_hours - a.estimate_hours)[0] || null
        : null;
    return { planned, available, pct: Math.min(100, Math.round((planned / available) * 100)), overloaded: planned > available, candidate };
  }, [tasks, settings.work_hours_per_day, now]);

  // ---- Header -----------------------------------------------------------------
  const { closesInText, shutdownWindow } = useMemo(() => {
    const [hh, mm] = settings.studio_closes_at.split(":").map(Number);
    const close = new Date(now);
    close.setHours(hh || 21, mm || 30, 0, 0);
    const mins = Math.round((close.getTime() - now.getTime()) / 60000);
    if (mins <= 0) return { closesInText: "Evening shutdown", shutdownWindow: true };
    return { closesInText: `Closes in ${Math.floor(mins / 60)}h ${mins % 60}m`, shutdownWindow: mins <= 60 };
  }, [settings.studio_closes_at, now]);

  useEffect(() => {
    if (!shutdownWindow) return;
    try {
      if (localStorage.getItem("tcs_studio_os_shutdown_prompted") !== todayIso) {
        localStorage.setItem("tcs_studio_os_shutdown_prompted", todayIso);
        setEveningShutdownOpen(true);
      }
    } catch {
      /* ignore */
    }
  }, [shutdownWindow, todayIso, setEveningShutdownOpen]);

  const brief = useMemo(() => generateBriefSummary({ projects, gates, tasks, clients, settings, holidays, today: now }), [projects, gates, tasks, clients, settings, holidays, now]);

  // ---- What comes from the other sections --------------------------------------
  const meetings: (SmartMail & { google?: string })[] = isOwner ? withGoogle(agenda.meetings, cal.events) : [], urgent = isOwner ? agenda.urgent : [], timed = meetings.filter((m) => m.starts_at);
  const runs = isOwner ? cuts.runs.map((run) => ({ run, face: editFace(run, cuts), project: projectOf(run.project_id) })) : [];
  const toMail = (m: SmartMail & { google?: string }) => m.google ? void window.open(m.google, "_blank", "noopener") : openMail({ account: m.account, thread_id: m.thread_id });
  const tell = (p: Promise<unknown>, said: string, back?: () => Promise<unknown>) => void p.then(() => pushToast(said, "info", back ? { label: "Undo", onClick: () => void back().catch(() => pushToast("Could not undo", "warn")) } : undefined), (e: any) => pushToast(e?.message || "That did not work", "warn"));
  const episodeOf = (n: number) => (n ? `episode ${n}` : "whole project");
  const unreadUpdates = updates.filter((u) => !u.read_at);
  const projectFromUpdate = (title: string) => projects.find((p) => title.toUpperCase().startsWith(`${p.code.toUpperCase()} `));
  const ago = (iso: string | null) => (iso ? formatDistanceToNowStrict(parseISO(iso), { addSuffix: true }) : "");

  const asks: Ask[] = [
    ...clashes(meetings, now.getTime()).slice(0, 2).map(([a, b]): Ask => ({ id: `clash-${a.id}-${b.id}`, kind: "meeting", tone: "warn", rank: 1, title: `${a.title} and ${b.title} overlap`, sub: whenText(b), open: () => toMail(b.google ? b : a), main: { label: "Look", run: () => toMail(b.google ? b : a) } })),
    ...meetings.filter((m) => m.state === "booked" && m.starts_at && !m.all_day && Date.parse(m.starts_at) - now.getTime() < 60 * 60_000 && Date.parse(m.ends_at || m.starts_at) > now.getTime()).map((m): Ask => ({ id: m.id, kind: "meeting", tone: "hot", rank: 0, title: m.title || "Meeting", sub: [m.who, m.place].filter(Boolean).join(", "), when: untilText(m, now.getTime()), open: () => toMail(m), main: m.link ? { label: "Join", href: m.link } : { label: "Open", run: () => toMail(m) } })),
    ...urgent.map((m): Ask => ({ id: m.id, kind: "urgent", tone: "hot", rank: 1, title: m.why || m.summary || m.subject || "Urgent email", sub: [m.who, projectOf(m.project_id || undefined)?.code].filter(Boolean).join(", "), when: ago(m.message_at), open: () => toMail(m), main: { label: "Open", run: () => toMail(m) }, more: { label: "Done", run: () => tell(smartAct(m.id, "done"), "Marked as done", () => smartAct(m.id, "undone")) } })),
    ...runs.filter((r) => ["you", "failed", "done"].includes(r.face.state)).map(({ run, face, project }): Ask => ({ id: run.id, kind: "edit", tone: face.state === "failed" ? "hot" : face.state === "done" ? "ok" : "warn", rank: face.state === "done" ? 6 : 2, title: `${project?.code || "Edit"} ${episodeOf(run.episode)}: ${face.line.toLowerCase()}`, sub: face.by, when: ago(run.finished_at), open: () => openEdit(run, () => setRoute("edit_suite")), main: { label: face.state === "done" ? "Watch" : face.state === "you" ? "Read plan" : "Open", run: () => { if (face.state === "done") edits.clear([run.id]); openEdit(run, () => setRoute("edit_suite")); } }, more: edits.over(run) ? { label: "Seen", run: () => edits.clear([run.id]) } : undefined })),
    ...meetings.filter((m) => (!m.starts_at || Date.parse(m.ends_at || m.starts_at) > now.getTime()) && (m.state === "asked" || (m.note && m.state === "booked"))).map((m): Ask => ({ id: `ask-${m.id}`, kind: "meeting", tone: "warn", rank: 3, title: m.note && m.state === "booked" ? m.note : `${m.who || "Someone"} asks to meet`, sub: [m.title, m.starts_at ? whenText(m) : "no time yet"].filter(Boolean).join(", "), open: () => toMail(m), main: m.state === "asked" && m.starts_at ? { label: "Confirm", run: () => tell(smartAct(m.id, "confirm"), "In your day, with reminders. Reply from Mail to tell them") } : { label: "Choose a time", run: () => toMail(m) }, more: { label: "Not a meeting", run: () => tell(smartAct(m.id, "dismiss"), "Removed", () => smartAct(m.id, "restore", m.state || undefined)) } })),
    ...unreadUpdates.map((u): Ask => {
      const proj = projectFromUpdate(u.title), message = u.kind === "portal_message", clientId = u.url?.match(/[?&]client=([0-9a-f-]{36})/)?.[1];
      const reply = message && clientId ? () => { markRead(u.id); try { sessionStorage.setItem(CLIENT_FOCUS_KEY, clientId); } catch { /* ignore */ } setRoute("clients"); } : null;
      return { id: u.id, kind: u.kind === "portal_approval" ? "approved" : "client", tone: u.kind === "portal_approval" ? "ok" : "hot", rank: u.kind === "portal_approval" ? 5 : 4, title: u.title.replace(" — ", ": "), sub: u.body || "Client portal", when: ago(u.created_at), open: () => void openUpdate(u), main: reply ? { label: "Reply", run: reply } : { label: proj ? `Open ${proj.code}` : "Open", run: () => void openUpdate(u) }, more: { label: "Seen", run: () => markRead(u.id) } };
    }),
    ...(isOwner && fresh.length ? [((): Ask => { const f = fresh[0], who = f.contact?.name || f.client?.name || "Someone", org = f.client?.organisation && f.client.organisation !== who ? ` from ${f.client.organisation}` : ""; return { id: "inquiries", kind: "inquiry", tone: "warn", rank: 2, title: fresh.length === 1 ? `New inquiry: ${who}${org}` : `${fresh.length} new inquiries, latest ${who}${org}`, sub: f.brief || "Website inquiry", open: () => setRoute("inquiries"), main: { label: "Review", run: () => setRoute("inquiries") } }; })()] : []),
    ...(isOwner && finance && (finance.overdue > 0 || finance.toConfirm > 0) ? [{ id: "money", kind: "money", tone: finance.overdue ? "warn" : undefined, rank: 5, title: [finance.overdue ? `${finance.overdue} overdue ${finance.overdue === 1 ? "invoice" : "invoices"}` : "", finance.toConfirm ? `${finance.toConfirm} ${finance.toConfirm === 1 ? "payment" : "payments"} to confirm` : ""].filter(Boolean).join(", "), sub: "Billing", open: () => setRoute("invoices"), main: { label: "Review", run: () => setRoute("invoices") } } as Ask] : []),
  ].sort((p, q) => p.rank - q.rank);
  const shownAsks = allAsks ? asks : asks.slice(0, 6);

  const closes = useMemo(() => { const [h, m] = settings.studio_closes_at.split(":").map(Number), d = new Date(now); d.setHours(h || 21, m || 30, 0, 0); return d; }, [settings.studio_closes_at, todayIso]); // eslint-disable-line react-hooks/exhaustive-deps
  const sameDay = (iso: string) => format(parseISO(iso), "yyyy-MM-dd") === todayIso;
  const dayItems: DayItem[] = [
    ...timed.filter((m) => !m.all_day && sameDay(m.starts_at!)).map((m) => meetingItem(m, () => toMail(m))),
    ...cal.slots.filter((s) => sameDay(s.from)).flatMap((s): DayItem[] => { const t = tasks.find((x) => x.id === s.id); return t ? [{ id: `slot-${t.id}`, kind: "task", from: Date.parse(s.from), to: Date.parse(s.to), title: t.title, sub: t.status === "done" ? "done" : clockOf(s.from), past: t.status === "done" || Date.parse(s.to) < now.getTime(), open: () => (t.project_id ? openProject(t.project_id) : setRoute("tasks")) }] : []; }),
    ...runs.filter((r) => r.face.state === "live").map(({ run, face, project }): DayItem => { const began = Math.min(...Object.values((run.steps || {}) as Record<string, { from: string }>).map((s) => Date.parse(s.from)).filter(Number.isFinite), now.getTime()); return { id: run.id, kind: "edit", from: Math.max(began, new Date(todayIso + "T00:00").getTime()), to: now.getTime() + (face.far.left || 0) * 1000, title: `${project?.code || "Edit"} ${episodeOf(run.episode)}`, sub: [`${face.far.pct}%`, face.left].filter(Boolean).join(", "), open: () => openEdit(run, () => setRoute("edit_suite")) }; }),
  ];
  const ahead = timed.filter((m) => !sameDay(m.starts_at!) || m.all_day || Date.parse(m.ends_at || m.starts_at!) > now.getTime()).slice(0, 5), later = timed.find((m) => !sameDay(m.starts_at!)) || null;

  const active = projects.filter((p) => p.status === "active").length, risky = projects.filter((p) => p.status === "active" && (p.health === "late" || p.health === "at_risk")).length;
  const editing = runs.filter((r) => ["live", "wait", "you"].includes(r.face.state)), leading = editing[0];
  const doors: { kind: Kind; name: string; n: string; line: string; hot?: boolean; go: () => void }[] = [
    ...(isOwner ? [
      { kind: "mail" as Kind, name: "Mail", n: String(agenda.ready ? agenda.replies : "–"), line: urgent.length ? `to answer, ${urgent.length} urgent` : "to answer", hot: urgent.length > 0, go: () => setRoute("mail") },
      { kind: "edit" as Kind, name: "Edit Suite", n: String(editing.length), line: leading ? (leading.face.state === "live" ? `running, ${leading.face.far.pct}%` : leading.face.line.toLowerCase()) : "in the edit", hot: leading?.face.state === "you", go: () => setRoute("edit_suite") },
    ] : []),
    { kind: "project", name: "Projects", n: String(active), line: risky ? `active, ${risky} at risk` : "active", hot: risky > 0, go: () => setRoute("projects") },
    { kind: "waiting", name: "Clients", n: String(waiting.length), line: "waiting on them", go: () => setRoute("clients") },
    { kind: "task", name: "Tasks", n: String(queue.length + nowTasks.length), line: "for today", hot: queue.some((q) => q.tag === "overdue"), go: () => setRoute("table") },
  ];
  const headline = initialStudioDataPending ? "Getting the day together" : (() => {
    const bits: string[] = [], n = timed.filter((m) => sameDay(m.starts_at!)).length, late = queue.filter((q) => q.tag === "overdue").length, d = deadlines[0];
    if (n) bits.push(`${n} meeting${n > 1 ? "s" : ""}`);
    if (asks.length) bits.push(`${asks.length} need${asks.length > 1 ? "" : "s"} you`);
    if (late) bits.push(`${late} overdue`);
    if (d && d.daysLeft <= 7) bits.push(`${d.project.code} due ${d.daysLeft < 0 ? `${Math.abs(d.daysLeft)} days ago` : d.daysLeft === 0 ? "today" : `in ${d.daysLeft} day${d.daysLeft > 1 ? "s" : ""}`}`);
    return bits.length ? bits.join(", ") : "Nothing waits for you";
  })();

  // ---- Timer --------------------------------------------------------------------
  const timerTask = tasks.find((t) => t.id === activeTimerTaskId);
  const hh = String(Math.floor(timerSeconds / 3600)).padStart(2, "0");
  const mm = String(Math.floor((timerSeconds % 3600) / 60)).padStart(2, "0");
  const ss = String(timerSeconds % 60).padStart(2, "0");
  const timerVisible = timerRunning || timerSeconds > 0;

  return (
    <div className="td" data-look={look}>
      <header className="td-top">
        <div>
          <h1 className="sos-display">{format(now, "EEEE, d MMMM")}</h1>
          <p role="status">{headline}</p>
        </div>
        <div className="td-tools">
          <button type="button" className="td-btn" onClick={() => window.dispatchEvent(new Event("sos:palette-open"))} aria-label="Open command palette" aria-keyshortcuts="Meta+K Control+K"><Search aria-hidden />Jump to</button>
          <button type="button" className="td-btn" aria-label="Copy morning brief" title="Copy the 07:30 brief (confidential projects masked)" disabled={initialStudioDataPending}
            onClick={async () => {
              try {
                if (!navigator.clipboard) throw new Error("Clipboard unavailable");
                await navigator.clipboard.writeText(brief.briefText);
                pushToast("Morning brief copied", "info");
              } catch { pushToast("Could not copy the morning brief", "warn"); }
            }}><Copy aria-hidden />Brief</button>
          <button type="button" className="td-btn" data-main={shutdownWindow || undefined} onClick={() => setEveningShutdownOpen(true)}><Moon aria-hidden />{closesInText}</button>
        </div>
      </header>

      <DayLine look={look} items={dayItems} now={now} closes={closes} next={later} onNext={toMail} />
      {isOwner && <FitDay cal={cal} pushToast={pushToast} waiting={queue.length + nowTasks.length} />}

      <nav className="sos-card td-doors" aria-label="The studio now">
        {doors.map((d) => <button key={d.name} type="button" data-hot={d.hot || undefined} onClick={d.go}><Mark kind={d.kind} look={look} /><span><small>{d.name}</small><b>{d.n}</b> <em>{d.line}</em></span></button>)}
      </nav>

      {initialStudioDataPending ? (
        <div className="td-cols">
          <div className="td-main"><PlanningRowsSkeleton label="today’s priorities" rows={5} /></div>
          <div className="td-side" aria-hidden="true"><PlanningRowsSkeleton label="deadlines" rows={3} /></div>
        </div>
      ) : <div className="td-cols">
        <div className="td-main">
          {/* 1. Needs you — one list from every section */}
          <Card title="Needs you" right={<span className="td-head-tools"><Count n={asks.length} hot />
            {unreadUpdates.length > 0 && <button type="button" className="td-link" onClick={markAllRead}>Mark updates seen</button>}
            <button type="button" className="td-icon" onClick={() => setSoundOn(!soundOn)} aria-label={soundOn ? "Mute the update chime" : "Turn the update chime on"} title={soundOn ? "Chime on" : "Chime off"}>{soundOn ? <Bell aria-hidden /> : <BellOff aria-hidden />}</button></span>}>
            {asks.length === 0 ? <p className="td-none">Nothing waits for you. Mail, client feedback and edits show here the moment they do</p> : (
              <ul className="td-asks" aria-live="polite">
                <AnimatePresence initial={false}>
                  {shownAsks.map((x) => (
                    <motion.li key={x.id} layout="position" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.14 } }} transition={{ duration: 0.2, ease: EASE }} data-tone={x.tone}>
                      <button type="button" className="td-ask" onClick={x.open}><Mark kind={x.kind} look={look} tone={x.tone} /><span><b>{x.title}</b><small>{[x.when, x.sub].filter(Boolean).join(", ")}</small></span></button>
                      <span className="td-does">
                        {x.more && <button type="button" className="td-btn" data-quiet onClick={x.more.run}>{x.more.label}</button>}
                        {x.main?.href ? <a className="td-btn" data-main={x.tone === "hot" || undefined} href={x.main.href} target="_blank" rel="noopener noreferrer">{x.main.label}</a> : x.main && <button type="button" className="td-btn" onClick={x.main.run}>{x.main.label}</button>}
                      </span>
                    </motion.li>
                  ))}
                </AnimatePresence>
              </ul>
            )}
            {asks.length > 6 && <button type="button" className="td-link td-all" onClick={() => setAllAsks(!allAsks)}>{allAsks ? "Show less" : `Show all ${asks.length}`}</button>}
          </Card>

          {/* 2. Now */}
          <Card
            title="Now"
            right={
              <span className="td-head-tools"><span className="td-count">{nowTasks.length} of {settings.wip_limit}</span>
                <button type="button" onClick={() => setQuickAddOpen(true)} className="td-btn"><Plus aria-hidden />Add task</button></span>
            }
          >
            {/* Slim focus timer — only while timing */}
            <AnimatePresence initial={false}>
              {timerVisible && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.2, ease: EASE }}
                  className="overflow-hidden"
                >
                  <div className="td-timer" data-on={timerRunning || undefined}>
                    <span className="relative w-2.5 h-2.5 shrink-0">
                      <span className="absolute inset-0 rounded-full" style={{ background: timerRunning ? "var(--sos-green)" : "var(--sos-text-3)" }} />
                      <BreathingRing active={timerRunning} />
                    </span>
                    <span className="sos-num text-[20px] font-semibold sos-tabular" style={{ color: "var(--sos-text-1)" }}>
                      <TickDigits value={hh} />:<TickDigits value={mm} />:<TickDigits value={ss} />
                    </span>
                    <span className="text-[13px] truncate flex-1 min-w-0" style={{ color: "var(--sos-text-2)" }}>
                      {timerTask ? `${timerTask.key}, ${timerTask.title}` : "Focus"}
                    </span>
                    <button type="button" onClick={toggleTimer} className="td-icon" aria-label={timerRunning ? "Pause" : "Resume"}>
                      {timerRunning ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
                    </button>
                    <button type="button" onClick={resetTimer} className="td-icon" aria-label="Reset timer">
                      <RotateCcw className="w-4 h-4" />
                    </button>
                    <button type="button" onClick={stopTimer} className="td-icon" aria-label="Stop and log time">
                      <Square className="w-4 h-4" />
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {nowTasks.length === 0 ? (
              <PlanningEmpty compact title="Nothing in focus yet"
                hint={queue.length ? "Pick a task from Up next to start your focus list." : "Choose an open task or add one when you’re ready."}
                action={queue.length ? undefined : <PlanningLink route="table">Browse tasks</PlanningLink>}
              />
            ) : (
              <div className="space-y-2.5">
                <AnimatePresence initial={false}>
                  {nowTasks.map((task) => {
                    const proj = projectOf(task.project_id);
                    const timing = activeTimerTaskId === task.id && timerRunning;
                    const fromClient = task.source === "portal";
                    return (
                      <motion.div
                        key={task.id}
                        layout
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, height: 0, marginTop: 0, transition: { duration: 0.22, ease: EASE } }}
                        transition={{ duration: 0.2, ease: EASE }}
                        style={{ overflow: "hidden" }}
                      >
                        <SwipeRow
                          onDone={() => toggleTaskDone(task.id)}
                          onSnooze={() => {
                            updateTask(task.id, { is_in_now: false });
                            pushToast(`${task.key} moved out of Now`, "info");
                          }}
                          className="td-task"
                        >
                          <CompleteCheck label={`Complete ${task.title}`} onComplete={() => toggleTaskDone(task.id)} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <button type="button" onClick={() => proj && openProject(proj.id)} className="td-key">
                                {task.key}
                              </button>
                              {fromClient && <span className="td-tag" data-tone="hot">Client change</span>}
                              <TaskStatusSelect status={task.status} compact onChange={(next) => (next === "done" ? toggleTaskDone(task.id) : updateTask(task.id, { status: next }))} />
                              <span className="text-[12px] sos-tabular" style={{ color: "var(--sos-text-3)" }}>{task.estimate_hours} h</span>
                            </div>
                            <p className="td-title">
                              {task.title}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => (timing ? toggleTimer() : startTimerForTask(task.id))}
                            className="td-btn"
                            aria-label={timing ? `Pause ${task.title}` : `Start ${task.title}`}
                            data-on={timing || undefined}
                          >
                            {timing ? <Pause aria-hidden /> : <Play aria-hidden />}
                            <span className="hidden sm:inline">{timing ? "Focusing" : "Start"}</span>
                          </button>
                        </SwipeRow>
                      </motion.div>
                    );
                  })}
                </AnimatePresence>
              </div>
            )}
          </Card>

          {/* 3. Up next — one ranked queue */}
          <Card title="Up next" right={<Count n={queue.length} hot={clientChanges > 0} />}>
            {queue.length === 0 ? (
              <PlanningEmpty compact title="No urgent work in the queue"
                hint="You’re caught up on what needs attention today."
                action={nowTasks.length ? <PlanningLink route="table">View all tasks</PlanningLink> : undefined}
              />
            ) : (
              <div className="space-y-1.5">
                <AnimatePresence initial={false}>
                  {visibleQueue.map(({ task, tag, note }) => {
                    const proj = projectOf(task.project_id);
                    const t = TAG[tag];
                    return (
                      <motion.div
                        key={task.id}
                        layout
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0, height: 0, transition: { duration: 0.18 } }}
                        className="td-task"
                      >
                        <CompleteCheck label={tag === "reply" ? `Mark replied: ${task.title}` : `Complete ${task.title}`} onComplete={() => toggleTaskDone(task.id)} />
                        <div className="min-w-0 flex-1">
                          <div className="td-meta">
                            <span className="td-tag" data-tone={t.tone}>{t.label}</span>
                            <button type="button" onClick={() => proj && openProject(proj.id)} className="td-key">{task.key}</button>
                            {note && <span>{note}</span>}
                          </div>
                          <p className="td-title" title={task.title}>
                            {task.title}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={nowFull}
                          onClick={() => toggleTaskInNow(task.id)}
                          className="td-btn"
                          aria-label={`Move ${task.title} into Now`}
                          title={nowFull ? `Now is full (${settings.wip_limit})` : "Move into Now"}
                        >
                          <span className="hidden sm:inline">Now</span><ArrowRight aria-hidden />
                        </button>
                      </motion.div>
                    );
                  })}
                </AnimatePresence>
                {queue.length > 7 && (
                  <button type="button" onClick={() => setShowAll((v) => !v)} className="td-link td-all">
                    {showAll ? "Show less" : `Show all ${queue.length}`}
                  </button>
                )}
              </div>
            )}
          </Card>
        </div>

        {/* Side column */}
        <div className="td-side">
          {isOwner && <Card title="Meetings ahead" right={<Count n={ahead.length} />}>
            {ahead.length === 0 ? <p className="td-none">{cal.connected ? "Nothing ahead in your mail or Google Calendar" : "Meetings found in your mail show here, with a reminder before each"}</p> : (
              <ul className="td-list">{ahead.map((m) => (
                <li key={m.id}>
                  <button type="button" onClick={() => toMail(m)}><time dateTime={m.starts_at!}><b>{format(parseISO(m.starts_at!), "d")}</b>{format(parseISO(m.starts_at!), "MMM")}</time><span><b>{m.title}</b><small>{[whenText(m), m.state === "asked" ? "not confirmed" : untilText(m, now.getTime()) || m.who].filter(Boolean).join(", ")}</small></span></button>
                  {m.link ? <a className="td-btn" href={m.link} target="_blank" rel="noopener noreferrer">Join</a> : !m.google && !(cal.connected && cal.settings.meetings) && <a className="td-btn" data-quiet href={calendarUrl(m)} target="_blank" rel="noopener noreferrer" aria-label={`Add ${m.title} to Google Calendar`}>Calendar</a>}
                </li>
              ))}</ul>
            )}
          </Card>}

          {editing.length > 0 && <Card title="In the edit" right={<Count n={editing.length} />}>
            <ul className="td-list">{editing.slice(0, 4).map(({ run, face, project }) => (
              <li key={run.id}><button type="button" onClick={() => openEdit(run, () => setRoute("edit_suite"))}><Mark kind="edit" look={look} tone={face.state === "you" ? "warn" : undefined} />
                <span><b>{project?.code} {episodeOf(run.episode)}</b><small>{[face.line, face.left].filter(Boolean).join(", ")}</small><i className="td-bar" aria-hidden><i style={{ transform: `scaleX(${face.far.pct / 100})` }} /></i></span><em>{face.far.pct}%</em></button></li>
            ))}</ul>
          </Card>}

          <Card title="Deadlines" right={<Count n={deadlines.length} />}>
            {deadlines.length === 0 ? <PlanningEmpty compact title="No hard deadlines" hint="Add a deadline from a project when a delivery date is confirmed" action={<PlanningLink route="projects" className="td-link">Browse projects</PlanningLink>} /> : (
              <ul className="td-list">{deadlines.map(({ project, daysLeft }) => {
                const tone = project.health === "late" || daysLeft < 0 ? "hot" : project.health === "at_risk" || daysLeft <= 3 ? "warn" : undefined;
                return (
                  <li key={project.id}><button type="button" onClick={() => openProject(project.id)}>
                    <time dateTime={project.hard_deadline!} data-tone={tone}><b>{format(parseISO(project.hard_deadline!), "d")}</b>{format(parseISO(project.hard_deadline!), "MMM")}</time>
                    <span><b>{project.title}</b><small>{project.code}{project.health === "late" && project.forecast_date ? `, forecast ${format(parseISO(project.forecast_date), "d MMM")}` : ""}</small></span>
                    <em data-tone={tone}>{daysLeft < 0 ? `${Math.abs(daysLeft)} days late` : daysLeft === 0 ? "Today" : `${daysLeft} day${daysLeft === 1 ? "" : "s"}`}</em>
                  </button></li>
                );
              })}</ul>
            )}
          </Card>

          <Card title="Waiting on clients" right={<Count n={waiting.length} />}>
            {waiting.length === 0 ? <p className="td-none">Nothing blocked on clients</p> : (
              <ul className="td-list">{waiting.map((w) => (
                <li key={w.id}><button type="button" onClick={() => openProject(w.projectId)}><Mark kind="waiting" look={look} tone={w.days >= 3 ? "hot" : undefined} /><span><b>{w.label}</b><small>{w.who}</small></span><em data-tone={w.days >= 3 ? "hot" : undefined}>{w.days ? `${w.days} day${w.days === 1 ? "" : "s"}` : "New"}</em></button></li>
              ))}</ul>
            )}
          </Card>

          <Card title="Next 7 days" right={<span className="td-count">{load.planned} of {load.available} h</span>}>
            <i className="td-bar td-load" data-over={load.overloaded || undefined} role="img" aria-label={`${load.planned} hours planned of ${load.available}`}><i style={{ transform: `scaleX(${load.pct / 100})` }} /></i>
            {load.overloaded && load.candidate ? (
              <div className="td-over"><p>Over by {Math.round((load.planned - load.available) * 10) / 10} h. Move {load.candidate.key} ({load.candidate.estimate_hours} h) to next week?</p>
                <button type="button" className="td-btn" onClick={() => moveTaskToNextWeek(load.candidate!.id)}>Move it<ArrowRight aria-hidden /></button></div>
            ) : <p className="td-none">{load.overloaded ? "More planned than there is time for" : `${Math.round((load.available - load.planned) * 10) / 10} h free`}</p>}
          </Card>
        </div>
      </div>}

      {!initialStudioDataPending && <>
        <AIBriefCard />
        <TodayActivity />
        <TeamLoadCard compact />
      </>}
    </div>
  );
};

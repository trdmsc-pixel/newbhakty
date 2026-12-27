/**
 * Projects at a glance, grouped by whose turn it is. The markup is one; each workspace lays it out its own way (projects-desk.css):
 * Studio = covers, Light Table = strips on the table, Cutroom = tracks on a date ruler, Signal Deck = channels side by side.
 */
import React, { useMemo } from "react";
import { addDays, differenceInCalendarDays, format, parseISO, startOfDay } from "date-fns";
import { Lock } from "lucide-react";
import { ProjectThumb, thumbCandidates, type DeliverableLike } from "../../review/ProjectThumb";
import { resolveStudioReviewUrl } from "./ProjectDeliverables";
import type { StudioGate, StudioProject, StudioTask } from "../types";
import { useStudioOS } from "../StudioOSContext";
import { nextStage, projectDates, projectTurn, TURNS, type Turn } from "../lib/projectTurn";
import "./projects-desk.css";

const say = (d?: string | null) => { try { return d ? format(parseISO(d), "d MMM") : ""; } catch { return ""; } };
const STAGE: Record<string, string> = { approved: "approved", skipped: "skipped", waiting_on_client: "with the client", revising: "revising", in_work: "in work" };

interface Props {
  projects: StudioProject[];
  gates: StudioGate[];
  tasks: StudioTask[];
  deliverables: Record<string, DeliverableLike[]>;
  unread: Record<string, { total: number } | undefined>;
  /** The status picker and the ⋯ menu of a project, the same ones the list uses. */
  tools: (p: StudioProject) => React.ReactNode;
}

export const ProjectsDesk: React.FC<Props> = ({ projects, gates, tasks, deliverables, unread, tools }) => {
  const { clients, openProject } = useStudioOS();
  const today = startOfDay(new Date());
  const rows = useMemo(() => projects.map((p) => {
    const stages = gates.filter((g) => g.project_id === p.id).sort((a, b) => a.order_index - b.order_index);
    return { p, stages, now: nextStage(stages), turn: projectTurn(p, stages, unread[p.id]?.total || 0), ...projectDates(p, stages), open: tasks.filter((t) => t.project_id === p.id && t.status !== "done").length };
  }), [projects, gates, tasks, unread]);

  // The ruler of the Cutroom: every date that is shown, with a little air on both sides.
  const span = useMemo(() => {
    const all = rows.flatMap((r) => [r.from, r.to]).filter(Boolean).map((d) => differenceInCalendarDays(parseISO(d!), today));
    const from = Math.max(-120, Math.min(-7, ...all) - 3), to = Math.min(240, Math.max(21, ...all) + 7), days = to - from;
    const step = days > 150 ? 28 : days > 60 ? 14 : 7;
    const ticks: { at: number; label: string }[] = [];
    for (let d = from + 2; d < to - step / 3; d += step) ticks.push({ at: ((d - from) / days) * 100, label: format(addDays(today, d), "d MMM") });
    return { from, days, ticks, now: (-from / days) * 100 };
  }, [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const place = (d?: string | null) => (d ? Math.min(100, Math.max(0, ((differenceInCalendarDays(parseISO(d), today) - span.from) / span.days) * 100)) : null);

  const groups = TURNS.map((t) => ({ ...t, rows: rows.filter((r) => r.turn === t.id).sort((a, b) => (a.to || "9").localeCompare(b.to || "9")) })).filter((g) => g.rows.length);
  return (
    <div className="pd2" style={{ "--now": `${span.now}%` } as React.CSSProperties}>
      <div className="pd2-ruler" aria-hidden><span /><div>{span.ticks.map((t) => <i key={t.at} style={{ left: `${t.at}%` }}>{t.label}</i>)}</div></div>
      {groups.map((g) => (
        <section key={g.id} className="pd2-group" data-turn={g.id} aria-label={g.label}>
          <h2>{g.label} <span>{g.rows.length}</span></h2>
          <ul>
            {g.rows.map(({ p, stages, now, from, to, open }) => {
              const a = place(from), b = place(to), left = to ? differenceInCalendarDays(parseISO(to), today) : null, news = unread[p.id]?.total || 0;
              const live = !["delivered", "lost"].includes(g.id as Turn);
              const due = to ? (live && left! < 0 ? `${-left!} ${left === -1 ? "day" : "days"} late` : live && left! <= 14 ? (left === 0 ? "Due today" : `${left} ${left === 1 ? "day" : "days"} left`) : say(to)) : "No date";
              return (
                <li key={p.id} className="pd2-card" data-late={(live && (left ?? 1) < 0) || undefined}>
                  <button type="button" className="pd2-open" onClick={() => openProject(p.id)} aria-label={`Open ${p.title}`}>
                    <ProjectThumb candidates={thumbCandidates(p.cover_image_url, deliverables[p.id] || [])} resolveUrl={resolveStudioReviewUrl} emoji={p.emoji} className="pd2-pic" />
                    <span className="pd2-name"><b>{p.title}</b><small>{[p.code, clients.find((c) => c.id === p.client_id)?.name].filter(Boolean).join(", ")}{p.is_confidential && <Lock aria-label="Confidential" />}</small></span>
                    <span className="pd2-stage">
                      <span className="pd2-cells" aria-hidden>{stages.map((s) => <i key={s.id} data-s={s.status} title={`${s.name}, ${STAGE[s.status] || "not started"}`} />)}</span>
                      <small>{now ? `${now.name}, ${STAGE[now.status] || "next"}` : stages.length ? "Every stage approved" : "No stages yet"}</small>
                    </span>
                    <span className="pd2-track" aria-hidden>{b !== null && <i style={{ left: `${Math.min(a ?? b, b)}%`, right: `${100 - b}%` }}><span>{stages.filter((s) => s.due_date).map((s) => <u key={s.id} data-s={s.status} />)}</span></i>}</span>
                    <span className="pd2-facts"><span className="pd2-due">{due}</span>{open > 0 && <span>{open} {open === 1 ? "task" : "tasks"}</span>}{news > 0 && <span className="pd2-new">{news} new</span>}</span>
                  </button>
                  <span className="pd2-tools">{tools(p)}</span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
};

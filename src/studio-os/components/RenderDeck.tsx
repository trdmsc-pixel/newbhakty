/**
 * Renders in progress, on every screen: one ring per prompt and per running edit, in the header on desktop and on top of the dock on
 * phones and tablets. Press a ring to open that prompt. Takes no room when nothing is rendering.
 */
import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Check, ChevronDown, TriangleAlert, X } from "lucide-react";
import { useStudioOS } from "../StudioOSContext";
import { genRuns, runFace, shortCodes, type GenRun, type RunFace } from "../prompts/genRuns";
import { openPrompt } from "./GenWatcher";
import { EditDial, FilmStrip } from "../editSuite/Marks";
import { editFace, edits, openEdit, useEdits, useTick } from "../editSuite/watch";
import "./RenderDeck.css";

const R = 16, C = 2 * Math.PI * R;
const Ring: React.FC<{ run: GenRun; face: RunFace }> = ({ run, face }) => (
  <span className="sos-rd-ring" data-state={face.state} aria-hidden>
    <svg viewBox="0 0 38 38">
      <circle cx="19" cy="19" r={R} />
      <circle cx="19" cy="19" r={R} strokeDasharray={C} strokeDashoffset={C * (1 - Math.max(4, face.pct) / 100)} />
    </svg>
    {face.state === "done" ? (run.thumb ? <img src={run.thumb} alt="" onError={(e) => { e.currentTarget.style.display = "none"; }} /> : <Check strokeWidth={3} />)
      : face.state === "failed" ? <TriangleAlert strokeWidth={2.4} />
      : <b>{face.pct}</b>}
  </span>
);

export const RenderDeck: React.FC<{ place: "header" | "dock" }> = ({ place }) => {
  const { projects, setRoute } = useStudioOS();
  const runs = useSyncExternalStore(genRuns.subscribe, genRuns.get, genRuns.get);
  const reduce = useReducedMotion();
  const cuts = useEdits(), editing = cuts.runs.map((run) => ({ run, face: editFace(run, cuts) }));
  useTick(cuts.runs.some((e) => !edits.over(e)));
  const [now, setNow] = useState(() => Date.now());
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null), more = useRef<HTMLButtonElement>(null);
  const live = runs.some((r) => !r.endedAt), count = runs.length + cuts.runs.length, many = count > 1;
  useEffect(() => {
    if (!live) return;
    setNow(Date.now());
    const t = setInterval(() => { if (!document.hidden) setNow(Date.now()); }, 1000);
    return () => clearInterval(t);
  }, [live]);
  useEffect(() => { if (!many) setOpen(false); }, [many]);
  useEffect(() => {
    if (!open) return;
    const out = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); more.current?.focus(); } };
    document.addEventListener("pointerdown", out); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", out); document.removeEventListener("keydown", esc); };
  }, [open]);
  const go = (r: GenRun) => { setOpen(false); if (r.endedAt) genRuns.drop(r.id); openPrompt(r.code, () => setRoute("workspace")); };
  const faces = runs.map((run) => ({ run, face: runFace(run, now) }));
  const names = shortCodes(runs);
  const say = ({ run, face }: (typeof faces)[number]) => `Open ${run.code}${run.title ? `, ${run.title}` : ""}: ${face.state === "live" ? `${face.pct}%${face.estimate ? " estimated" : ""}, ${face.line}` : face.line}`;
  const cut = (e: (typeof editing)[number]) => { setOpen(false); if (edits.over(e.run)) edits.clear([e.run.id]); openEdit(e.run, () => setRoute("edit_suite")); };
  const film = (e: (typeof editing)[number]) => { const p = projects.find((x) => x.id === e.run.project_id)?.title || "Edit"; return { p, ep: e.run.episode ? `Episode ${String(e.run.episode).padStart(2, "0")}` : "Whole project", say: `Open the edit of ${p}${e.run.episode ? `, episode ${e.run.episode}` : ""}: ${[e.face.line, e.face.state === "live" ? `${e.face.far.pct}%` : "", e.face.left, e.face.by].filter(Boolean).join(", ")}` }; };
  const clearAll = () => { genRuns.clearEnded(); edits.clear(cuts.runs.filter(edits.over).map((e) => e.id)); }, busyCuts = cuts.runs.filter((e) => !edits.over(e)).length;
  const running = faces.filter((f) => f.face.state === "live").length;

  return (
    <AnimatePresence initial={false}>
      {count > 0 && (
        <motion.div ref={box} className="sos-rd" data-place={place} data-many={many || undefined} role="group" aria-label={cuts.runs.length ? "Edits and renders" : "Renders"}
          initial={reduce ? false : { opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: reduce ? 1 : 0.94 }} transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}>
          <div className="sos-rd-row">
            {editing.map((e) => { const x = film(e); return (
              <button key={e.run.id} type="button" className="sos-rd-chip" data-state={e.face.state} onClick={() => cut(e)} aria-label={x.say} title={x.say}>
                <EditDial face={e.face} />
                <span className="sos-rd-text"><b>{many ? (e.run.episode ? `Ep ${String(e.run.episode).padStart(2, "0")}` : "Edit") : <>{x.ep}<i>{x.p}</i></>}</b>{!many && <small>{[e.face.left, e.face.line, e.face.by].filter(Boolean).join(", ")}</small>}</span>
                {!many && <FilmStrip far={e.face.far} state={e.face.state} />}
              </button>); })}
            {faces.map((f, i) => (
              <button key={f.run.id} type="button" className="sos-rd-chip" data-state={f.face.state} onClick={() => go(f.run)} aria-label={say(f)} title={`${f.run.code}${f.run.title ? ` · ${f.run.title}` : ""}`}>
                <Ring {...f} />
                <span className="sos-rd-text"><b>{names[i]}{!many && f.run.title && <i>{f.run.title}</i>}</b>{!many && <small>{f.face.line}</small>}</span>
              </button>
            ))}
          </div>
          {many
            ? <button ref={more} type="button" className="sos-rd-more" aria-expanded={open} aria-label={open ? "Hide the list" : "Show the list"} onClick={() => setOpen((v) => !v)}><ChevronDown /></button>
            : (runs[0] ? runs[0].endedAt : edits.over(cuts.runs[0])) && <button type="button" className="sos-rd-more" aria-label="Clear" onClick={clearAll}><X /></button>}
          <AnimatePresence>
            {open && (
              <motion.div className="sos-rd-list" role="group" aria-label="Everything under way" initial={reduce ? false : { opacity: 0, y: place === "dock" ? 8 : -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }}>
                <header><b>{[busyCuts && `${busyCuts} ${busyCuts === 1 ? "edit" : "edits"}`, running && `${running} rendering`].filter(Boolean).join(", ") || "All finished"}</b>{running + busyCuts < count && <button type="button" onClick={clearAll}>Clear finished</button>}</header>
                <div>
                  {editing.map((e) => { const x = film(e); return (
                    <button key={e.run.id} type="button" onClick={() => cut(e)} aria-label={x.say}>
                      <EditDial face={e.face} />
                      <span className="sos-rd-text"><b>{x.ep}<i>{x.p}</i></b><small>{e.face.by}</small><FilmStrip far={e.face.far} state={e.face.state} /></span>
                      <span className="sos-rd-left" data-state={e.face.state}>{e.face.left || e.face.line}{e.face.left && <small>{e.face.line}</small>}</span>
                    </button>); })}
                  {faces.map((f) => (
                    <button key={f.run.id} type="button" onClick={() => go(f.run)} aria-label={say(f)}>
                      <Ring {...f} />
                      <span className="sos-rd-text"><b>{f.run.code}<i>{f.run.title}</i></b><small>{[projects.find((p) => p.id === f.run.projectId)?.title, f.run.gen.server].filter(Boolean).join(" · ")}</small></span>
                      <span className="sos-rd-left" data-state={f.face.state}>{f.face.line}{f.face.estimate && <small>estimate</small>}</span>
                    </button>
                  ))}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

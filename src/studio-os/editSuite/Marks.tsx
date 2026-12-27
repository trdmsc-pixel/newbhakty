/** The marks of a running edit: a ring, a film strip of its steps with a playhead, and a clapperboard that claps once when it is done. */
import React from "react";
import { Hand, Hourglass, TriangleAlert } from "lucide-react";
import type { Far } from "./progress";
import { editFace, useEdits, useTick, type EditFace } from "./watch";
import "./marks.css";

const R = 16, C = 2 * Math.PI * R;
export const Clap: React.FC = () => <svg className="em-clap" viewBox="0 0 24 24" aria-hidden><path d="M4 10h16v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19z" /><g><path d="M4 10 3.4 6.9 18.9 3.6 19.6 6.7z" /><path d="m8 5.9 2 2.8M13 4.9l2 2.8" /></g></svg>;
export const EditDial: React.FC<{ face: EditFace; small?: boolean }> = ({ face, small }) => (
  <span className="em-dial" data-state={face.state} data-small={small || undefined} aria-hidden>
    <svg viewBox="0 0 38 38"><circle cx="19" cy="19" r={R} /><circle cx="19" cy="19" r={R} strokeDasharray={C} strokeDashoffset={C * (1 - (face.state === "done" ? 100 : Math.max(3, face.far.pct)) / 100)} /></svg>
    {small ? null : face.state === "done" ? <Clap /> : face.state === "failed" ? <TriangleAlert /> : face.state === "you" ? <Hand /> : face.state === "wait" ? <Hourglass /> : <b>{face.far.pct}</b>}
  </span>
);
export const FilmStrip: React.FC<{ far: Far; state: EditFace["state"]; label?: string }> = ({ far, state, label }) => (
  <span className="em-strip" data-state={state} {...(label ? { role: "progressbar", "aria-label": label, "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": far.pct } : { "aria-hidden": true })}>
    {far.parts.map((p) => <i key={p.id} style={{ flexGrow: Math.max(0.05, p.share) }} data-now={(p.done > 0 && p.done < 1) || undefined}><b style={{ transform: `scaleX(${p.done})` }} />{p.done > 0 && p.done < 1 && <u style={{ left: `${p.done * 100}%` }} />}</i>)}
  </span>
);
/** Beside "Edit Suite" in the menu: the ring and how far it is. With several edits, the one that needs an answer or is furthest along. */
export const EditMark: React.FC<{ tight?: boolean }> = ({ tight }) => {
  const s = useEdits(), live = s.runs.some((r) => r.status !== "ready" && r.status !== "failed"); useTick(live);
  if (!s.runs.length) return null;
  const rank = { you: 0, live: 1, failed: 2, wait: 3, done: 4 }, f = s.runs.map((r) => editFace(r, s)).sort((a, b) => rank[a.state] - rank[b.state] || b.far.pct - a.far.pct)[0];
  const word = f.state === "done" ? "Ready" : f.state === "you" ? "Plan" : f.state === "failed" ? "Stopped" : f.state === "wait" ? "Queue" : `${f.far.pct}%`;
  return <span className="em-mark" data-tight={tight || undefined} data-state={f.state} title={[f.line, f.left].filter(Boolean).join(", ")}>{!tight && <small aria-hidden>{word}</small>}<EditDial face={f} small /><span className="sr-only">{[f.line, f.left].filter(Boolean).join(", ")}</span></span>;
};

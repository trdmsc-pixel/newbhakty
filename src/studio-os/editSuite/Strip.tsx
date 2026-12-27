/** Picture, scenes, captions and sound over one line of time, with the owner's notes as pencil circles. */
import React, { useEffect, useRef } from "react";
import { clock, type Note, type Plan, type Word } from "./data";

export interface StripProps { length: number; frames: string[]; plan: Plan | null; built: number; captions: Word[]; peaks: number[] | null; /** Only the plan: there are no pictures of it yet. */ plain?: boolean; notes: Note[]; time: () => number; seek?: (t: number) => void; follow: (move: (t: number) => void) => () => void }
export const Strip: React.FC<StripProps> = ({ length, frames, plan, built, captions, peaks, plain, notes, time, seek, follow }) => {
  const head = useRef<HTMLElement>(null), hit = useRef<HTMLDivElement>(null);
  const at = (t: number) => `${Math.min(100, Math.max(0, (t / length) * 100)).toFixed(3)}%`;
  useEffect(() => follow((t) => { // moves with the video, without drawing the page again
    if (head.current) head.current.style.left = at(t);
    hit.current?.setAttribute("aria-valuenow", String(Math.round(t))); hit.current?.setAttribute("aria-valuetext", clock(t));
  }), [follow, length]); // eslint-disable-line react-hooks/exhaustive-deps
  const drag = (e: React.PointerEvent) => { const r = hit.current!.getBoundingClientRect(); seek?.(Math.min(length, Math.max(0, ((e.clientX - r.left) / r.width) * length))); };
  const key = (e: React.KeyboardEvent) => { const step = { ArrowRight: 1, ArrowLeft: -1, PageUp: 10, PageDown: -10 }[e.key]; const to = e.key === "Home" ? 0 : e.key === "End" ? length : step ? time() + step : null; if (to === null) return; e.preventDefault(); seek?.(Math.min(length, Math.max(0, to))); };
  const scenes = plan?.scenes || [];
  return (
    <div className="es-strip">
      {!plain && <><span>Picture</span><div className="es-lane es-frames">{frames.map((f, i) => <img key={i} src={f} alt="" />)}</div></>}
      {scenes.length > 0 && <><span>Scenes</span><div className="es-lane">{scenes.map((s, i) => { const end = scenes[i + 1]?.at ?? length; return <i key={i} title={`${clock(s.at)} ${s.title}`} data-wait={i >= built || undefined} data-odd={i % 2 ? "" : undefined} style={{ left: at(s.at), width: `max(3px, calc(${at(end - s.at)} - 2px))` }} />; })}</div></>}
      {captions.length > 0 && <><span>Captions</span><div className="es-lane es-words">{captions.map((c, i) => <i key={i} title={c.words} style={{ left: at(c.from), width: `max(2px, calc(${at(c.to - c.from)} - 1px))` }} />)}</div></>}
      {peaks && <><span>Sound</span><div className="es-lane es-sound"><svg viewBox={`0 0 ${peaks.length} 100`} preserveAspectRatio="none" aria-hidden><path d={`M0 50${peaks.map((v, i) => `L${i} ${(50 - v * 48).toFixed(1)}`).join("")}${[...peaks].reverse().map((v, i) => `L${peaks.length - 1 - i} ${(50 + v * 48).toFixed(1)}`).join("")}Z`} /></svg></div></>}
      {seek && <div ref={hit} className="es-hit" role="slider" tabIndex={0} aria-label="Position in the video" aria-valuemin={0} aria-valuemax={Math.round(length)} aria-valuenow={0} onKeyDown={key}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag(e); }} onPointerMove={(e) => { if (e.buttons) drag(e); }}>
        {notes.map((n) => <svg key={n.id} className="es-mark" data-done={n.done || undefined} style={{ left: at(n.at) }} viewBox="0 0 56 56" aria-hidden><path d="M38 6C22 1 5 12 6 29c1 16 19 24 32 18 14-6 17-27 5-37C36 4 25 4 18 8" /></svg>)}
        <b ref={head as any} className="es-head" />
      </div>}
    </div>
  );
};

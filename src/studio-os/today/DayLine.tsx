/** The day as one strip: meetings where they stand, the edit that is running, and the moment it is now.
    A strip of film, a pinned schedule, a console ruler, a timeline or a river, after the workspace. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { clockOf, dayOf, untilText, type SmartMail } from "./agenda";
import { Mark, type Kind, type Look } from "./marks";

export interface DayItem { id: string; kind: Kind; from: number; to: number; title: string; sub: string; soft?: boolean; past?: boolean; open: () => void }
const H = 36e5;
export const DayLine: React.FC<{ look: Look; items: DayItem[]; now: Date; closes: Date; next: SmartMail | null; onNext: (m: SmartMail) => void }> = ({ look, items, now, closes, next, onNext }) => {
  const box = useRef<HTMLDivElement>(null), [width, setWidth] = useState(0), t = now.getTime();
  useEffect(() => { const el = box.current; if (!el) return; const o = new ResizeObserver(([e]) => setWidth(e.contentRect.width)); o.observe(el); return () => o.disconnect(); }, []);
  const [a, b] = useMemo(() => {
    const at = (h: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate(), h).getTime();
    const from = Math.min(at(9), t, ...items.map((i) => i.from)), to = Math.max(closes.getTime(), t, ...items.map((i) => i.to));
    return [Math.max(at(0), at(new Date(from).getHours())), Math.min(at(24), at(new Date(to - 1).getHours() + 1))];
  }, [items, closes, t]); // eslint-disable-line react-hooks/exhaustive-deps
  const x = (m: number) => ((Math.min(b, Math.max(a, m)) - a) / (b - a)) * width, hours = Math.round((b - a) / H), step = width / hours < 34 ? (width / hours < 17 ? 4 : 3) : width / hours < 64 ? 2 : 1;
  // A block is as wide as its time, but never too small to read; what would overlap goes one lane down.
  const least = width < 560 ? 132 : 188, ends: number[] = [];
  const placed = [...items].sort((p, q) => p.from - q.from).map((i) => {
    const w = Math.min(width, Math.max(least, x(i.to) - x(i.from))), left = Math.max(0, Math.min(x(i.from), width - w));
    let lane = ends.findIndex((e) => e + 6 <= left); if (lane < 0) lane = ends.push(0) - 1; ends[lane] = left + w;
    return { ...i, left, w, lane };
  });
  const lanes = Math.max(1, ends.length);
  return (
    <section className="sos-card td-day" data-look={look} aria-label="Today by the hour">
      <div className="td-day-in" ref={box} style={{ ["--lanes" as any]: lanes }}>
        {width > 0 && <>
          <div className="td-hours" aria-hidden>{Array.from({ length: hours + 1 }, (_, i) => i).filter((i) => i % step === 0 && x(a + i * H) < width - 20).map((i) => { const h = new Date(a + i * H).getHours(); return <span key={i} style={{ left: x(a + i * H) }}>{h % 12 || 12}{i === 0 || h % 12 === 0 ? (h < 12 ? " am" : " pm") : ""}</span>; })}</div>
          <div className="td-track">
            {look === "studio" && <svg className="td-river" viewBox="0 0 1200 40" preserveAspectRatio="none" aria-hidden>{[8, 20, 32].map((y) => <path key={y} vectorEffect="non-scaling-stroke" d={`M0 ${y} ${Array.from({ length: 12 }, (_, i) => `q25 ${i % 2 ? -7 : 7} 50 0 t50 0`).join(" ")}`} />)}</svg>}
            <i className="td-gone" style={{ width: x(t) }} aria-hidden />
            {placed.map((i) => (
              <button key={i.id} type="button" className="td-block" data-kind={i.kind} data-soft={i.soft || undefined} data-past={i.past || undefined} data-on={(i.from <= t && i.to > t) || undefined} style={{ left: i.left, width: i.w, top: `calc(var(--pad) + ${i.lane} * var(--lane))` }} onClick={i.open} title={`${i.title}, ${i.sub}`}>
                <Mark kind={i.kind} look={look} size="s" /><span><b>{i.title}</b><small>{i.sub}</small></span>
              </button>
            ))}
            {!placed.length && <p className="td-free">{next?.starts_at ? <>Nothing booked today<button type="button" onClick={() => onNext(next)}>Next: {next.title}, {dayOf(next.starts_at)}{next.all_day ? "" : `, ${clockOf(next.starts_at)}`}</button></> : "Nothing booked today"}</p>}
            <i className="td-now" data-end={x(t) > width - 72 || undefined} style={{ left: x(t) }} aria-hidden><em>{clockOf(now)}</em></i>
          </div>
        </>}
      </div>
    </section>
  );
};
export const meetingItem = (m: SmartMail, open: () => void): DayItem => ({ id: m.id, kind: "meeting", from: Date.parse(m.starts_at!), to: Date.parse(m.ends_at || m.starts_at!), title: m.title || "Meeting", sub: [clockOf(m.starts_at!), m.state === "asked" ? "not confirmed" : untilText(m)].filter(Boolean).join(", "), soft: m.state === "asked", past: Date.parse(m.ends_at || m.starts_at!) < Date.now(), open });

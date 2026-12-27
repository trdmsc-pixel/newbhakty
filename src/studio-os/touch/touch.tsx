/** Touch layout: the shared parts. It exists on phones and tablets only, and only while its switch in the theme settings is on. */
import React, { useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useDragControls, useReducedMotion } from "motion/react";
import { Check, X, type LucideIcon } from "lucide-react";
import { useTheme } from "../aura";

export const useTouch = () => Boolean(useTheme().touch);
const host = () => (document.querySelector(".studio-os-root") as HTMLElement) || document.body;
const buzz = () => { try { navigator.vibrate?.(8); } catch { /* not on this device */ } };

/** A sheet from the bottom edge (a centred one on tablets). Pull its handle down, press outside or Escape to close it. */
export const Sheet: React.FC<{ open: boolean; onClose: () => void; title: string; note?: string; className?: string; children: React.ReactNode }> = ({ open, onClose, title, note, className = "", children }) => {
  const still = useReducedMotion(), pull = useDragControls(), box = useRef<HTMLDivElement>(null), shut = useRef(onClose);
  shut.current = onClose;
  useEffect(() => {
    if (!open) return;
    const back = document.activeElement as HTMLElement | null;
    box.current?.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); shut.current(); } };
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("keydown", key, true); if (back?.isConnected) back.focus({ preventScroll: true }); };
  }, [open]);
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div key="tu" className="tu-over" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} onClick={onClose}>
          <motion.div ref={box} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className={`tu-sheet ${className}`} onClick={(e) => e.stopPropagation()}
            initial={still ? false : { y: "100%" }} animate={{ y: 0 }} exit={still ? {} : { y: "100%" }} transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            drag={still ? false : "y"} dragControls={pull} dragListener={false} dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: 0, bottom: 0.8 }} onDragEnd={(_, i) => { if (i.offset.y > 96 || i.velocity.y > 600) onClose(); }}>
            <header onPointerDown={(e) => { if (!(e.target as HTMLElement).closest("button")) pull.start(e); }}>
              <span><b>{title}</b>{note && <small>{note}</small>}</span>
              <button type="button" className="tu-icon" aria-label="Close" onClick={onClose}><X aria-hidden /></button>
            </header>
            <div className="tu-in">{children}</div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>, host());
};

/** One line in a sheet: an icon, words, and at the end a count or a check. */
export const SheetRow: React.FC<{ icon?: LucideIcon; note?: string; end?: React.ReactNode; on?: boolean; danger?: boolean; off?: boolean; onClick: () => void; children: React.ReactNode }> = ({ icon: Icon, note, end, on, danger, off, onClick, children }) => (
  <button type="button" className="tu-row" data-on={on || undefined} data-danger={danger || undefined} disabled={off} aria-pressed={on} onClick={onClick}>
    {Icon && <Icon aria-hidden />}<span><b>{children}</b>{note && <small>{note}</small>}</span>{end !== undefined && end !== null && <em>{end}</em>}{on && <Check aria-hidden />}
  </button>
);

export interface BarAct { icon: LucideIcon; label: string; run: () => void; on?: boolean; danger?: boolean; off?: boolean }
/** The actions for what is open or picked, in reach of the thumb. It takes the place of the navigation while it is there. */
export const ActionBar: React.FC<{ show: boolean; label: string; acts: (BarAct | false | null | undefined)[] }> = ({ show, label, acts }) => {
  const still = useReducedMotion();
  return createPortal(
    <AnimatePresence>
      {show && (
        <motion.div key="bar" className="tu-bar" role="toolbar" aria-label={label} initial={still ? false : { y: "100%" }} animate={{ y: 0 }} exit={still ? {} : { y: "100%" }} transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}>
          {acts.map((a) => a && <button key={a.label} type="button" disabled={a.off} data-on={a.on || undefined} data-danger={a.danger || undefined} onClick={a.run}><a.icon aria-hidden /><span>{a.label}</span></button>)}
        </motion.div>
      )}
    </AnimatePresence>, host());
};

/* One finger at a time, so one timer is enough for every row on the screen. */
let timer = 0, sx = 0, sy = 0, held = false;
const drop = () => { window.clearTimeout(timer); timer = 0; };
/** Hold to pick. Put the result on the pressable element; the press that follows a hold is swallowed. */
export const hold = (run: () => void) => ({
  onPointerDown: (e: React.PointerEvent) => { held = false; drop(); if (e.button) return; sx = e.clientX; sy = e.clientY; timer = window.setTimeout(() => { timer = 0; held = true; buzz(); run(); }, 420); },
  onPointerMove: (e: React.PointerEvent) => { if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > 8) drop(); },
  onPointerUp: drop, onPointerCancel: drop,
  onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  onClickCapture: (e: React.MouseEvent) => { if (held) { held = false; e.preventDefault(); e.stopPropagation(); } },
});

export interface SwipeAct { icon: LucideIcon; label: string; run: () => void; /** The row leaves the list. */ gone?: boolean; danger?: boolean }
/** A row that can be pushed sideways. Letting go past 88px does what the uncovered side says; scrolling stays with the browser. */
export const Swipe: React.FC<{ right?: SwipeAct; left?: SwipeAct; children: React.ReactNode }> = ({ right, left, children }) => {
  const box = useRef<HTMLDivElement>(null), at = useRef({ x: 0, y: 0, id: -1, on: false, by: 0, stop: false });
  const put = (by: number) => {
    const b = box.current; if (!b) return;
    at.current.by = by;
    (b.lastElementChild as HTMLElement).style.transform = by ? `translateX(${by}px)` : "";
    const side = by > 0 ? "right" : by < 0 ? "left" : "", was = b.dataset.ready;
    b.dataset.side = side;
    if (Math.abs(by) >= 88) { if (was === undefined) { b.dataset.ready = ""; buzz(); } } else delete b.dataset.ready;
  };
  const end = (ok: boolean) => {
    const a = at.current, b = box.current; if (!a.on || !b) { a.id = -1; return; }
    const act = ok && Math.abs(a.by) >= 88 ? (a.by > 0 ? right : left) : undefined;
    a.on = false; a.id = -1; delete b.dataset.moving;
    if (act?.gone) { put(Math.sign(a.by) * b.offsetWidth); window.setTimeout(() => { act.run(); window.setTimeout(() => put(0), 400); }, 160); } else { put(0); act?.run(); }
  };
  return (
    <div ref={box} className="tu-swipe"
      onPointerDown={(e) => { at.current = { x: e.clientX, y: e.clientY, id: e.pointerId, on: false, by: 0, stop: false }; }}
      onPointerMove={(e) => {
        const a = at.current; if (a.id !== e.pointerId) return;
        const dx = e.clientX - a.x, dy = e.clientY - a.y;
        if (!a.on) {
          if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { a.id = -1; return; }
          if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
          a.on = true; a.stop = true; drop(); if (box.current) box.current.dataset.moving = ""; try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* the finger already left */ }
        }
        const by = dx > 0 ? (right ? dx : 0) : left ? dx : 0;
        put(Math.sign(by) * (Math.abs(by) > 120 ? 120 + (Math.abs(by) - 120) * 0.3 : Math.abs(by)));
      }}
      onPointerUp={() => end(true)} onPointerCancel={() => end(false)}
      onClickCapture={(e) => { if (at.current.stop) { at.current.stop = false; e.preventDefault(); e.stopPropagation(); } }}>
      {right && <span className="tu-under" data-side="right" data-danger={right.danger || undefined} aria-hidden><right.icon /><b>{right.label}</b></span>}
      {left && <span className="tu-under" data-side="left" data-danger={left.danger || undefined} aria-hidden><b>{left.label}</b><left.icon /></span>}
      <div className="tu-front">{children}</div>
    </div>
  );
};

/** Two to four choices side by side, each a full target. */
export function Segments<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; label: string; count?: number | null; dot?: boolean }[]; onChange: (v: T) => void }) {
  return (
    <div className="tu-seg" role="tablist" aria-label={label}>
      {options.map((o) => <button key={o.id} type="button" role="tab" aria-selected={value === o.id} onClick={() => onChange(o.id)}>{o.label}{o.count ? <small>{o.count}</small> : null}{o.dot && <i aria-label="Needs you" />}</button>)}
    </div>
  );
}

/** The navigation's buttons. In the touch layout the marker on the open tab can be held and slid to another one; letting go opens it.
 *  The marker is moved by hand with one transform, so nothing is drawn again while the finger moves. */
export const PillBar: React.FC<{ on: boolean; active: number; pick: (n: number) => void; children: React.ReactNode }> = ({ on, active, pick, children }) => {
  const bar = useRef<HTMLDivElement>(null), pill = useRef<HTMLElement>(null), g = useRef({ id: -1, x: 0, y: 0, go: false, near: -1, wait: 0, stop: false });
  const live = useRef(active); live.current = active;
  const tabs = () => [...(bar.current?.querySelectorAll<HTMLElement>(":scope > button") || [])];
  const mark = (n: number) => { if (g.current.near === n) return; tabs().forEach((b, i) => b.toggleAttribute("data-near", i === n)); if (g.current.go && g.current.near >= 0) buzz(); g.current.near = n; };
  /** The pill covers a whole tab, picture and word, with a little air around it. */
  const IN = 3, size = (b: HTMLElement) => { const p = pill.current!; p.style.width = `${b.offsetWidth - IN * 2}px`; p.style.height = `${b.offsetHeight - IN * 2}px`; };
  const rest = (n: number) => {
    const p = pill.current, b = tabs()[n]; if (!p) return;
    p.toggleAttribute("data-off", !b); mark(b ? n : -1);
    if (b) { size(b); p.style.transform = `translate3d(${b.offsetLeft + IN}px, ${b.offsetTop + IN}px, 0)`; }
  };
  useLayoutEffect(() => {
    if (!on || !bar.current) return;
    const put = () => { if (!g.current.go) rest(active); };
    put(); const see = new ResizeObserver(put); see.observe(bar.current); return () => see.disconnect();
  }, [on, active]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!on) return <div className="prism-dock-bar">{children}</div>;
  const follow = (x: number, y: number) => {
    const b = bar.current!, p = pill.current!, q = b.getBoundingClientRect(), tall = q.height > q.width, list = tabs();
    const at = tall ? y - q.top : x - q.left, first = list[0], last = list[list.length - 1], mid = (t: HTMLElement) => (tall ? t.offsetTop + t.offsetHeight / 2 : t.offsetLeft + t.offsetWidth / 2);
    const to = Math.min(mid(last), Math.max(mid(first), at));
    p.style.transform = tall ? `translate3d(${first.offsetLeft + IN}px, ${to - first.offsetHeight / 2 + IN}px, 0) scale(1.05)` : `translate3d(${to - first.offsetWidth / 2 + IN}px, ${first.offsetTop + IN}px, 0) scale(1.05)`;
    let near = 0; list.forEach((t, i) => { if (Math.abs(mid(t) - to) < Math.abs(mid(list[near]) - to)) near = i; }); mark(near);
  };
  const lift = (x: number, y: number) => { const a = g.current; window.clearTimeout(a.wait); a.go = true; a.stop = true; pill.current?.removeAttribute("data-off"); bar.current!.dataset.slide = ""; try { bar.current!.setPointerCapture(a.id); } catch { /* the finger already left */ } buzz(); follow(x, y); };
  const end = (ok: boolean) => {
    const a = g.current; window.clearTimeout(a.wait); a.id = -1; if (!a.go) return;
    a.go = false; delete bar.current!.dataset.slide;
    const n = a.near; if (!ok || n === active) return rest(active);
    rest(n); window.setTimeout(() => { pick(n); window.setTimeout(() => { if (!g.current.go) rest(live.current); }, 260); }, 120);
  };
  return (
    <div ref={bar} className="prism-dock-bar"
      onPointerDown={(e) => { if (e.button) return; const a = g.current; a.id = e.pointerId; a.x = e.clientX; a.y = e.clientY; a.stop = false; window.clearTimeout(a.wait); a.wait = window.setTimeout(() => { if (a.id !== -1 && !a.go) lift(a.x, a.y); }, 260); }}
      onPointerMove={(e) => { const a = g.current; if (a.id !== e.pointerId) return; if (a.go) return follow(e.clientX, e.clientY); if (Math.hypot(e.clientX - a.x, e.clientY - a.y) > 10) lift(e.clientX, e.clientY); }}
      onPointerUp={() => end(true)} onPointerCancel={() => end(false)} onContextMenu={(e) => e.preventDefault()}
      onClickCapture={(e) => { if (g.current.stop) { g.current.stop = false; e.preventDefault(); e.stopPropagation(); } }}>
      <i ref={pill} className="tu-pill" aria-hidden />{children}
    </div>
  );
};

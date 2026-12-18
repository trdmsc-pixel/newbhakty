/**
 * A drop-in for <select> drawn in the Studio OS theme (glass menu, glow, smooth open) instead of the system list.
 * Same contract: value, onChange({ target: { value } }), <option> children, className / style on the trigger.
 */
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { Check, ChevronDown } from "lucide-react";

type Opt = { value: string; label: React.ReactNode; text: string; disabled?: boolean };

function optionsOf(children: React.ReactNode): Opt[] {
  const out: Opt[] = [];
  React.Children.forEach(children, (c: any) => {
    if (!c) return;
    if (c.type === React.Fragment) { out.push(...optionsOf(c.props.children)); return; }
    if (c.type === "option") {
      const label = c.props.children;
      out.push({ value: String(c.props.value ?? (typeof label === "string" ? label : "")), label, text: React.Children.toArray(label).join(""), disabled: c.props.disabled });
    } else if (c.type === "optgroup") out.push(...optionsOf(c.props.children));
  });
  return out;
}

export interface ThemedSelectProps {
  value: string | number | null | undefined;
  onChange: (e: { target: { value: string } }) => void;
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  disabled?: boolean;
  title?: string;
  "aria-label"?: string;
  /** What the closed trigger shows (defaults to the chosen option's label). */
  display?: (label: React.ReactNode, value: string) => React.ReactNode;
  /** Hide the trigger's chevron (when the caller draws its own). */
  bare?: boolean;
}

export const ThemedSelect: React.FC<ThemedSelectProps> = ({ value, onChange, children, className = "", style, disabled, title, display, bare, ...rest }) => {
  const opts = optionsOf(children);
  const v = value == null ? "" : String(value);
  const cur = opts.find((o) => o.value === v) || opts[0];
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; up: boolean; maxH: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const place = useCallback(() => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom, above = r.top;
    const up = below < 240 && above > below;
    const width = Math.min(Math.max(r.width, 200), window.innerWidth - 16);
    const left = Math.min(Math.max(8, r.left), window.innerWidth - width - 8);
    setPos({ left, width, up, top: up ? r.top - 6 : r.bottom + 6, maxH: Math.max(160, Math.min(340, (up ? above : below) - 16)) });
  }, []);
  useLayoutEffect(() => { if (open) place(); }, [open, place]);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => { const t = e.target as Node; if (!btn.current?.contains(t) && !list.current?.contains(t)) setOpen(false); };
    const re = () => place();
    document.addEventListener("pointerdown", close, true);
    window.addEventListener("resize", re); window.addEventListener("scroll", re, true);
    return () => { document.removeEventListener("pointerdown", close, true); window.removeEventListener("resize", re); window.removeEventListener("scroll", re, true); };
  }, [open, place]);
  useEffect(() => { if (open) { const i = Math.max(0, opts.findIndex((o) => o.value === v)); setHi(i); requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-i="${i}"]`)?.scrollIntoView({ block: "nearest" })); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (o: Opt) => { if (o.disabled) return; setOpen(false); if (o.value !== v) onChange({ target: { value: o.value } }); btn.current?.focus(); };
  const onKey = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open && ["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) { e.preventDefault(); setOpen(true); return; }
    if (!open) return;
    if (e.key === "Escape") { e.preventDefault(); setOpen(false); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setHi((h) => { const n = (h + (e.key === "ArrowDown" ? 1 : -1) + opts.length) % opts.length; list.current?.querySelector<HTMLElement>(`[data-i="${n}"]`)?.scrollIntoView({ block: "nearest" }); return n; });
    } else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (opts[hi]) pick(opts[hi]); }
    else if (e.key === "Tab") setOpen(false);
  };

  const host = typeof document !== "undefined" ? document.querySelector(".studio-os-root") || document.body : null;
  return (
    <>
      {/* Native twin, visually hidden: keeps forms and Studio OS remote control (AI "select" actions) working. */}
      <select value={v} disabled={disabled} aria-label={rest["aria-label"]} tabIndex={-1} aria-hidden="true" className="sos-tselect-native"
        onChange={(e) => onChange({ target: { value: e.target.value } })}>
        {opts.map((o, i) => <option key={o.value + i} value={o.value} disabled={o.disabled}>{o.text}</option>)}
      </select>
      <button ref={btn} type="button" disabled={disabled} title={title || cur?.text} aria-label={rest["aria-label"]} aria-haspopup="listbox" aria-expanded={open}
        onClick={() => setOpen((o) => !o)} onKeyDown={onKey}
        className={`sos-tselect relative inline-flex items-center gap-1.5 text-left min-w-0 ${className}`} style={style}>
        <span className="min-w-0 flex-1 truncate">{display ? display(cur?.label, cur?.value ?? "") : cur?.label}</span>
        {!bare && <ChevronDown className="sos-tselect-chev w-3.5 h-3.5 shrink-0 opacity-70" style={{ transform: open ? "rotate(180deg)" : undefined }} />}
      </button>
      {host && createPortal(
        <AnimatePresence>
          {open && pos && (
            <motion.div ref={list} role="listbox" aria-label={rest["aria-label"]} className="sos-tselect-menu"
              initial={{ opacity: 0, y: pos.up ? 6 : -6, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: pos.up ? 4 : -4, scale: 0.98 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              style={{ position: "fixed", left: pos.left, width: pos.width, maxHeight: pos.maxH, ...(pos.up ? { bottom: window.innerHeight - pos.top } : { top: pos.top }), transformOrigin: pos.up ? "bottom" : "top" }}>
              {opts.map((o, i) => (
                <button key={o.value + i} type="button" role="option" aria-selected={o.value === v} data-i={i} disabled={o.disabled}
                  onMouseEnter={() => setHi(i)} onClick={() => pick(o)} className={`sos-tselect-opt${i === hi ? " is-hi" : ""}`}>
                  <span className="min-w-0 flex-1 truncate">{o.label}</span>
                  {o.value === v && <Check className="w-3.5 h-3.5 shrink-0" />}
                </button>
              ))}
            </motion.div>
          )}
        </AnimatePresence>,
        host,
      )}
    </>
  );
};

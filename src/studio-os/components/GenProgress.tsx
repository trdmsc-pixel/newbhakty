/**
 * Live generation progress — a glowing, theme-coloured percentage with a liquid bar and ring.
 * Uses the MCP's real percentage when it reports one (Higgsfield, PixVerse, Magnific, Descript…);
 * otherwise shows an estimate learned from past runs of the same model, always marked as an estimate.
 * Everything animates with transform/opacity only (GPU-light, 60/120 fps).
 */
import React, { createContext, useContext, useEffect, useState } from "react";
import { motion, useMotionValue, useReducedMotion, useSpring, useTransform, animate, type MotionValue } from "motion/react";
import { Check } from "lucide-react";

import { genView, type GenLike, type GenView } from "../prompts/genProgress";
import { estimatePct, timeLeft } from "../prompts/genEstimate";
export type { GenLike } from "../prompts/genProgress";

/** Typical seconds for a run, from this workspace's own history. */
export const GenTypical = createContext<((gen: GenLike) => number) | null>(null);

/**
 * What the preview shows: the stage the provider reported, its real percentage if it sent one (else null →
 * indeterminate bar), and elapsed time. `resultReady` = the new file is saved and in the preview.
 * The clock ticks once a second while a run is active and the tab is visible.
 */
export function useGenView(gen: (GenLike & { started_at?: string | null }) | null, resultReady = false): GenView & { secs: number; real: boolean; est: number | null; left: string } {
  const typicalOf = useContext(GenTypical);
  const view = genView(gen, resultReady);
  const active = !!view?.active;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = setInterval(() => { if (!document.hidden) setNow(Date.now()); }, 1000);
    return () => clearInterval(t);
  }, [active]);
  if (!gen || !view) return { stage: "queued", pct: null, label: "", active: false, secs: 0, real: false, est: null, left: "" };
  const started = gen.started_at ? Date.parse(gen.started_at) : NaN;
  const end = active ? now : gen.updated_at ? Date.parse(gen.updated_at) : now;
  const secs = Number.isFinite(started) ? Math.max(0, (end - started) / 1000) : 0;
  const typical = typicalOf && view.active ? typicalOf(gen) : null;
  const est = view.pct == null && typical != null ? (view.stage === "finalizing" ? 97 : Math.round(estimatePct(secs, typical))) : null;
  return { ...view, secs, real: view.pct != null && view.stage !== "complete", est, left: typical == null ? "" : view.stage === "finalizing" ? "Saving the file" : timeLeft(secs, typical) };
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** The animated percentage, ring and liquid bar. */
export const GenMeter: React.FC<{ pct: number | null; real: boolean; done?: boolean; failed?: boolean; label: string; sub?: React.ReactNode; secs: number; steps?: { label: string; on: boolean; done: boolean }[] }> = ({ pct, real, done, failed, label, sub, secs, steps }) => {
  const reduce = useReducedMotion();
  const indet = pct == null && !done && !failed;
  const target = useMotionValue(pct ?? (done ? 100 : 0));
  // Soft overshoot gives the "jelly" settle each time a new number arrives.
  const v: MotionValue<number> = useSpring(target as MotionValue<number>, reduce ? { stiffness: 1000, damping: 100 } : { stiffness: 90, damping: 13, mass: 0.9 });
  useEffect(() => { target.set(pct ?? (done ? 100 : 0)); }, [pct, done, target]);
  const text = useTransform(v, (x) => `${Math.max(0, Math.min(100, Math.round(x)))}`);
  const scaleX = useTransform(v, (x) => Math.max(0.02, Math.min(1, x / 100)));
  const headX = useTransform(v, (x) => `${Math.max(2, Math.min(100, x))}%`);
  const R = 19, C = 2 * Math.PI * R;
  const dash = useTransform(v, (x) => C * (1 - Math.max(0, Math.min(100, x)) / 100));
  const pop = useMotionValue(1);
  useEffect(() => { if (done && !reduce) animate(pop, [1, 1.18, 0.96, 1], { duration: 0.7, ease: "easeOut" }); }, [done, reduce, pop]);

  return (
    <div className={`sos-gen ${done ? "is-done" : ""} ${failed ? "is-failed" : ""}`}>
      <div className="flex items-center gap-3">
        <motion.div className="sos-gen-ring" style={{ scale: pop }}>
          <span className="sos-gen-ring-glow" aria-hidden />
          <svg viewBox="0 0 48 48" className="relative w-12 h-12 -rotate-90" aria-hidden>
            <defs>
              <linearGradient id="sosGenGrad" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="var(--sos-accent-1, var(--sos-primary-fill))" />
                <stop offset="55%" stopColor="var(--sos-accent-2, var(--sos-primary-fill))" />
                <stop offset="100%" stopColor="var(--sos-accent-3, var(--sos-primary-fill))" />
              </linearGradient>
            </defs>
            <circle cx="24" cy="24" r={R} fill="none" stroke="var(--sos-border)" strokeWidth="4" />
            <motion.circle cx="24" cy="24" r={R} fill="none" stroke={failed ? "var(--sos-danger-text)" : "url(#sosGenGrad)"} strokeWidth="4" strokeLinecap="round" strokeDasharray={C} style={{ strokeDashoffset: indet ? C * 0.72 : dash }} className={indet ? "sos-gen-ring-indet" : undefined} />
          </svg>
          <span className="absolute inset-0 grid place-items-center">
            {done ? (
              <motion.span initial={{ scale: 0, rotate: -40 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 520, damping: 18 }} className="w-6 h-6 rounded-full grid place-items-center" style={{ background: "var(--sos-primary-fill)", color: "var(--sos-on-primary, #fff)" }}>
                <Check className="w-3.5 h-3.5" strokeWidth={3} />
              </motion.span>
            ) : <span className="sos-gen-core" aria-hidden />}
          </span>
        </motion.div>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            {indet
              ? <span className="sos-gen-pct sos-gen-pct-stage" aria-live="polite">{label}</span>
              : <span className="sos-gen-pct sos-tabular" aria-live="polite"><motion.span>{text}</motion.span><span className="sos-gen-pct-sign">%</span></span>}
            <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded-full" style={{ background: real ? "color-mix(in srgb, var(--sos-primary-fill) 16%, transparent)" : "var(--sos-surface)", color: real ? "var(--sos-primary)" : "var(--sos-text-3)" }} title={real ? "Reported live by the MCP" : "This provider reports stages, not a percentage"}>
              {done ? "done" : real ? "live" : "live stage"}
            </span>
            <span className="ml-auto text-[11.5px] sos-tabular" style={{ color: "var(--sos-text-3)" }}>{fmt(secs)}</span>
          </div>
          <p className="text-[12.5px] font-semibold truncate" style={{ color: "var(--sos-text-1)" }}>{indet ? null : label}{sub}</p>
        </div>
      </div>
      <div className={`sos-gen-track${indet ? " is-indet" : ""}`} aria-hidden>
        {indet ? <span className="sos-gen-indet" /> : <motion.div className="sos-gen-fill" style={{ scaleX }} />}
        {!done && !failed && !reduce && <span className="sos-gen-sheen" />}
        {!done && !failed && !indet && <motion.span className="sos-gen-headwrap" style={{ x: headX }}><span className="sos-gen-head" /></motion.span>}
      </div>
      {steps && (
        <div className="mt-2 flex items-center gap-3 overflow-x-auto" style={{ scrollbarWidth: "none" }}>
          {steps.map((s) => (
            <span key={s.label} className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold shrink-0" style={{ color: s.on || s.done ? "var(--sos-primary)" : "var(--sos-text-3)" }}>
              <span className={`w-1.5 h-1.5 rounded-full ${s.on ? "sos-gen-dot-on" : ""}`} style={{ background: s.on || s.done ? "var(--sos-primary-fill)" : "var(--sos-border)" }} />
              {s.label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
};

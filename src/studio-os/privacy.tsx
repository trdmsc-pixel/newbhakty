/**
 * Money privacy: amounts in Invoices and Money are hidden by default (first digit
 * shown, the rest as stars) and revealed with the eye button. Not remembered —
 * every visit starts hidden, so earnings never show by accident.
 */
import React, { useEffect, useReducer } from "react";
import { Eye, EyeOff } from "lucide-react";

let hidden = true;
const subs = new Set<() => void>();

export const isMoneyHidden = () => hidden;
export function setMoneyHidden(v: boolean) {
  hidden = v;
  subs.forEach((f) => f());
}
/** Subscribe a screen so it re-renders when the eye is toggled. */
export function useMoneyHidden() {
  const [, bump] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    subs.add(bump);
    return () => {
      subs.delete(bump);
    };
  }, []);
  return hidden;
}

/**
 * Hidden amounts show the currency and a FIXED row of dots ("₹ ••••••") — the same
 * for ₹900 and ₹9,00,000 — so neither the first digit nor the length gives the size away
 * (the pattern banking apps use for "hide balance").
 */
export function maskAmount(s: string) {
  const t = String(s).trim();
  const neg = /^[−-]/.test(t) ? "−" : "";
  const cur = (t.replace(/^[−-]/, "").match(/^[^\d]*/)?.[0] || "").trim();
  return `${neg}${cur}${cur ? " " : ""}••••••`;
}
export const privateMoney = (s: string) => (hidden ? maskAmount(s) : s);

/** One amount with its own eye — reveals just this number (the global eye still hides/shows all). */
export const PrivateAmount: React.FC<{ text: string; className?: string; style?: React.CSSProperties }> = ({ text, className = "", style }) => {
  const h = useMoneyHidden();
  const [mine, setMine] = React.useState(false);
  React.useEffect(() => setMine(false), [h]);
  const show = !h || mine;
  const I = show ? EyeOff : Eye;
  return (
    <span className={`inline-flex items-center justify-end gap-1 ${className}`} style={style}>
      <span className="sos-tabular" style={{ letterSpacing: show ? undefined : "0.08em" }}>{show ? text : maskAmount(text)}</span>
      {h && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setMine((v) => !v);
          }}
          className="w-6 h-6 rounded-full inline-flex items-center justify-center transition-colors hover:bg-[var(--sos-surface-2)]"
          style={{ color: "var(--sos-text-3)" }}
          aria-label={show ? "Hide amount" : "Show amount"}
          title={show ? "Hide amount" : "Show amount"}
        >
          <I className="w-3.5 h-3.5" />
        </button>
      )}
    </span>
  );
};

export const MoneyEye: React.FC<{ className?: string; size?: number; label?: boolean; color?: string }> = ({ className = "", size = 16, label, color }) => {
  const h = useMoneyHidden();
  const I = h ? Eye : EyeOff;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        setMoneyHidden(!h);
      }}
      className={`inline-flex items-center justify-center gap-1.5 rounded-full transition-colors hover:bg-[var(--sos-surface-2)] ${label ? "h-11 px-4 border text-[14px] font-semibold whitespace-nowrap shrink-0" : "w-7 h-7"} ${className}`}
      style={{ color: color || "var(--sos-text-2)", borderColor: "var(--sos-border)", background: label ? "var(--sos-surface)" : undefined }}
      aria-label={h ? "Show amounts" : "Hide amounts"}
      aria-pressed={!h}
      title={h ? "Show amounts" : "Hide amounts"}
    >
      <I style={{ width: size, height: size }} />
      {label ? (h ? "Show amounts" : "Hide amounts") : null}
    </button>
  );
};

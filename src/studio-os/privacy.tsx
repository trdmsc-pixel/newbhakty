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

/** "₹1,77,000.00" → "₹1,**,***.**" */
export function maskAmount(s: string) {
  let first = true;
  return String(s).replace(/\d/g, (d) => {
    if (first) {
      first = false;
      return d;
    }
    return "*";
  });
}
export const privateMoney = (s: string) => (hidden ? maskAmount(s) : s);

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
      className={`inline-flex items-center justify-center gap-1.5 rounded-full transition-colors hover:bg-[var(--sos-surface-2)] ${label ? "h-11 px-4 border text-[14px] font-semibold" : "w-7 h-7"} ${className}`}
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

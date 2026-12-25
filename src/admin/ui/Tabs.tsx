import React from "react";
import { motion } from "motion/react";

export type TabOption<T extends string = string> = { id: T; label: React.ReactNode; icon?: React.ReactNode; title?: string };
type Props = { options: readonly TabOption[]; value: string; onChange: (id: any) => void; label: string; className?: string; /** "folder" joins the panel below it, like a browser tab. */ look?: "folder" | "pill" };

/** One set of tabs for the whole admin: the active shape glides from tab to tab. */
export const Tabs: React.FC<Props> = ({ options, value, onChange, label, className = "", look = "pill" }) => {
  const id = React.useId();
  return (
    <div className={`a-tabs a-tabs-${look} ${className}`} role="group" aria-label={label}>
      {options.map((o) => (
        <button type="button" key={o.id} aria-pressed={value === o.id} title={o.title} aria-label={o.title} onClick={() => value !== o.id && onChange(o.id)}>
          {value === o.id && <motion.i layoutId={id} className="a-tabs-shape" aria-hidden transition={{ type: "spring", stiffness: 480, damping: 38, mass: 0.8 }} />}
          <span>{o.icon}{o.label}</span>
        </button>
      ))}
    </div>
  );
};

/** Slides new content in from the side the chosen tab is on. Content is never hidden while waiting. */
export const Slide: React.FC<{ id: string; order?: number; className?: string; children?: React.ReactNode }> = ({ id, order = 0, className = "", children }) => {
  const last = React.useRef({ id, order, from: "up" });
  if (last.current.id !== id) last.current = { id, order, from: order > last.current.order ? "right" : order < last.current.order ? "left" : "up" };
  return <div key={id} className={`a-slide ${className}`} data-from={last.current.from}>{children}</div>;
};

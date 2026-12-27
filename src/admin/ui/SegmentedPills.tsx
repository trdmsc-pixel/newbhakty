import React from "react";
import { motion } from "motion/react";
import { pillSpring } from "./motion";

export interface SegmentedPillOption {
  id: string;
  label: string;
  count?: number | string;
}

export interface SegmentedPillsProps {
  options: SegmentedPillOption[];
  activeId: string;
  onChange: (id: string) => void;
  variant?: "inline" | "floating" | "inverse";
  className?: string;
  layoutId?: string;
  label?: string;
}

export const SegmentedPills: React.FC<SegmentedPillsProps> = ({
  options,
  activeId,
  onChange,
  variant = "inline",
  className = "",
  layoutId = "admin-segmented-pill",
  label = "View options",
}) => {
  const id = React.useId();
  const firstTab = options.findIndex((option) => option.id === activeId);
  const containerClasses = {
    inline: "bg-[var(--a-surface-2)] border border-[var(--a-line)]",
    floating:
      "absolute left-1/2 -top-[1.625rem] -translate-x-1/2 z-20 bg-[var(--a-surface-2)] border border-[var(--a-line-strong)] shadow-admin-floating",
    inverse: "bg-[var(--a-surface-2)] border border-[var(--a-line)] shadow-sm",
  }[variant];

  return (
    <div
      role="tablist"
      aria-label={label}
      onKeyDown={(event: React.KeyboardEvent<HTMLDivElement>) => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        const tabs = Array.from(event.currentTarget.querySelectorAll('[role="tab"]')) as HTMLButtonElement[];
        const current = tabs.indexOf(document.activeElement as HTMLButtonElement);
        if (current < 0 || !tabs.length) return;
        const direction = event.key === "ArrowRight" ? 1 : -1;
        const index = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (current + direction + tabs.length) % tabs.length;
        event.preventDefault();
        tabs[index].focus();
        onChange(options[index].id);
      }}
      className={`a-studio-segments inline-flex min-w-0 items-center gap-1 p-1 rounded-full overflow-x-auto max-w-full scrollbar-none select-none ${containerClasses} ${className}`}
    >
      {options.map((option, index) => {
        const isActive = option.id === activeId;

        return (
          <button
            key={option.id}
            role="tab"
            aria-selected={isActive}
            tabIndex={isActive || (firstTab < 0 && index === 0) ? 0 : -1}
            type="button"
            onClick={() => onChange(option.id)}
            className={`a-studio-ctl sos-pill-btn relative px-3 min-h-9 rounded-full text-admin-label font-medium whitespace-nowrap transition-colors duration-150 cursor-pointer shrink-0 z-10 flex items-center gap-2 ${
              isActive ? "text-[var(--a-admin-primary-text,#fff)] font-semibold" : "text-[var(--a-text-2)] hover:text-[var(--a-text)]"
            }`}
          >
            {isActive && (
              <motion.div
                layoutId={layoutId + id}
                transition={pillSpring}
                className="absolute inset-0 rounded-full bg-[var(--a-admin-primary-fill,var(--a-accent))] shadow-md z-[-1] pointer-events-none"
              />
            )}
            <span>{option.label}</span>
            {option.count !== undefined && (
              <span
                className={`px-1.5 py-0.5 rounded-full text-[0.75rem] font-mono font-semibold leading-none ${
                  isActive
                    ? "bg-[var(--a-admin-primary-text,#fff)]/15 text-current"
                    : "bg-[var(--a-surface-2)] text-[var(--a-text-2)]"
                }`}
              >
                {option.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};

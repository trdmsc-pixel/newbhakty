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
}

export const SegmentedPills: React.FC<SegmentedPillsProps> = ({
  options,
  activeId,
  onChange,
  variant = "inline",
  className = "",
  layoutId = "admin-segmented-pill",
}) => {
  const containerClasses = {
    inline: "bg-[var(--a-surface-2)] border border-[var(--a-line)]",
    floating:
      "absolute left-1/2 -top-[1.625rem] -translate-x-1/2 z-20 bg-[var(--a-surface-2)] border border-[var(--a-line-strong)] shadow-admin-floating",
    inverse: "bg-[var(--a-surface-2)] border border-[var(--a-line)] shadow-sm",
  }[variant];

  return (
    <div
      role="tablist"
      className={`inline-flex items-center gap-1.5 p-1.5 rounded-full overflow-x-auto max-w-full scrollbar-none select-none ${containerClasses} ${className}`}
    >
      {options.map((option) => {
        const isActive = option.id === activeId;

        return (
          <button
            key={option.id}
            role="tab"
            aria-selected={isActive}
            type="button"
            onClick={() => onChange(option.id)}
            className={`relative px-4 sm:px-5 py-2 rounded-full text-admin-label font-medium whitespace-nowrap transition-colors duration-150 cursor-pointer shrink-0 z-10 flex items-center gap-2 ${
              isActive ? "text-white font-semibold" : "text-[var(--a-text-2)] hover:text-[var(--a-text)]"
            }`}
          >
            {isActive && (
              <motion.div
                layoutId={layoutId}
                transition={pillSpring}
                className="absolute inset-0 rounded-full bg-gradient-to-r from-[var(--a-accent)] to-[var(--a-blue)] shadow-md z-[-1]"
              />
            )}
            <span>{option.label}</span>
            {option.count !== undefined && (
              <span
                className={`px-1.5 py-0.5 rounded-full text-[0.75rem] font-mono font-bold leading-none ${
                  isActive
                    ? "bg-black/25 text-white"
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

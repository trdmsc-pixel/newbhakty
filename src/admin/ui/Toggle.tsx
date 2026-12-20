import React from "react";
import { motion } from "motion/react";

export interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  ariaLabel?: string;
  disabled?: boolean;
  className?: string;
}

export const Toggle: React.FC<ToggleProps> = ({
  checked,
  onChange,
  label,
  ariaLabel,
  disabled = false,
  className = "",
}) => {
  return (
    <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={ariaLabel || label || "Toggle setting"}
        disabled={disabled}
        onClick={() => !disabled && onChange(!checked)}
        className={`a-studio-ctl inline-flex items-center gap-2.5 min-h-9 rounded-lg cursor-pointer select-none disabled:opacity-45 disabled:cursor-not-allowed ${className}`}
      >
        <span aria-hidden="true" className={`inline-flex items-center w-10 h-6 px-0.5 rounded-full transition-colors relative shrink-0 ${
          checked ? "bg-[var(--a-admin-primary-fill,var(--a-accent))]" : "bg-[var(--a-surface-3)] border border-[var(--a-line)]"
        }`}>
          <motion.span
            animate={{ x: checked ? 16 : 0 }}
            transition={{ type: "spring", stiffness: 500, damping: 30 }}
            className={`w-[18px] h-[18px] rounded-full shadow-sm ${checked ? "bg-[var(--a-admin-primary-text,#fff)]" : "bg-[var(--a-text-2)]"}`}
          />
        </span>
      {label && (
        <span className="text-admin-label text-[var(--a-text)] font-medium">
          {label}
        </span>
      )}
    </button>
  );
};

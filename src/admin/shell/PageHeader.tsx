import React from "react";
import { ArrowLeft } from "lucide-react";
import { Chip } from "../ui/Chip";

export interface PageHeaderProps {
  title: string;
  eyebrow?: string;
  onBack?: () => void;
  statusChip?: React.ReactNode;
  actions?: React.ReactNode;
  hasUnsavedChanges?: boolean;
}

export const PageHeader: React.FC<PageHeaderProps> = ({
  title,
  eyebrow,
  onBack,
  statusChip,
  actions,
  hasUnsavedChanges = false,
}) => {
  return (
    <div className="a-page-header py-2.5 flex flex-col md:flex-row md:items-center justify-between gap-2 border-b border-[var(--a-line)] mb-3">
      <div className="min-w-0">
        {eyebrow && (
          <p className="text-admin-eyebrow text-[var(--a-accent)] font-mono tracking-widest mb-2">
            {eyebrow}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-4">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              aria-label="Back"
              className="w-11 h-11 rounded-full bg-[var(--a-surface-2)] border border-[var(--a-line)] hover:bg-[var(--a-surface-3)] text-[var(--a-text)] flex items-center justify-center shrink-0 cursor-pointer transition-colors"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          )}

          <h2 className="text-admin-h3 text-[var(--a-text)] font-semibold tracking-tight">
            {title}
          </h2>

          <div className="flex items-center gap-2">
            {statusChip}

            {hasUnsavedChanges && (
              <Chip status="warning" label="Unsaved changes" />
            )}
          </div>
        </div>
      </div>

      {actions && (
        <div className="flex flex-wrap items-center gap-3 shrink-0 self-start md:self-auto">
          {actions}
        </div>
      )}
    </div>
  );
};

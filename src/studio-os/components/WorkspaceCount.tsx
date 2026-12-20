import React, { useLayoutEffect, useRef, useState } from "react";

export const WORKSPACE_COUNT_SKELETON_MS = 215;

/** One budget for the whole Workspace, not a separate timer per pill. */
export function useWorkspaceCountBudget(renderStartedAt?: number) {
  const start = useRef(renderStartedAt ?? performance.now()).current;
  const [withinBudget, setWithinBudget] = useState(true);
  useLayoutEffect(() => {
    if (renderStartedAt != null) performance.mark("workspace-counts:mounted", { startTime: start });
    const end = () => {
      if (renderStartedAt != null) performance.measure("workspace-counts:skeleton-budget", { start, end: performance.now() });
      setWithinBudget(false);
    };
    const remaining = WORKSPACE_COUNT_SKELETON_MS - (performance.now() - start);
    if (remaining <= 0) { end(); return; }
    const timer = window.setTimeout(end, remaining);
    return () => window.clearTimeout(timer);
  }, [start, renderStartedAt]);
  return withinBudget;
}

export function WorkspaceCount({ value, pending, className = "", width = "2ch" }: {
  value?: number | string | null;
  pending?: boolean;
  className?: string;
  width?: string;
}) {
  const hadInitialValue = useRef(value != null);
  const showSkeleton = value == null && pending;
  return <span
    data-ws-count={value == null ? showSkeleton ? "skeleton" : "unavailable" : "value"}
    className={`sos-tabular inline-grid place-items-center text-center ${className}`}
    style={{ minWidth: width }}
  >
    {value != null
      ? <span key="value" className={!hadInitialValue.current ? "sos-ws-count-in" : undefined}>{value}</span>
      : showSkeleton
        ? <span key="skeleton" className="sos-ws-count-pending" aria-label="Loading count">
            <span aria-hidden className="sos-ws-count-pending-dash">–</span>
            <span aria-hidden className="sos-skel-inline sos-ws-count-pending-shimmer" style={{ width }} />
          </span>
        : <span key="unknown" aria-label="Count not available yet">–</span>}
  </span>;
}

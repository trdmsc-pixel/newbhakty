import React, { useEffect, useRef, useState } from "react";

export const WORKSPACE_COUNT_SKELETON_MS = 250;

/** One budget for the whole Workspace, not a separate timer per pill. */
export function useWorkspaceCountBudget() {
  const [withinBudget, setWithinBudget] = useState(true);
  useEffect(() => {
    const start = performance.now();
    performance.mark("workspace-counts:mounted");
    const timer = window.setTimeout(() => {
      performance.measure("workspace-counts:skeleton-budget", { start, end: performance.now() });
      setWithinBudget(false);
    }, WORKSPACE_COUNT_SKELETON_MS);
    return () => window.clearTimeout(timer);
  }, []);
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
        ? <span key="skeleton" className="sos-skel-inline" style={{ width }} aria-label="Loading count" />
        : <span key="unknown" aria-label="Count not available yet">–</span>}
  </span>;
}

import React from "react";
import { pathForRoute, useStudioOS } from "../StudioOSContext";
import type { StudioRoute } from "../types";

export const planningAction = "inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--sos-primary)]";
export const planningLinkStyle = { color: "var(--sos-primary)" };
export function isPlainActivation(event: Pick<React.MouseEvent, "button" | "defaultPrevented" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">) {
  return event.button === 0 && !event.defaultPrevented && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

export function PlanningLink({ route, projectId, className, children }: {
  route: StudioRoute;
  projectId?: string;
  className?: string;
  children: React.ReactNode;
}) {
  const { setRoute, openProject } = useStudioOS();
  return <a href={pathForRoute(route, projectId)} className={className || planningAction}
    style={className ? undefined : planningLinkStyle}
    onClick={(event) => {
      if (!isPlainActivation(event)) return;
      event.preventDefault();
      if (route === "project_detail" && projectId) openProject(projectId);
      else setRoute(route);
    }}>{children}</a>;
}

export function PlanningEmpty({ title, hint, action, compact = false }: {
  title: string;
  hint: string;
  action?: React.ReactNode;
  compact?: boolean;
}) {
  return <div className={compact ? "space-y-1" : "sos-card min-h-40 p-5 sm:p-8 grid place-content-center text-center"}>
    <div role="status">
      <p className="text-sm font-semibold" style={{ color: "var(--sos-text-1)" }}>{title}</p>
      <p className="mt-1 text-sm" style={{ color: "var(--sos-text-2)" }}>{hint}</p>
    </div>
    {action && <div className={compact ? "" : "mt-2"}>{action}</div>}
  </div>;
}

export function PlanningRowsSkeleton({ label, cards = false, rows = 4 }: { label: string; cards?: boolean; rows?: number }) {
  return <div role="status" className={cards ? "grid gap-4 md:grid-cols-2 xl:grid-cols-3" : "sos-card overflow-hidden"}>
    <span className="sr-only">Loading {label}…</span>
    {Array.from({ length: rows }, (_, i) => (
      <div key={i} aria-hidden="true" className={cards ? "sos-card min-h-56 space-y-3 p-4" : "flex min-h-[62px] items-center gap-3 border-b p-3 last:border-b-0"} style={{ borderColor: "var(--sos-border)" }}>
        <span className={cards ? "block h-32 w-full rounded-lg" : "block h-3 w-14 shrink-0 rounded"} style={{ background: "var(--sos-surface-2)" }} />
        <span className="block h-3 w-1/2 max-w-60 rounded" style={{ background: "var(--sos-surface-2)" }} />
        <span className={cards ? "block h-3 w-1/3 rounded" : "ml-auto hidden h-3 w-16 rounded sm:block"} style={{ background: "var(--sos-surface-2)" }} />
      </div>
    ))}
  </div>;
}

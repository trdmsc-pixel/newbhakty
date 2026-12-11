import React from "react";
import type { StudioGate } from "../types";

export function PrismProjectProgress({ gates, onOpen }: { gates: StudioGate[]; onOpen: () => void }) {
  if (!gates.length) return null;
  const resolved = (gate: StudioGate) => gate.status === "approved" || gate.status === "skipped";
  const done = gates.filter(resolved).length;
  const current = gates.find(gate => !resolved(gate));
  // Preserve the exact count and current stage; dense series use compact grouped tracks.
  const size = Math.min(gates.length, 18);
  return <section className="sos-card prism-progress" aria-label="Project progress">
    <div className="prism-progress-head"><h2>Progress &amp; planning</h2><strong>{done} / {gates.length} stages resolved</strong></div>
    <div className="prism-progress-meter" role="progressbar" aria-label="Stages resolved" aria-valuenow={done} aria-valuemin={0} aria-valuemax={gates.length}>
      {Array.from({ length: size }, (_, i) => {
        const group = gates.slice(Math.floor(i * gates.length / size), Math.floor((i + 1) * gates.length / size));
        return <i key={i} aria-hidden="true" data-stage-state={group.every(resolved) ? "done" : current && group.includes(current) ? "current" : "next"} />;
      })}
    </div>
    <div className="prism-progress-footer">
      <p className="prism-progress-caption">{current ? <>Next unresolved: <strong>{current.name}</strong></> : "All project stages are resolved."}</p>
      <button type="button" className="sos-jelly sos-jelly-ghost" onClick={onOpen}>View milestones</button>
    </div>
  </section>;
}

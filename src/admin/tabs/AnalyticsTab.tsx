import React, { useEffect, useState } from "react";
import { PageHeader } from "../shell/PageHeader";
import AnalyticsDashboard from "../../components/AnalyticsDashboard";
import { adminAuthHeaders } from "../../lib/adminAuth";
import { FUNNEL_STAGES, funnelSessions, type FunnelEvent } from "./growthMetrics";
import "./growth.css";

export interface AnalyticsTabProps {}
export const AnalyticsTab: React.FC<AnalyticsTabProps> = () => {
  const [days, setDays] = useState(30);
  const [retry, setRetry] = useState(0);
  const [read, setRead] = useState<{ days: number; events?: FunnelEvent[]; error?: string; capped?: boolean }>();
  const [legacy, setLegacy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setRead(undefined);
    (async () => {
      try {
        const response = await fetch(`/api/admin/website-funnel?days=${days}`, { signal: controller.signal, headers: await adminAuthHeaders() });
        const body = await response.json();
        if (!response.ok || !Array.isArray(body.events)) throw Error(body.error || "Analytics unavailable.");
        if (!controller.signal.aborted) setRead({days,events:body.events,capped:body.capped});
      } catch (e) {
        if (!controller.signal.aborted) setRead({days,error: e instanceof Error ? e.message : "Analytics unavailable."});
      }
    })();
    return () => controller.abort();
  }, [days,retry]);
  const current = read?.days===days ? read : undefined;
  const stages = current?.events ? funnelSessions(current.events) : FUNNEL_STAGES.map(s=>({...s,count:0}));
  const base = stages[0].count;
  return <section className="ad-growth">
    <PageHeader eyebrow="GROWTH / MEASUREMENT" title="Analytics funnel" actions={<select className="ad-growth-control" aria-label="Analytics date range" value={days} onChange={e=>setDays(Number(e.target.value))}>{[7,30,90].map(n=><option key={n} value={n}>Last {n} days</option>)}</select>} />
    <p className="text-sm text-[var(--a-text-2)]">Measured sessions follow these steps in order. A brief can still arrive without an observed session, for example if analytics permission is denied, the visitor skips a stage, or uses another tab.</p>
    {!current ? <p role="status">Loading funnel…</p> : current.error ? <div><p role="alert">{current.error}</p><button className="ad-growth-button" onClick={()=>setRetry(n=>n+1)}>Retry</button></div> :
      <>{current.capped && <p role="status">Showing a sample of the latest 1,000 measured events in this period.</p>}
      {base===0 && <p role="status">No measured website sessions in this period. New visits populate this view after rollout and subject to consent.</p>}
      <div className="ad-growth-table"><table><caption className="sr-only">Observed website session funnel</caption>
        <thead><tr><th scope="col">Step</th><th scope="col">Sessions</th><th scope="col">Share of measured visits</th></tr></thead>
        <tbody>{stages.map((s,i)=><tr key={s.key}><td>{i+1}. {s.label}</td><td>{s.count.toLocaleString()}</td><td><div className="flex items-center gap-3"><progress className="ad-growth-meter" aria-label={s.label} value={s.count} max={base||1}/><span>{base ? `${(100*s.count/base).toFixed(1)}%` : "—"}</span></div></td></tr>)}</tbody>
      </table></div></>}
    <details onToggle={e=>{if(e.currentTarget.open)setLegacy(true);}}><summary className="cursor-pointer py-2">Event log, locations and export (legacy)</summary>
      {legacy && <AnalyticsDashboard />}
    </details>
  </section>;
};

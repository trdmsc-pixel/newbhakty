import React, { useEffect, useState } from "react";
import { PageHeader } from "../shell/PageHeader";
import AnalyticsDashboard from "../../components/AnalyticsDashboard";
import { adminAuthHeaders } from "../../lib/adminAuth";
import { FUNNEL_STAGES, PLAY_STAGES, breakdown, funnelSessions, type FunnelEvent } from "./growthMetrics";
import "./growth.css";

export interface AnalyticsTabProps {}
export const AnalyticsTab: React.FC<AnalyticsTabProps> = () => {
  const [path,setPath] = useState("play");
  const [days, setDays] = useState(30);
  const [retry, setRetry] = useState(0);
  const [read, setRead] = useState<{ days: number; events?: FunnelEvent[]; previous?: FunnelEvent[]; error?: string; capped?: boolean }>();
  const [legacy, setLegacy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setRead(undefined);
    (async () => {
      try {
        const headers=await adminAuthHeaders();
        const request=async(period:string)=>{
          const response=await fetch(`/api/admin/website-funnel?days=${days}&period=${period}`,{ signal: controller.signal,headers });
          const body=await response.json();
          if(!response.ok || !Array.isArray(body.events)) throw Error(body.error||"Analytics unavailable.");
          return body;
        };
        const [body,previous]=await Promise.all([request("current"),request("previous").catch(()=>null)]);
        if (!controller.signal.aborted) setRead({days,events:body.events,previous:previous?.events,capped:body.capped||previous?.capped});
      } catch (e) {
        if (!controller.signal.aborted) setRead({days,error: e instanceof Error ? e.message : "Analytics unavailable."});
      }
    })();
    return () => controller.abort();
  }, [days,retry]);
  const current = read?.days===days ? read : undefined;
  const steps = path==="play" ? PLAY_STAGES : FUNNEL_STAGES;
  const stages = funnelSessions(current?.events || [], steps);
  const previous = current?.previous && funnelSessions(current.previous, steps);
  const base = stages[0].count;
  return <section className="ad-growth">
    <PageHeader eyebrow="GROWTH / MEASUREMENT" title="Analytics funnel" actions={<><select className="ad-growth-control" aria-label="Conversion path" value={path} onChange={e=>setPath(e.target.value)}>
      <option value="play">Film → enquiry</option><option value="engaged">All engagement</option>
    </select><select className="ad-growth-control" aria-label="Analytics date range" value={days} onChange={e=>setDays(Number(e.target.value))}>{[7,30,90].map(n=><option key={n} value={n}>Last {n} days</option>)}</select></>} />
    <p className="text-sm text-[var(--a-text-2)]">Measured sessions follow these steps in order. A brief can still arrive without an observed session, for example if analytics permission is denied, the visitor skips a stage, or uses another tab.</p>
    {!current ? <p role="status">Loading funnel…</p> : current.error ? <div><p role="alert">{current.error}</p><button className="ad-growth-button" onClick={()=>setRetry(n=>n+1)}>Retry</button></div> :
      <>{current.capped && <p role="status">Showing a sample of the latest 1,000 measured events per period.</p>}
      {base===0 && <p role="status">No measured website sessions in this period. New visits populate this view after rollout and subject to consent.</p>}
      <div className="ad-growth-table"><table><caption className="sr-only">Observed website session funnel</caption>
        <thead><tr><th scope="col">Step</th><th scope="col">Sessions</th><th scope="col">Previous</th><th scope="col">Conversion</th></tr></thead>
        <tbody>{stages.map((s,i)=><tr key={s.key}><td>{i+1}. {s.label}</td><td>{s.count.toLocaleString()}</td><td>{previous?.[i]?.count ?? "—"}</td><td><div className="flex items-center gap-3"><progress className="ad-growth-meter" aria-label={s.label} value={s.count} max={base||1}/><span>{base ? `${(100*s.count/base).toFixed(1)}%` : "—"}</span></div></td></tr>)}</tbody>
      </table></div>
      <div className="a-breakdown">{(["film","source","device"] as const).map(field=>{
        const rows=breakdown(current.events||[],field);
        return <section key={field}><h3>{{film:"First film played",source:"Visit source",device:"Device"}[field]}</h3>
          {rows.length ? rows.map(({label,count})=><div key={label}><span>{label}</span><strong>{count}</strong></div>) : <p>No measured data</p>}
        </section>;
      })}</div>
      <small>Previous covers the preceding {days} days. Embedded players and earlier engagement records cannot confirm playback.</small></>}
    <details onToggle={e=>{if(e.currentTarget.open)setLegacy(true);}}><summary className="cursor-pointer py-2">Debug · Events, locations and export</summary>
      {legacy && <AnalyticsDashboard />}
    </details>
  </section>;
};

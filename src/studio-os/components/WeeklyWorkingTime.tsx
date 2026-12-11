import React, { useEffect, useMemo, useState } from "react";
import { useStudioOS } from "../StudioOSContext";
import { INITIAL_TIME_ENTRIES } from "../seedData";
import { supabase } from "../../lib/supabase";
import { workingWeek, workingWindow, type WorkingEntry } from "./workingTime";

const SEEDS = new Set(INITIAL_TIME_ENTRIES.map(entry => entry.id));
const PAGE = 500;
const formatHours = (h: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(h);

export function WeeklyWorkingTime() {
  const { timeEntries, supabaseSyncStatus } = useStudioOS();
  const [boundaries, setBoundaries] = useState(() => workingWindow());
  useEffect(() => {
    const t = window.setInterval(() => {
      const next = workingWindow();
      setBoundaries(old => old[0].getTime() === next[0].getTime() ? old : next);
    }, 60_000);
    return () => window.clearInterval(t);
  }, []);
  const first = boundaries[0].toISOString(), end = boundaries[7].toISOString();
  const [reload, setReload] = useState(0);
  const [server, setServer] = useState<{ rows: WorkingEntry[]; status: "loading" | "ok" | "failed"; window: string }>({ rows: [], status: "loading", window: "" });
  const canSync = supabaseSyncStatus === "synced" && !!supabase;
  useEffect(() => {
    if (!canSync || !supabase) return;
    const db = supabase;
    const ac = new AbortController();
    const load = async () => {
      try {
        const rows: WorkingEntry[] = [];
        for (let offset = 0; ; offset += PAGE) {
          const { data, error } = await db.from("studio_time_entries").select("id,started_at,ended_at,kind").is("archived_at", null)
            .lt("started_at", end).gt("ended_at", first).order("started_at").order("id").range(offset, offset + PAGE - 1).abortSignal(ac.signal);
          if (ac.signal.aborted) return;
          if (error || !data) throw error ?? new Error("Time logs unavailable");
          rows.push(...data as WorkingEntry[]);
          if (data.length < PAGE) break;
          if (offset >= 9500) throw new Error("Weekly results exceed the chart limit");
        }
        if (!ac.signal.aborted) setServer({ rows, status: "ok", window: first });
      } catch {
        if (!ac.signal.aborted) setServer(s => ({ rows: s.window === first ? s.rows : [], status: "failed", window: first }));
      }
    };
    void load();
    return () => ac.abort();
  }, [first, end, canSync, reload]);
  const usableServer = server.window === first;
  const { days, totals, sessions, maxHours } = useMemo(() => {
    const merged = new Map<string, WorkingEntry>();
    for (const entry of timeEntries ?? []) if (!SEEDS.has(entry.id)) merged.set(entry.id, entry);
    for (const entry of usableServer ? server.rows : []) if (!SEEDS.has(entry.id)) merged.set(entry.id, entry);
    return workingWeek([...merged.values()], boundaries);
  }, [timeEntries, server.rows, usableServer, boundaries]);
  const loading = canSync && (!usableServer || server.status === "loading");
  const partial = !canSync || (usableServer && server.status === "failed");
  const usable = sessions > 0;
  const x = (i: number) => 12 + i * 112.66;
  const y = (v: number) => 154 - v / maxHours * 143;
  const line = (k: "active" | "pause") => days.map((d, i) => `${i ? "L" : "M"}${x(i)} ${y(d[k])}`).join(" ");
  const axis = [maxHours, maxHours / 2, 0];
  return (
    <section className="sos-card p-6 space-y-4 min-w-0" aria-labelledby="sos-weekly-work-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="sos-weekly-work-title" className="sos-display text-[20px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Weekly Working-Time Analysis</h2>
          <p className="text-[13px]" style={{ color: "var(--sos-text-2)" }}>Completed Focus Timer sessions · last 7 days</p>
        </div>
        {usable && <div className="flex items-center gap-4 text-[13px] font-semibold sos-tabular">
          <span style={{ color: "var(--sos-primary-fill)" }}>{formatHours(totals.active)}h active</span>
          <span style={{ color: "var(--sos-warn-text)" }}>{formatHours(totals.pause)}h pause</span>
        </div>}
      </div>
      {partial && <p role="status" className="text-[12px]" style={{ color: "var(--sos-text-2)" }}>
        {usable ? "Showing available logs. Cloud sync could not be verified." : "Working-time logs could not be verified yet."}
        {canSync && <button type="button" className="ml-2 underline" onClick={() => setReload(n => n+1)}>Retry</button>}
      </p>}
      {!usable ? <div className="grid min-h-[210px] place-items-center text-[13px] text-center" style={{ color: "var(--sos-text-2)" }} role="status">
        {loading ? "Loading weekly working time…" : partial ? "No confirmed logs available." : "No completed Focus Timer sessions in the last 7 days."}
      </div> : (
        <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2">
          <div className="flex flex-col justify-between py-1 text-[11px] tabular-nums" style={{ color: "var(--sos-text-3)" }} aria-hidden="true">
            {axis.map((a, i) => <span key={i}>{formatHours(a)}h</span>)}
          </div>
          <svg className="block w-full h-[215px] overflow-visible" viewBox="0 0 700 165" preserveAspectRatio="none" role="img" aria-label="Daily active and pause hours for the last seven days">
            {axis.map((a, i) => <line key={i} x1="12" x2="688" y1={y(a)} y2={y(a)} stroke="var(--sos-border)" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />)}
            {(["active","pause"] as const).filter(k => totals[k] > 0).map(k => (
              <path key={k} d={line(k)} pathLength="1" className="sos-weekly-line-draw" fill="none" stroke={k==="active"?"var(--sos-primary-fill)":"#F59E0B"} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            ))}
          </svg>
          <div aria-hidden="true" />
          <div className="grid grid-cols-7 pt-2 text-[11px] text-center tabular-nums" style={{ color: "var(--sos-text-3)" }}>
            {days.map(d => <span key={d.key} title={`${d.label}: ${formatHours(d.active)}h active · ${formatHours(d.pause)}h pause`}>{d.label}</span>)}
          </div>
          <table className="sr-only"><caption>Daily working time</caption><thead><tr><th>Day</th><th>Active hours</th><th>Pause hours</th></tr></thead>
            <tbody>{days.map(d => <tr key={d.key}><th>{d.label}</th><td>{formatHours(d.active)}</td><td>{formatHours(d.pause)}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}

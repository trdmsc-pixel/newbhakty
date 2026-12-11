export type WorkingEntry = { id: string; started_at?: string | null; ended_at?: string | null; kind?: string };
export type WorkingBucket = { key: string; label: string; active: number; pause: number };
const hour = 3_600_000;

/** Civil days in the viewer's timezone, including real lengths on DST changes. */
export function workingWindow(now = new Date()) {
  return Array.from({ length: 8 }, (_, i) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + i - 6));
}

export function workingWeek(entries: WorkingEntry[], boundaries: Date[]) {
  const f = new Intl.DateTimeFormat(undefined, { weekday: "short" });
  const days: WorkingBucket[] = boundaries.slice(0, -1).map(d => ({ key: d.toISOString(), label: f.format(d), active: 0, pause: 0 }));
  let sessions = 0;
  const seen = new Set<string>();
  for (const row of entries) {
    if (!row.id || seen.has(row.id) || !row.started_at || !row.ended_at) continue;
    const a = Date.parse(row.started_at), b = Date.parse(row.ended_at);
    if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) continue;
    const k = row.kind === "pause" ? "pause" : row.kind === "active" ? "active" : null;
    if (!k) continue;
    seen.add(row.id);
    let counted = false;
    days.forEach((d, i) => {
      const span = Math.min(b, boundaries[i + 1].getTime()) - Math.max(a, boundaries[i].getTime());
      if (span > 0) { d[k] += span / hour; counted = true; }
    });
    if (counted) sessions++;
  }
  const totals = days.reduce((t, d) => ({active: t.active + d.active, pause: t.pause + d.pause}), {active: 0, pause: 0});
  return { days, totals, sessions, maxHours: Math.max(1, Math.ceil(Math.max(...days.flatMap(d => [d.active, d.pause])))) };
}

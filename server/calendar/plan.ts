/** What stands in Google Calendar for each task, date and meeting, and what a change made in Google means here. Only thinking, no asking. */
import crypto from "node:crypto";
import type { Ev, Settings } from "./google.js";

export type Kind = "task" | "deadline" | "promise" | "gate" | "meeting";
export interface Link { id: string; kind: Kind; ref_id: string; event_id: string; hash: string | null; sent: string | null; slot_from: string | null; slot_to: string | null; state: "on" | "off" }
export interface Wanted { kind: Kind; ref: string; body: any }
const HOUR = 36e5, DAY = 24 * HOUR;
export const hashOf = (v: unknown) => crypto.createHash("sha1").update(JSON.stringify(v)).digest("hex");
/** The same thing always has the same event, so nothing is ever put in twice. Google allows 0-9 and a-v here. */
export const eventId = (kind: Kind, ref: string) => `sos${crypto.createHash("sha1").update(`${kind}:${ref}`).digest("hex")}`;

export const dayIn = (iso: string | Date, zone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
/** A clock time on a day, in a time zone, as a moment. */
export function moment(day: string, clock: string, zone: string): Date {
  const guess = Date.parse(`${day}T${clock}:00Z`), seen = (t: number) => { const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(t).map((x) => [x.type, x.value])); return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`); };
  const first = guess - (seen(guess) - guess);
  return new Date(first - (seen(first) - guess));
}
export const clockIn = (iso: string, zone: string) => new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
/** The parts of an event a person can change, as one line to compare. */
export const lineOf = (e: any) => { const at = (x: any) => (x?.date ? x.date : x?.dateTime ? String(Date.parse(x.dateTime)) : ""); return `${at(e?.start)}|${at(e?.end)}|${String(e?.summary || "").trim()}`; };

const allDay = (day: string) => ({ start: { date: day }, end: { date: addDays(day, 1) } });
const mark = (kind: Kind, ref: string) => ({ extendedProperties: { private: { sos: kind, ref } } });
/** The day a task stands on: the day it is planned for, or else the day it is due. */
export const taskDay = (t: any, zone: string): string | null => t.do_date || (t.due_date ? dayIn(t.due_date, zone) : null);

export interface World { tasks: any[]; projects: any[]; clients: any[]; gates: any[]; meetings: any[]; links: Link[]; seen: Ev[]; zone: string; settings: Settings; origin: string; now: number }
export function wanted(w: World): Wanted[] {
  const out: Wanted[] = [], { settings: s, zone, origin } = w, today = dayIn(new Date(w.now), zone), first = addDays(today, -14), last = addDays(today, 365);
  const project = new Map(w.projects.map((p) => [p.id, p])), client = new Map(w.clients.map((c) => [c.id, c])), link = new Map(w.links.map((l) => [`${l.kind}:${l.ref_id}`, l]));
  const secret = (p: any) => s.hide && Boolean(p?.is_confidential || client.get(p?.client_id)?.is_confidential), within = (d: string | null | undefined): d is string => Boolean(d && d >= first && d <= last);
  if (s.tasks) for (const t of w.tasks) {
    const day = taskDay(t, zone), l = link.get(`task:${t.id}`), p = project.get(t.project_id), done = t.status === "done";
    if (t.archived_at || !within(day) || (done && !l)) continue;
    const slot = l?.slot_from && l.slot_to ? { from: moment(day, clockIn(l.slot_from, zone), zone), long: Date.parse(l.slot_to) - Date.parse(l.slot_from) } : null, hidden = secret(p);
    const when = slot ? { start: { dateTime: slot.from.toISOString(), timeZone: zone }, end: { dateTime: new Date(slot.from.getTime() + slot.long).toISOString(), timeZone: zone } } : allDay(day);
    out.push({ kind: "task", ref: t.id, body: { summary: `${done ? "✓ " : ""}${hidden ? t.key : t.title}`, description: [hidden ? "" : `${t.key}${p ? `, ${p.title}` : ""}`, `${origin}/studio-os/table`].filter(Boolean).join("\n"), ...when, transparency: slot && !done ? "opaque" : "transparent", reminders: slot && !done ? { useDefault: false, overrides: [{ method: "popup", minutes: 10 }] } : { useDefault: false }, ...mark("task", t.id) } });
  }
  if (s.dates) {
    const open = (p: any) => p && !p.archived_at && !["delivered", "paid", "lost", "parked"].includes(p.status);
    const put = (kind: Kind, ref: string, p: any, day: string, name: string, color: string) => out.push({ kind, ref, body: { summary: `${p.code} ${name}`, description: [secret(p) ? "" : p.title, `${origin}/studio-os/projects`].filter(Boolean).join("\n"), ...allDay(day), transparency: "transparent", colorId: color, reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 15 * 60 }] }, ...mark(kind, ref) } });
    for (const p of w.projects) if (open(p)) { if (within(p.hard_deadline)) put("deadline", p.id, p, p.hard_deadline, "deadline", "11"); if (within(p.promised_date) && p.promised_date !== p.hard_deadline) put("promise", p.id, p, p.promised_date, "promised delivery", "6"); }
    for (const g of w.gates) { const p = project.get(g.project_id); if (open(p) && !g.archived_at && g.status !== "approved" && within(g.due_date)) put("gate", g.id, p, g.due_date, secret(p) ? "stage due" : `${g.name} due`, "9"); }
  }
  if (s.meetings) for (const m of w.meetings) {
    if (m.state !== "booked" || !m.starts_at || Date.parse(m.ends_at || m.starts_at) < w.now - DAY || inGoogle(m, w.seen)) continue;
    const end = m.ends_at || new Date(Date.parse(m.starts_at) + HOUR / 2).toISOString(), d = dayIn(m.starts_at, zone);
    out.push({ kind: "meeting", ref: m.id, body: { summary: m.hidden && s.hide ? "Meeting" : m.title || "Meeting", description: [m.hidden && s.hide ? "" : m.who || "", m.link || "", "From your mail"].filter(Boolean).join("\n"), ...(m.place ? { location: m.place } : {}), ...(m.all_day ? { start: { date: d }, end: { date: addDays(dayIn(new Date(Date.parse(end) - 1), zone), 1) } } : { start: { dateTime: new Date(m.starts_at).toISOString(), timeZone: zone }, end: { dateTime: new Date(end).toISOString(), timeZone: zone } }), reminders: { useDefault: false }, ...mark("meeting", m.id) } });
  }
  return out;
}
const words = (s: string | null | undefined) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Is this meeting in the owner's own calendar already? Then it is not put in a second time. */
export const inGoogle = (m: any, seen: Ev[]) => seen.some((e) => (m.uid && e.uid === m.uid && Math.abs(Date.parse(e.from) - Date.parse(m.starts_at)) < 12 * HOUR) || (Math.abs(Date.parse(e.from) - Date.parse(m.starts_at)) < 60e3 && ((m.link && e.link === m.link) || words(e.title) === words(m.title))));

export interface TaskNews { patch: Record<string, any>; slot?: { from: string; to: string } | null }
/** The owner moved, renamed or ticked a task in Google. `before` is what we last wrote there. */
export function taskNews(t: any, e: any, before: string | null, zone: string, hidden: boolean): TaskNews | null {
  if (!before || lineOf(e) === before) return null;
  const [from, to, ...rest] = before.split("|"), old = rest.join("|"), now = lineOf(e), [nf, nt] = now.split("|"), patch: Record<string, any> = {};
  const out: TaskNews = { patch };
  if (nf !== from || nt !== to) {
    const day = e.start?.date || dayIn(e.start.dateTime, zone);
    if (day !== taskDay(t, zone)) {
      // One date written twice moves as one. A day a client can see or was promised never moves with a drag in Google.
      const due = t.due_date ? dayIn(t.due_date, zone) : null, free = !t.portal_visible && t.type !== "promise";
      if (t.do_date || !due || !free) patch.do_date = day;
      if (due && free && (!t.do_date || t.do_date === due)) patch.due_date = moment(day, clockIn(t.due_date, zone), zone).toISOString();
    }
    out.slot = e.start?.date ? null : { from: new Date(e.start.dateTime).toISOString(), to: new Date(e.end.dateTime).toISOString() };
  }
  const said = String(e.summary || "").trim(), ticked = /^(?:✓|✔|✅|\[x\]|done:)\s*/iu, bare = said.replace(ticked, "").trim(), was = old.replace(ticked, "").trim();
  if (bare && bare !== was && !hidden) patch.title = bare.slice(0, 200);
  if (ticked.test(said) !== ticked.test(old)) patch.status = ticked.test(said) ? "done" : "todo";
  return out;
}

/** Did the day, name or tick of this task change here since we last wrote to Google? */
export function movedHere(t: any, before: string, zone: string, hidden: boolean): boolean {
  const [from, , ...rest] = before.split("|"), said = rest.join("|"), day = /^\d{4}-/.test(from) ? from : dayIn(new Date(Number(from)), zone);
  return day !== taskDay(t, zone) || said !== `${t.status === "done" ? "✓ " : ""}${hidden ? t.key : String(t.title).trim()}`;
}

export interface Fit { id: string; key: string; title: string; from: string; to: string }
/** Puts the day's tasks into the free gaps between meetings: most pressing first, in quarter hours, with ten minutes to breathe around a meeting. */
export function fitDay(tasks: { id: string; key: string; title: string; hours: number }[], busy: { from: number; to: number }[], opens: number, closes: number): { fits: Fit[]; left: { id: string; key: string; title: string }[] } {
  const Q = 15 * 60e3, taken = busy.map((b) => ({ from: b.from - 10 * 60e3, to: b.to + 10 * 60e3 })), fits: Fit[] = [], left: { id: string; key: string; title: string }[] = [];
  for (const t of tasks) {
    const long = Math.max(Q, Math.min(4 * HOUR, Math.round((t.hours || 1) * 4) * Q));
    let at = Math.ceil(opens / Q) * Q, hit;
    while (at + long <= closes && (hit = taken.find((b) => b.from < at + long && b.to > at))) at = Math.ceil(hit.to / Q) * Q;
    if (at + long > closes) { left.push({ id: t.id, key: t.key, title: t.title }); continue; }
    taken.push({ from: at, to: at + long }); fits.push({ id: t.id, key: t.key, title: t.title, from: new Date(at).toISOString(), to: new Date(at + long).toISOString() });
  }
  return { fits: fits.sort((a, b) => a.from.localeCompare(b.from)), left };
}

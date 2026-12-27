/** Google Calendar in the app: one copy for Today and Settings, looked at once a minute while Studio OS is in front. */
import { useSyncExternalStore } from "react";
import { studioApi } from "../api";
import type { SmartMail } from "./agenda";

export interface GEvent { id: string; cal: string; uid: string; title: string; from: string; to: string; all_day: boolean; place: string; link: string; url: string; busy: boolean; answer: string }
export interface CalSettings { tasks: boolean; dates: boolean; meetings: boolean; hide: boolean }
export interface Calendar {
  connected: boolean; configured: boolean; email?: string; needs_reconnect?: boolean; error?: string | null; turn_on?: { project: string; url: string } | null; synced_at?: string | null; settings: CalSettings; calendars: { id: string; name: string; color: string; primary: boolean; on: boolean }[];
  events: GEvent[]; slots: { id: string; from: string; to: string }[]; counts: Record<string, number>; ready: boolean;
}
const BASE = "/api/studio-os/calendar";
let now: Calendar = { connected: false, configured: true, settings: { tasks: true, dates: true, meetings: true, hide: true }, calendars: [], events: [], slots: [], counts: {}, ready: false }, timer = 0, turn = 0;
const ears = new Set<() => void>();
const keep = (r: any) => { if (r && "connected" in r) { now = { ...r, ready: true }; ears.forEach((f) => f()); } return r; };
export async function loadCalendar() {
  clearTimeout(timer); const mine = ++turn;
  if (!document.hidden) try { const r = await studioApi(BASE); if (mine === turn) keep(r); } catch { /* the next look */ }
  if (mine === turn && ears.size) timer = window.setTimeout(loadCalendar, 60_000);
}
const back = () => { if (!document.hidden) void loadCalendar(); };
const subscribe = (f: () => void) => { ears.add(f); if (ears.size === 1) { document.addEventListener("visibilitychange", back); void loadCalendar(); } return () => { ears.delete(f); if (!ears.size) { clearTimeout(timer); document.removeEventListener("visibilitychange", back); } }; };
const never = () => () => {};
export const useCalendar = (on = true) => useSyncExternalStore(on ? subscribe : never, () => now, () => now);
const send = (path: string, body: unknown = {}) => studioApi(`${BASE}/${path}`, { body }).then((r) => { turn++; clearTimeout(timer); if (ears.size) timer = window.setTimeout(loadCalendar, 8_000); return keep(r); });
export const connectCalendar = async () => { const { url } = await studioApi<{ url: string }>(`${BASE}/auth-url`); window.location.href = url; };
export const syncNow = () => send("sync");
export const saveCalendar = (b: { settings?: Partial<CalSettings>; calendars?: Record<string, boolean> }) => send("settings", b);
export const disconnectCalendar = () => send("disconnect");
export const addEvent = (b: { title: string; from: string; minutes: number; place?: string; meet?: boolean }) => send("event", b) as Promise<{ link: string; url: string }>;
export interface Fit { id: string; key: string; title: string; from: string; to: string }
export const planDay = () => studioApi<{ fits: Fit[]; left: { id: string; key: string; title: string }[]; closed: boolean }>(`${BASE}/plan`, { body: {} });
export const setSlots = (slots: { id: string; from: string | null; to: string | null }[]) => send("slots", { slots });

const words = (s: string | null) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Google's events next to the meetings found in mail, each only once. An all-day event starts at midnight here. */
export function withGoogle(mail: SmartMail[], events: GEvent[]): (SmartMail & { google?: string })[] {
  const same = (m: SmartMail, e: GEvent) => m.starts_at && Math.abs(Date.parse(m.starts_at) - Date.parse(e.from)) < 60e3 && ((m.link && m.link === e.link) || words(m.title) === words(e.title)), t = Date.now();
  const more = events.filter((e) => Date.parse(e.to) > t - 864e5 && !mail.some((m) => same(m, e))).map((e) => ({
    id: `g-${e.id}`, account: "", thread_id: "", subject: null, who: null, who_email: null, project_id: null, hidden: false, summary: null, urgent: false, why: null, reply: false, state: "booked" as const, title: e.title,
    starts_at: e.all_day ? new Date(`${e.from}T00:00`).toISOString() : e.from, ends_at: e.all_day ? new Date(`${e.to}T00:00`).toISOString() : e.to, all_day: e.all_day, place: e.place || null, link: e.link || null, note: null, source: null, repeats: null, remind: 0, seen_at: null, done_at: null, message_at: null, upcoming: Date.parse(e.to) > t, pressing: false, google: e.url || "https://calendar.google.com",
  }));
  return [...mail, ...more].sort((a, b) => String(a.starts_at || "9").localeCompare(String(b.starts_at || "9")));
}
/** Two timed things at once, later today or tomorrow. */
export function clashes(list: SmartMail[], at = Date.now()): [SmartMail, SmartMail][] {
  const l = list.filter((m) => m.starts_at && m.ends_at && !m.all_day && m.state === "booked" && Date.parse(m.ends_at) > at && Date.parse(m.starts_at) < at + 36 * 36e5), out: [SmartMail, SmartMail][] = [];
  l.forEach((a, i) => l.slice(i + 1).forEach((b) => { if (Date.parse(a.starts_at!) < Date.parse(b.ends_at!) && Date.parse(b.starts_at!) < Date.parse(a.ends_at!)) out.push([a, b]); }));
  return out;
}

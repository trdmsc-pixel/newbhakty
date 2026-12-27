/** Meetings and urgent mail, for Today and Mail. One look for the whole app, from our own table, once a minute while Studio OS is in front. */
import { useSyncExternalStore } from "react";
import { studioApi } from "../api";

export interface SmartMail { /** Its page in Google Calendar, when it came from there. */ google?: string;
  id: string; account: string; thread_id: string; subject: string | null; who: string | null; who_email: string | null; project_id: string | null; hidden: boolean; summary: string | null;
  urgent: boolean; why: string | null; reply: boolean; state: "booked" | "asked" | "off" | "cancelled" | null; title: string | null; starts_at: string | null; ends_at: string | null; all_day: boolean;
  place: string | null; link: string | null; note: string | null; source: "invite" | "ai" | "owner" | null; repeats: string | null; remind: number; seen_at: string | null; done_at: string | null; message_at: string | null; upcoming: boolean; pressing: boolean;
}
export interface Agenda { meetings: SmartMail[]; urgent: SmartMail[]; replies: number; ready: boolean }
const BASE = "/api/studio-os/mail";
let now: Agenda = { meetings: [], urgent: [], replies: 0, ready: false }, timer = 0, turn = 0;
const ears = new Set<() => void>();
export async function loadAgenda() {
  clearTimeout(timer);
  const mine = ++turn;
  if (!document.hidden) try { const r = await studioApi<Omit<Agenda, "ready">>(`${BASE}/agenda`); if (mine === turn) { now = { ...r, ready: true }; ears.forEach((f) => f()); } } catch { /* the next look */ }
  if (mine === turn && ears.size) timer = window.setTimeout(loadAgenda, 60_000);
}
const back = () => { if (!document.hidden) void loadAgenda(); };
const subscribe = (f: () => void) => { ears.add(f); if (ears.size === 1) { document.addEventListener("visibilitychange", back); void loadAgenda(); } return () => { ears.delete(f); if (!ears.size) { clearTimeout(timer); document.removeEventListener("visibilitychange", back); } }; };
export const useAgenda = () => useSyncExternalStore(subscribe, () => now, () => now);

const after = async (r: { smart: SmartMail | null }) => { await loadAgenda(); return r.smart; };
export const smartAct = (id: string, action: "confirm" | "dismiss" | "restore" | "done" | "undone", was?: string) => studioApi<{ smart: SmartMail }>(`${BASE}/smart/act`, { body: { id, action, was } }).then(after);
export const smartLook = (account: string, thread_id: string) => studioApi<{ smart: SmartMail | null }>(`${BASE}/smart/look`, { body: { account, thread_id } }).then(after);
export interface Plan { title: string; starts_at: string; minutes: number; place: string; remind: number }
export const smartPlan = (account: string, thread_id: string, p: Plan, more: { subject?: string; who?: string } = {}) => studioApi<{ smart: SmartMail }>(`${BASE}/smart/meeting`, { body: { account, thread_id, ...p, ...more } }).then(after);

/* ---------- opening one conversation from anywhere ---------- */
export interface MailAt { account: string; thread_id: string }
const read = (url: string): MailAt | null => { try { const u = new URL(url, window.location.origin); if (!/\/studio-os\/mail\/?$/.test(u.pathname)) return null; const [account, thread_id] = (u.searchParams.get("open") || "").split("|"); return account && thread_id ? { account, thread_id } : null; } catch { return null; } };
// Read as soon as the app loads: the address is tidied a moment later.
let wanted: MailAt | null = typeof window === "undefined" ? null : read(window.location.href);
export const takeWanted = () => { const w = wanted; wanted = null; return w; };
export function openMail(at: MailAt) { wanted = at; window.dispatchEvent(new CustomEvent("sos:route", { detail: "mail" })); window.dispatchEvent(new Event("sos:mail-open")); }
/** true when the link of a notification names an email. */
export function openMailUrl(url: string): boolean { const at = read(url); if (at) openMail(at); return Boolean(at); }

/* ---------- words ---------- */
const day0 = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
export const clockOf = (iso: string | Date) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).toLowerCase();
export const dayOf = (iso: string, at = new Date()) => { const d = new Date(iso), n = Math.round((day0(d) - day0(at)) / 864e5); return n === 0 ? "Today" : n === 1 ? "Tomorrow" : d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }); };
export const whenText = (m: Pick<SmartMail, "starts_at" | "all_day">) => (m.starts_at ? `${dayOf(m.starts_at)}${m.all_day ? "" : `, ${clockOf(m.starts_at)}`}` : "No time yet");
/** "in 25 min", "now", "in 3 h": only for the same day. */
export function untilText(m: Pick<SmartMail, "starts_at" | "ends_at" | "all_day">, at = Date.now()): string {
  if (!m.starts_at || m.all_day) return "";
  const left = Math.round((Date.parse(m.starts_at) - at) / 60e3);
  if (left <= 0) return Date.parse(m.ends_at || m.starts_at) > at ? "Now" : "";
  return left < 60 ? `in ${left} min` : left < 12 * 60 ? `in ${Math.floor(left / 60)} h${left % 60 ? ` ${left % 60} min` : ""}` : "";
}
const stamp = (iso: string, day: boolean) => (day ? new Date(Date.parse(iso) + 12 * 36e5).toISOString().slice(0, 10).replace(/-/g, "") : new Date(iso).toISOString().replace(/[-:]|\.\d{3}/g, ""));
/** Google Calendar's own page, filled in. Nothing is saved there until the owner presses Save. */
export const calendarUrl = (m: SmartMail) => m.starts_at ? `https://calendar.google.com/calendar/render?${new URLSearchParams({ action: "TEMPLATE", text: m.title || "Meeting", dates: `${stamp(m.starts_at, m.all_day)}/${stamp(m.ends_at || m.starts_at, m.all_day)}`, location: m.link || m.place || "", details: m.who ? `With ${m.who}` : "" })}` : "";

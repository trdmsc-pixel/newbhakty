/** Times to choose from for "Send later" and "Snooze", in the person's own time zone. */
import { studioApi } from "../api";

export interface LaterTime { label: string; at: Date }
export interface LaterRow { id: string; kind: "send" | "snooze"; due_at: string; draft_id?: string | null }

const on = (base: Date, days: number, h: number) => new Date(base.getFullYear(), base.getMonth(), base.getDate() + days, h, 0, 0, 0);
export function laterTimes(now = new Date()): LaterTime[] {
  const out: LaterTime[] = [], toMonday = (8 - now.getDay()) % 7 || 7;
  if (now.getHours() < 16) out.push({ label: "This evening", at: on(now, 0, 18) });
  else if (now.getHours() < 21) out.push({ label: "In 2 hours", at: new Date(now.getTime() + 2 * 36e5) });
  // After midnight, "tomorrow morning" would be more than a day away: offer the morning that is coming.
  if (now.getHours() < 5) out.unshift({ label: "This morning", at: on(now, 0, 9) });
  out.push({ label: "Tomorrow morning", at: on(now, 1, 9) });
  if (toMonday > 1) out.push({ label: "Monday morning", at: on(now, toMonday, 9) });
  if (toMonday < 7) out.push({ label: "In a week", at: on(now, 7, 9) });
  return out;
}
export function laterText(when: string | Date, now = new Date()): string {
  const d = typeof when === "string" ? new Date(when) : when, days = Math.round((on(d, 0, 0).getTime() - on(now, 0, 0).getTime()) / 864e5);
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).toLowerCase();
  const day = days === 0 ? "today" : days === 1 ? "tomorrow" : d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
  return `${day}, ${time}`;
}
/** The value a date-and-time field understands, in local time. */
export const fieldValue = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
export const cancelLater = (ids: string[]) => studioApi<{ cancelled: number }>("/api/studio-os/mail/later-cancel", { body: { ids } });

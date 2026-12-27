/** Meeting reminders: once at the chosen time before, once ten minutes before. Runs every minute inside the database, so nothing is told twice. */
import { ownerMember } from "../mysql/hooks.js";
import type { Tx } from "../mysql/store.js";
import { nextTime } from "./mailDates.js";

const T = "studio_mail_smart", MIN = 60e3;
const DUE = `state IN ('booked','asked') AND all_day=0 AND starts_at > UTC_TIMESTAMP(6) - INTERVAL 2 MINUTE AND ((told_soon=0 AND starts_at <= UTC_TIMESTAMP(6) + INTERVAL 10 MINUTE) OR (told_first=0 AND starts_at <= UTC_TIMESTAMP(6) + INTERVAL remind MINUTE))`;
const OVER = `state='booked' AND repeats IS NOT NULL AND ends_at < UTC_TIMESTAMP(6)`;
const there = (tx: Tx) => tx.has("SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='studio_mail_smart'");
export const remindersWait = async (tx: Tx) => (await there(tx)) && tx.has(`SELECT 1 FROM ${T} WHERE (${DUE}) OR (${OVER})`);
export const inWords = (ms: number) => { const m = Math.round(ms / MIN); return m <= 1 ? "now" : m < 55 ? `in ${m} minutes` : m < 90 ? "in 1 hour" : m < 60 * 20 ? `in ${Math.round(m / 60)} hours` : "tomorrow"; };

export async function reminders(tx: Tx): Promise<void> {
  if (!(await there(tx))) return;
  const now = Date.now(), zone = (await tx.one("SELECT timezone z FROM studio_settings WHERE archived_at IS NULL LIMIT 1"))?.z || "Asia/Kolkata";
  for (const r of await tx.rows(T, `WHERE ${OVER} LIMIT 50 FOR UPDATE`)) {
    const next = nextTime(r.starts_at, r.repeats, r.zone || zone, Date.parse(r.ends_at));
    await tx.change(T, r, next ? { starts_at: next, ends_at: new Date(Date.parse(next) + Date.parse(r.ends_at) - Date.parse(r.starts_at)).toISOString(), told_first: false, told_soon: false, updated_at: tx.now } : { repeats: null, updated_at: tx.now });
  }
  for (const r of await tx.rows(T, `WHERE ${DUE} ORDER BY starts_at LIMIT 20 FOR UPDATE`)) {
    const left = Date.parse(r.starts_at) - now, soon = left <= 10 * MIN + 5e3;
    await tx.change(T, r, { told_first: true, ...(soon ? { told_soon: true } : {}), updated_at: tx.now });
    const at = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" }).format(Date.parse(r.starts_at)).toLowerCase(), member_id = await ownerMember(tx);
    if (member_id) await tx.insert("studio_notifications", {
      member_id, kind: "meeting_soon", title: `Meeting ${inWords(left)}${r.hidden ? "" : `: ${r.title}`}`.slice(0, 200), body: [r.hidden ? "Open Mail to see it" : r.who, at, r.state === "asked" ? "not confirmed yet" : ""].filter(Boolean).join(", "),
      url: `/studio-os/mail?open=${encodeURIComponent(`${r.account}|${r.thread_id}`)}`,
    });
  }
}

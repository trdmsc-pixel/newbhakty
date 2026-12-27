/** What Studio OS found in an open email: the meeting with its time, or why it is urgent. The owner decides; nothing is ever sent from here. */
import React, { useEffect, useState } from "react";
import { CalendarClock, CalendarPlus, Check, CircleAlert, Loader2, Sparkles, Video } from "lucide-react";
import { ThemedSelect } from "../../components/ThemedSelect";
import { useCalendar } from "../today/calendar";
import { calendarUrl, clockOf, dayOf, smartAct, smartLook, smartPlan, untilText, whenText, type SmartMail } from "../today/agenda";
import { fieldValue } from "./mailLater";

type Row = { account: string; thread_id: string; subject: string; from_name: string; smart?: SmartMail | null };
type Toast = (t: string, tone?: "success" | "info" | "warn", action?: { label: string; onClick: () => void }) => void;
const REMIND: [number, string][] = [[10, "10 minutes before"], [30, "30 minutes before"], [60, "1 hour before"], [180, "3 hours before"], [1440, "1 day before"]];
const LONG = [15, 30, 45, 60, 90, 120, 180];
const zone = () => new Intl.DateTimeFormat("en", { timeZoneName: "long" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value || "";
/** Fills the reply box below. It goes out only when the owner presses Send. */
const fill = (text: string) => window.dispatchEvent(new CustomEvent("sos-mail-fill", { detail: text }));

export function smartBadge(s: SmartMail | null | undefined, unread: boolean): { text: string; loud: boolean; kind: "meeting" | "urgent" } | null {
  if (!s) return null;
  if (s.upcoming) return { kind: "meeting", loud: unread || (!s.seen_at && !s.done_at), text: s.starts_at ? `${s.state === "asked" ? "Asks to meet" : "Meeting"} ${dayOf(s.starts_at).replace(/^T/, "t")}${s.all_day ? "" : `, ${clockOf(s.starts_at)}`}` : "Asks to meet" };
  return s.pressing ? { kind: "urgent", loud: true, text: "Urgent" } : null;
}

export const MailSmart: React.FC<{ row: Row; planning: boolean; setPlanning: (on: boolean) => void; onChange: (s: SmartMail | null) => void; toast: Toast }> = ({ row, planning, setPlanning, onChange, toast }) => {
  const s = row.smart || null, [busy, setBusy] = useState(""), [, tick] = useState(0);
  const cal = useCalendar();
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 30_000); return () => clearInterval(t); }, []);
  const run = async (name: string, f: () => Promise<SmartMail | null>, said?: string | ((s: SmartMail | null) => string), undo?: () => Promise<SmartMail | null>) => {
    setBusy(name);
    try { const r = await f(); onChange(r); const text = typeof said === "function" ? said(r) : said; if (text) toast(text, "info", undo ? { label: "Undo", onClick: () => void undo().then(onChange, () => toast("Could not undo", "warn")) } : undefined); }
    catch (e: any) { toast(e?.message || "That did not work", "warn"); } finally { setBusy(""); }
  };
  const meeting = s?.upcoming ? s : null, urgent = Boolean(s?.pressing), off = s?.state === "cancelled" && s.starts_at && Date.parse(s.starts_at) > Date.now();
  if (planning) return <PlanForm row={row} busy={busy === "plan"} onClose={() => setPlanning(false)} onSave={(p) => void run("plan", () => smartPlan(row.account, row.thread_id, p, { subject: row.subject, who: row.from_name }).then((r) => { setPlanning(false); return r; }), (r) => `In your day: ${r ? whenText(r) : ""}. You will be reminded`)} />;
  if (!meeting && !urgent && !off) return (
    <div className="ms-line">
      {s?.summary && <p>{s.summary}</p>}
      <button type="button" disabled={Boolean(busy)} onClick={() => void run("look", () => smartLook(row.account, row.thread_id), (r) => (r?.upcoming ? "Found a meeting" : r?.urgent ? "This one is urgent" : r?.summary ? "No meeting and nothing urgent in here" : "Nothing found"))}>{busy === "look" ? <Loader2 className="animate-spin" /> : <Sparkles aria-hidden />}{s?.summary ? "Check again" : "Check with AI"}</button>
      <button type="button" onClick={() => setPlanning(true)}><CalendarPlus aria-hidden />Schedule a meeting</button>
    </div>
  );
  const sure = meeting?.state === "booked", when = meeting?.starts_at ? `${dayOf(meeting.starts_at)}${meeting.all_day ? "" : ` at ${clockOf(meeting.starts_at)}`}` : "";
  const exact = meeting?.starts_at ? `${new Date(meeting.starts_at).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}${meeting.all_day ? "" : ` at ${clockOf(meeting.starts_at)} (${zone()})`}` : "", first = (row.smart?.who || row.from_name || "").split(/\s+/)[0];
  return (
    <section className="ms" data-kind={meeting ? "meeting" : off ? "off" : "urgent"} aria-label={meeting ? "Meeting in this email" : "Urgent email"}>
      <span className="ms-mark" aria-hidden>{meeting ? <CalendarClock /> : <CircleAlert />}</span>
      <div>
        <h3>{meeting ? (when || "They ask to meet") : off ? "Meeting called off" : "Urgent"}{meeting && <small>{sure ? untilText(meeting) : "Not confirmed"}</small>}</h3>
        <p>{meeting ? [meeting.title, meeting.place].filter(Boolean).join(", ") : off ? s!.title : s!.why || s!.summary}</p>
        {(meeting?.note || (meeting && s?.summary)) && <p className="ms-more">{meeting.note || s!.summary}</p>}
        {sure && <p className="ms-more">Reminder {REMIND.find(([n]) => n === meeting!.remind)?.[1] || "1 hour before"}{meeting!.remind > 10 ? ", and again 10 minutes before" : ""}{meeting!.repeats ? ". It repeats, the next one follows by itself" : ""}</p>}
        <div className="ms-do">
          {meeting?.link && <a data-main href={meeting.link} target="_blank" rel="noopener noreferrer"><Video aria-hidden />Join</a>}
          {meeting && !sure && meeting.starts_at && <button type="button" data-main disabled={Boolean(busy)} onClick={() => void run("confirm", () => smartAct(meeting.id, "confirm"), "In your day, with reminders")}><Check aria-hidden />Put in my day</button>}
          {meeting && <button type="button" onClick={() => setPlanning(true)}>{meeting.starts_at ? "Change time" : "Choose a time"}</button>}
          {meeting?.starts_at && <button type="button" onClick={() => fill(`Hi ${first},\n\n${exact} works for me. See you then.`)}>Reply to confirm</button>}
          {meeting && <button type="button" onClick={() => fill(`Hi ${first},\n\n${meeting.starts_at ? `${exact} does not work for me. ` : ""}Could we do `)}>Suggest another time</button>}
          {meeting?.starts_at && (cal.connected && cal.settings.meetings && sure ? <span className="ms-more">Goes to Google Calendar by itself</span> : <a href={calendarUrl(meeting)} target="_blank" rel="noopener noreferrer">Add to Google Calendar</a>)}
          {!meeting && !off && <button type="button" data-main disabled={Boolean(busy)} onClick={() => void run("done", () => smartAct(s!.id, "done"), "Marked as done", () => smartAct(s!.id, "undone"))}><Check aria-hidden />Done</button>}
          {!meeting && <button type="button" onClick={() => setPlanning(true)}>Schedule a meeting</button>}
          {meeting && <button type="button" disabled={Boolean(busy)} onClick={() => void run("off", () => smartAct(meeting.id, "dismiss"), "Removed from your day", () => smartAct(meeting.id, "restore", meeting.state || undefined))}>{sure ? "Remove" : "Not a meeting"}</button>}
        </div>
      </div>
    </section>
  );
};

const PlanForm: React.FC<{ row: Row; busy: boolean; onClose: () => void; onSave: (p: { title: string; starts_at: string; minutes: number; place: string; remind: number }) => void }> = ({ row, busy, onClose, onSave }) => {
  const s = row.smart, known = s?.starts_at && Date.parse(s.starts_at) > Date.now() ? s : null, wide = known ? Math.round((Date.parse(known.ends_at || known.starts_at!) - Date.parse(known.starts_at!)) / 60e3) : 60;
  const [title, setTitle] = useState(s?.title || `Call with ${row.from_name}`), [at, setAt] = useState(() => { if (known) return fieldValue(new Date(known.starts_at!)); const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(11, 0, 0, 0); return fieldValue(d); });
  const [minutes, setMinutes] = useState(LONG.includes(wide) ? wide : 60), [place, setPlace] = useState(s?.link || s?.place || ""), [remind, setRemind] = useState(s?.remind || 60);
  const d = at ? new Date(at) : null, ok = Boolean(title.trim() && d && d.getTime() > Date.now());
  return (
    <form className="ms-form" aria-label="Schedule a meeting" onSubmit={(e) => { e.preventDefault(); if (ok) onSave({ title: title.trim(), starts_at: d!.toISOString(), minutes, place: place.trim(), remind }); }}>
      <label data-wide><span>Meeting</span><input autoFocus value={title} maxLength={160} onChange={(e) => setTitle(e.target.value)} /></label>
      <label><span>Day and time</span><input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></label>
      <label><span>Length</span><ThemedSelect aria-label="Length" value={String(minutes)} onChange={(e) => setMinutes(Number(e.target.value))}>{LONG.map((m) => <option key={m} value={String(m)}>{m < 60 ? `${m} minutes` : m === 60 ? "1 hour" : `${m / 60} hours`}</option>)}</ThemedSelect></label>
      <label><span>Link or place</span><input value={place} maxLength={400} placeholder="Zoom or Meet link, or an address" onChange={(e) => setPlace(e.target.value)} /></label>
      <label><span>Remind me</span><ThemedSelect aria-label="Remind me" value={String(remind)} onChange={(e) => setRemind(Number(e.target.value))}>{REMIND.map(([n, t]) => <option key={n} value={String(n)}>{t}</option>)}</ThemedSelect></label>
      <p data-wide>{d && !ok && title.trim() ? "Choose a time that is still to come" : "Only you see this. To tell them, answer the email"}</p>
      <div className="ms-do" data-wide><button type="submit" data-main disabled={!ok || busy}>{busy ? <Loader2 className="animate-spin" /> : <CalendarPlus aria-hidden />}Put in my day</button><button type="button" onClick={onClose}>Cancel</button></div>
    </form>
  );
};

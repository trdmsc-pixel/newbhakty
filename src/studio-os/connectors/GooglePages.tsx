/** Google Calendar, Gmail and Drive: Studio OS speaks to these itself, without an MCP service in between. */
import React, { useState } from "react";
import { CalendarDays, HardDrive, Mail } from "lucide-react";
import { studioApi } from "../api";
import { aimSettings } from "../components/SettingsIndex";
import { addEvent, connectCalendar, disconnectCalendar, saveCalendar, syncNow, type Calendar } from "../today/calendar";
import { Btn, Group, Head, Switch, ago, sure, type State, type Toast } from "./parts";

export interface Acc { id: string; email: string; needs_reconnect?: boolean }
export const accState = (l: Acc[]): State => (!l.length ? "off" : l.some((a) => a.needs_reconnect) ? "fix" : "on");
export const calState = (c: Calendar): State => (!c.connected ? "off" : c.needs_reconnect || c.error ? "fix" : "on");
const route = (r: string) => window.dispatchEvent(new CustomEvent("sos:route", { detail: r }));
const soonest = () => { const d = new Date(Math.ceil((Date.now() + 5 * 60e3) / 18e5) * 18e5); return new Date(d.getTime() - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 16); };

const NewEvent: React.FC<{ toast: Toast }> = ({ toast }) => {
  const [t, setT] = useState(""), [at, setAt] = useState(soonest), [long, setLong] = useState("30"), [meet, setMeet] = useState(false), [busy, setBusy] = useState(false), [link, setLink] = useState("");
  return (
    <form className="cn-form" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setLink(""); try { const r = await addEvent({ title: t.trim(), from: new Date(at).toISOString(), minutes: Number(long), meet }); setT(""); setLink(r.link || ""); toast("It is in your calendar", "success"); } catch (x: any) { toast(x?.message || "That did not save", "warn"); } setBusy(false); }}>
      <label className="cn-wide">Title<input value={t} onChange={(e) => setT(e.target.value)} maxLength={200} /></label>
      <label>Starts<input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></label>
      <label>Lasts<select value={long} onChange={(e) => setLong(e.target.value)}>{[["15", "15 min"], ["30", "30 min"], ["45", "45 min"], ["60", "1 hour"], ["90", "1 h 30 min"], ["120", "2 hours"], ["240", "4 hours"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <label className="cn-check"><input type="checkbox" checked={meet} onChange={(e) => setMeet(e.target.checked)} />With a Google Meet link</label>
      <footer>{link && <Btn quiet onClick={() => navigator.clipboard.writeText(link).then(() => toast("Meet link copied", "success"))}>Copy Meet link</Btn>}<Btn main type="submit" busy={busy} disabled={!t.trim() || !at}>Add</Btn></footer>
    </form>
  );
};
export const CalendarPage: React.FC<{ c: Calendar; back: () => void; toast: Toast }> = ({ c, back, toast }) => {
  const [busy, setBusy] = useState(""), state = calState(c), n = c.counts, dates = (n.deadline || 0) + (n.promise || 0) + (n.gate || 0);
  const run = async (w: string, f: () => Promise<any>, ok?: string) => { setBusy(w); try { await f(); if (ok) toast(ok, "success"); } catch (e: any) { toast(e?.message || "That did not work", "warn"); } setBusy(""); };
  const set = (k: keyof Calendar["settings"]) => (v: boolean) => void run(k, () => saveCalendar({ settings: { [k]: v } }));
  return (
    <div className="cn">
      <Head name="Google Calendar" icon={<CalendarDays />} about="Tasks, dates and meetings, both ways" state={state} said={state === "on" ? c.email : undefined} back={back}>
        {(!c.connected || c.needs_reconnect) && <Btn main busy={busy === "in"} disabled={!c.configured} onClick={() => run("in", connectCalendar)}>{c.connected ? "Connect again" : "Connect"}</Btn>}
        {c.connected && !c.needs_reconnect && <Btn busy={busy === "sync"} onClick={() => run("sync", syncNow, "Calendar is up to date")}>Sync now</Btn>}
        <a className="cn-btn" data-quiet href="https://calendar.google.com" target="_blank" rel="noopener noreferrer">Open Google Calendar</a>
      </Head>
      {c.error && <div className="cn-warn" role="status"><p>{c.error}</p>
        {c.turn_on && <p className="cn-switch"><a className="cn-btn" data-main href={c.turn_on.url} target="_blank" rel="noopener noreferrer">Open project {c.turn_on.project}</a><span>Press Enable there. Another project's switch does not count for this app</span></p>}</div>}
      {!c.connected ? <Group title="What it does"><ul className="cn-says">
        <li><b>A calendar named Studio OS</b> appears in your Google account. Tasks with a day, project dates and meetings from your mail are written there</li>
        <li><b>Move, rename or tick a task in Google</b> and it changes here. Put ✓ before the name to tick it</li>
        <li><b>Add an event to that calendar</b> and it becomes a task. Start with a project code, like SM11, to file it</li>
        <li><b>Your other events</b> show on Today, and Fit my day puts tasks in the free hours</li>
        <li><b>Nobody is invited</b> and no client is ever written to</li>
      </ul></Group> : <>
        <Group title="Sent to Google" right={<span className="cn-count">Synced {ago(c.synced_at)}</span>}>
          <Switch on={c.settings.tasks} set={set("tasks")} label="Tasks" note={`${n.task || 0} in Google now. Changes there come back here`} />
          <Switch on={c.settings.dates} set={set("dates")} label="Project dates" note={`${dates} in Google now. Change these in the project`} />
          <Switch on={c.settings.meetings} set={set("meetings")} label="Meetings from mail" note={`${n.meeting || 0} in Google now. One you already have there is not added twice`} />
          <Switch on={c.settings.hide} set={set("hide")} label="Hide confidential names" note="Shows only the code of confidential projects" />
        </Group>
        <Group title="Shown on Today" note="Studio OS only reads these">{c.calendars.map((x) => <Switch key={x.id} on={x.on} set={(on) => void run(x.id, () => saveCalendar({ calendars: { [x.id]: on } }))} label={x.primary ? "My calendar" : x.name} note={x.primary ? c.email : undefined} />)}{!c.calendars.length && <p className="cn-note">They show after the first sync</p>}</Group>
        {!c.needs_reconnect && <Group title="New event"><NewEvent toast={toast} /></Group>}
        <footer className="cn-end"><Btn danger onClick={async () => { if (await sure("Disconnect Google Calendar?", "Studio OS stops syncing. Events already in Google stay there. Mail and Drive are not touched.", "Disconnect")) void run("out", disconnectCalendar, "Google Calendar is disconnected"); }}>Disconnect</Btn></footer>
      </>}
    </div>
  );
};
export const AccountsPage: React.FC<{ kind: "gmail" | "drive"; list: Acc[]; back: () => void; toast: Toast }> = ({ kind, list, back, toast }) => {
  const mail = kind === "gmail", [busy, setBusy] = useState("");
  const add = async (hint?: string) => { setBusy(hint || "new"); try { window.location.href = (await studioApi<{ url: string }>(`/api/studio-os/${kind}/auth-url${hint ? `?hint=${encodeURIComponent(hint)}` : ""}`)).url; } catch (e: any) { toast(e?.message || "Google did not answer", "warn"); setBusy(""); } };
  return (
    <div className="cn">
      <Head name={mail ? "Gmail" : "Google Drive"} icon={mail ? <Mail /> : <HardDrive />} about={mail ? "Client mail, smart replies and meetings" : "Files, episode folders and auto save"} state={accState(list)} back={back}>
        <Btn main={!list.length} busy={busy === "new"} onClick={() => add()}>{list.length ? "Add another account" : "Connect"}</Btn><Btn onClick={() => route(mail ? "mail" : "drive")}>Open {mail ? "Mail" : "Drive"}</Btn>{mail && <Btn onClick={() => aimSettings("inputs")}>Mail settings</Btn>}
      </Head>
      {list.length > 0 && <Group title="Accounts"><ul className="cn-accounts">{list.map((a) => <li key={a.id}><span><b>{a.email}</b><small>{a.needs_reconnect ? "Google signed it out" : "Connected"}</small></span>{a.needs_reconnect && <Btn main busy={busy === a.email} onClick={() => add(a.email)}>Connect again</Btn>}</li>)}</ul></Group>}
    </div>
  );
};

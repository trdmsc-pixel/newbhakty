/** Fit my day: today's tasks laid into the free hours between meetings. A suggestion first, then saved here and in Google Calendar. */
import React, { useState } from "react";
import { CalendarClock, X } from "lucide-react";
import { aimSettings } from "../components/SettingsIndex";
import { aimConnectors } from "../connectors/Connectors";
import { clockOf } from "./agenda";
import { planDay, setSlots, type Calendar, type Fit } from "./calendar";

const HIDE = "sos-calendar-hint";
export const FitDay: React.FC<{ cal: Calendar; waiting: number; pushToast: (m: string, t?: any, a?: any) => void }> = ({ cal, waiting, pushToast }) => {
  const [plan, setPlan] = useState<{ fits: Fit[]; left: { id: string; key: string; title: string }[]; closed: boolean } | null>(null), [busy, setBusy] = useState(false), [gone, setGone] = useState(() => { try { return localStorage.getItem(HIDE) === "1"; } catch { return false; } });
  const connect = () => { aimSettings("connectors"); aimConnectors("gcal"); window.dispatchEvent(new CustomEvent("sos:route", { detail: "settings" })); };
  if (!cal.ready) return null;
  if (!cal.connected || cal.needs_reconnect) return !cal.connected && gone ? null : (
    <div className="td-fit" data-hint><CalendarClock aria-hidden /><p>{cal.connected ? "Google signed your calendar out" : "Connect Google Calendar to see your whole day here"}</p><button type="button" className="td-btn" onClick={connect}>{cal.connected ? "Connect again" : "Connect"}</button>
      {!cal.connected && <button type="button" className="td-icon" aria-label="Hide this" onClick={() => { setGone(true); try { localStorage.setItem(HIDE, "1"); } catch { /* private mode */ } }}><X aria-hidden /></button>}</div>
  );
  const look = async () => { setBusy(true); try { setPlan(await planDay()); } catch (e: any) { pushToast(e?.message || "The calendar did not answer", "warn"); } setBusy(false); };
  const save = async () => { const ids = plan!.fits; setBusy(true); try { await setSlots(ids); setPlan(null); pushToast(`${ids.length} ${ids.length === 1 ? "task has" : "tasks have"} a time today`, "success", { label: "Undo", onClick: () => void setSlots(ids.map((f) => ({ id: f.id, from: null, to: null }))).catch(() => pushToast("Could not undo", "warn")) }); } catch (e: any) { pushToast(e?.message || "That did not save", "warn"); } setBusy(false); };
  if (!plan) return waiting ? <div className="td-fit"><button type="button" className="td-btn" disabled={busy} onClick={look}><CalendarClock aria-hidden />{busy ? "Looking for free time" : "Fit my day"}</button></div> : null;
  return (
    <section className="sos-card td-fit-plan" aria-label="Suggested day">
      <header><h2>{plan.fits.length ? "Suggested day" : plan.closed ? "The studio is closed for today" : plan.left.length ? "No free gap is long enough today" : "Every task for today has its time"}</h2></header>
      {plan.fits.length > 0 && <ul>{plan.fits.map((f) => <li key={f.id}><time>{clockOf(f.from)}, {Math.round((Date.parse(f.to) - Date.parse(f.from)) / 60e3)} min</time><span><b>{f.title}</b><small>{f.key}</small></span><button type="button" className="td-icon" aria-label={`Leave out ${f.title}`} onClick={() => setPlan({ ...plan, fits: plan.fits.filter((x) => x !== f) })}><X aria-hidden /></button></li>)}</ul>}
      {plan.fits.length > 0 && plan.left.length > 0 && <p>No room today for {plan.left.map((l) => l.key).join(", ")}</p>}
      <footer><button type="button" className="td-btn" data-quiet onClick={() => setPlan(null)}>{plan.fits.length ? "Not now" : "Close"}</button>{plan.fits.length > 0 && <button type="button" className="td-btn" data-main disabled={busy} onClick={save}>Set these times</button>}</footer>
    </section>
  );
};

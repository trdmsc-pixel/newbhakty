/** Small pieces every connector page is made of. */
import React, { useState } from "react";
import { ArrowLeft, Loader2 } from "lucide-react";
import { askConfirm } from "../../components/ConfirmDialog";

export type Toast = (m: string, t?: "success" | "info" | "warn") => void;
export type State = "on" | "fix" | "paused" | "off";
export const STATE: Record<State, string> = { on: "Connected", fix: "Needs you", paused: "Paused", off: "Not connected" };
export const Tile: React.FC<{ name: string; icon?: React.ReactNode; big?: boolean }> = ({ name, icon, big }) => <span className="cn-tile" data-big={big || undefined} aria-hidden>{icon || name.replace(/[^\p{L}\p{N}]/gu, "").slice(0, 1).toUpperCase()}</span>;
export const Dot: React.FC<{ state: State; children?: React.ReactNode }> = ({ state, children }) => <span className="cn-state" data-state={state}><i aria-hidden />{children || STATE[state]}</span>;
export const Btn: React.FC<React.ButtonHTMLAttributes<HTMLButtonElement> & { main?: boolean; quiet?: boolean; danger?: boolean; busy?: boolean }> = ({ main, quiet, danger, busy, children, disabled, ...p }) =>
  <button type="button" {...p} disabled={disabled || busy} className="cn-btn" data-main={main || undefined} data-quiet={quiet || undefined} data-danger={danger || undefined}>{busy && <Loader2 className="cn-spin" aria-hidden />}{children}</button>;
export const Switch: React.FC<{ on: boolean; set: (v: boolean) => void; label: string; note?: string; disabled?: boolean }> = ({ on, set, label, note, disabled }) => (
  <button type="button" role="switch" aria-checked={on} disabled={disabled} className="cn-switch" onClick={() => set(!on)}><span><b>{label}</b>{note && <small>{note}</small>}</span><i aria-hidden /></button>
);
export const Head: React.FC<{ name: string; icon?: React.ReactNode; about: string; state: State; said?: string; back: () => void; children?: React.ReactNode }> = ({ name, icon, about, state, said, back, children }) => (
  <header className="cn-head">
    <button type="button" className="cn-back" onClick={back}><ArrowLeft aria-hidden /> Connectors</button>
    <div><Tile name={name} icon={icon} big /><span className="cn-title"><h2>{name}</h2><p>{about}</p></span><Dot state={state}>{said}</Dot></div>
    {children && <nav>{children}</nav>}
  </header>
);
export const Group: React.FC<{ title: string; right?: React.ReactNode; note?: string; children: React.ReactNode }> = ({ title, right, note, children }) => <section className="cn-group"><header><h3>{title}</h3>{right}</header>{note && <p className="cn-note">{note}</p>}{children}</section>;
export const sure = (title: string, message: string, confirmLabel: string) => askConfirm({ title, message, confirmLabel, tone: "danger" });
export const ago = (iso?: string | null) => { if (!iso) return "never"; const m = Math.round((Date.now() - Date.parse(iso)) / 60e3); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : `${Math.floor(m / 1440)} d ago`; };

const HEADERS = [["authorization", "Authorization (most services)"], ["x-api-key", "X-API-Key"], ["", "Another header"]] as const;
/** The key goes straight to the server, is stored encrypted there, and never comes back. */
export const KeyForm: React.FC<{ name: string; hint?: string; save: (key: string, header: string) => Promise<string | void>; cancel?: () => void }> = ({ name, hint, save, cancel }) => {
  const [key, setKey] = useState(""), [pick, setPick] = useState("authorization"), [own, setOwn] = useState(""), [busy, setBusy] = useState(false), [bad, setBad] = useState("");
  const go = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); setBad(""); try { const said = await save(key.trim(), pick || own.trim()); setKey(""); if (said) setBad(said); } catch (x: any) { setBad(x?.message || "That did not save"); } setBusy(false); };
  return (
    <form className="cn-form" onSubmit={go}>
      {hint && <p className="cn-note">{hint}</p>}
      <label>API key<input type="password" autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} placeholder={`From your ${name} account`} /></label>
      <label>Sent as<select value={pick} onChange={(e) => setPick(e.target.value)}>{HEADERS.map(([v, l]) => <option key={l} value={v}>{l}</option>)}</select></label>
      {!pick && <label>Header name<input value={own} onChange={(e) => setOwn(e.target.value)} placeholder="x-service-key" /></label>}
      {bad && <p className="cn-bad" role="alert">{bad}</p>}
      <footer>{cancel && <Btn quiet onClick={cancel}>Cancel</Btn>}<Btn main type="submit" busy={busy} disabled={key.trim().length < 8 || (!pick && !own.trim())}>Save key</Btn></footer>
    </form>
  );
};

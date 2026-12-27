/** Nova and Gemini in Edit Suite: is it connected, where should it edit, and what to do when it is silent. */
import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Copy, Loader2, TriangleAlert } from "lucide-react";
import { goSettings } from "../components/CallAiPanel";
import { copyText, Modal, portalRoot } from "../components/GoogleDrive";
import { called, editorsReady, NAMES, seenAt, send, size, type GeminiLink, type Job, type Mac, type NovaLink, type State } from "./data";
import { ASK_NOVA, CLOUD_MOST, PLACES, room, type Place } from "./novaRules";

type Act = (name: string, f: () => Promise<unknown>) => Promise<boolean>;
export const onNova = (j: Pick<Job, "editor" | "nova">) => (called(j.editor) ? `${NAMES[j.editor]} · ${PLACES[j.nova?.place || "cloud"]}` : "");

export const PlaceChoice: React.FC<{ macs: Mac[]; bytes: number; on: Place; onChange: (p: Place) => void }> = ({ macs, bytes, on, onChange }) => {
  const fit = room(bytes), mac = macs.find((m) => m.online) || macs[0];
  return (
    <div className="es-field" role="group" aria-label="Where should Nova edit?"><span>Where should Nova edit?</span>
      <div className="es-chips">{(["cloud", "mac"] as const).map((p) => <button key={p} type="button" aria-pressed={on === p} disabled={p === "cloud" && fit === "over"} onClick={() => onChange(p)}>{p === "cloud" ? "Nova's cloud computer" : PLACES.mac}</button>)}</div>
      {fit === "over" && <small>The files are {size(bytes)}. Nova's cloud computer can take up to {size(CLOUD_MOST)}.</small>}
      {on === "cloud" && fit === "tight" && <small className="es-care"><TriangleAlert aria-hidden /><span>The files are {size(bytes)}. The cloud computer may run out of space. This Mac is safer.</span></small>}
      {on === "cloud" && fit === "fine" && <small>Works with your Mac off</small>}
      {on === "mac" && <small>{!mac ? "No Mac is connected to Studio OS, so its space is not known." : mac.online ? `${mac.name} is online${mac.free_bytes == null ? "" : ` with ${size(mac.free_bytes)} free`}.` : `${mac.name} is offline (${seenAt(mac.last_seen).toLowerCase()}). You can order now, but Nova needs it on.`} Keep the ChatGPT app open there. Studio OS cannot see if it is open or if Nova may use this Mac.</small>}
    </div>
  );
};

export const NovaBox: React.FC<{ nova: NovaLink; gemini?: GeminiLink; onConnect: () => void }> = ({ nova, gemini, onConnect }) => (
  <section className="es-mac es-nova" id="es-nova">
    <div className="es-head-row"><h2>Nova and Gemini</h2></div>
    <dl>
      <div><dt><i className="es-dot" data-on={nova.connected || undefined} data-none={!nova.connected || undefined} /><span>Nova</span></dt><dd>{nova.connected ? "Connected" : "Not connected yet"}</dd></div>
      {nova.connected && <div><dt><i className="es-dot" data-on={nova.decisions || undefined} data-none={!nova.decisions || undefined} /><span>Your answers to Nova</span></dt><dd>{nova.decisions ? "Connected" : "Not watched yet"}</dd></div>}
      <div><dt><i className="es-dot" data-on={gemini?.online || undefined} data-none={!gemini?.online || undefined} /><span>Gemini</span></dt><dd>{!gemini?.connected ? "Not connected yet" : gemini.online ? "Ready on your Mac" : "Mac is off"}</dd></div>
    </dl>
    <button type="button" className={nova.connected ? "es-quiet" : "es-btn"} onClick={onConnect}>{nova.connected ? "Show steps" : "Connect Nova"}</button>
    {!gemini?.connected && <button type="button" className="es-btn" onClick={goSettings}>Connect Gemini</button>}
  </section>
);

export const NovaDialog: React.FC<{ nova: NovaLink; load: () => Promise<unknown>; say: (t: string, kind?: string) => void; onClose: () => void }> = ({ nova, load, say, onClose }) => {
  const [was] = useState(nova.connected);
  useEffect(() => { const t = setInterval(() => void load(), 4000); return () => clearInterval(t); }, [load]);
  useEffect(() => { if (!was && nova.connected) { say("Nova is connected", "success"); onClose(); } }, [nova.connected]); // eslint-disable-line react-hooks/exhaustive-deps
  return createPortal(<Modal title="Connect Nova" onClose={onClose}><div className="es es-pair">
    <ol className="es-how">
      <li>In ChatGPT, open the Studio OS plugin. If it was added before, refresh it, so ChatGPT sees the new edit tools.</li>
      <li>When it asks, allow Studio OS to read and update the workspace.</li>
      <li>Open a chat with Nova that has the Studio OS plugin, and send this text:</li>
    </ol>
    <blockquote className="es-ask">{ASK_NOVA}</blockquote>
    <button type="button" className="es-btn es-main" onClick={async () => say((await copyText(ASK_NOVA)) ? "Text copied" : "Could not copy", "success")}><Copy aria-hidden />Copy text</button>
    <p className="es-lead">{nova.connected ? "Nova is watching for edit requests." : "This window closes by itself when Nova starts watching for edit requests."}</p>
  </div></Modal>, portalRoot());
};

/** What the owner can do when Nova is silent. Before anyone has started, the edit can go somewhere else. */
export const Silent: React.FC<{ job: Job; macs: Mac[]; busy: string; act: Act }> = ({ job, macs, busy, act }) => {
  const n = job.nova!, free = !job.started_at, off = Boolean(busy), other: Place = n.place === "cloud" ? "mac" : "cloud";
  const move = (editor: string, place?: Place) => act("move", () => send("move", { job_id: job.id, editor, place }));
  return <div className="es-stack">
    <button type="button" className="es-btn es-main es-wide" disabled={off} onClick={() => act("call", () => send("nova-call", { job_id: job.id }))}>{busy === "call" ? <Loader2 className="animate-spin" aria-hidden /> : null}Send again</button>
    {free && <>
      {job.editor === "nova" && <button type="button" className="es-btn es-wide" disabled={off || (other === "cloud" && room(job.source_bytes) === "over")} onClick={() => move("nova", other)}>{other === "mac" ? "Use This Mac" : "Use the cloud computer"}</button>}
      <div className="es-two">{["codex", "claude"].map((k) => <button key={k} type="button" className="es-btn" disabled={off || (k === "claude" && !editorsReady(macs).includes(k))} onClick={() => move(k)}>Use {NAMES[k]}</button>)}</div>
    </>}
  </div>;
};

export const NovaQueue: React.FC<{ job: Job; state: State; busy: string; act: Act; onStop: () => void }> = ({ job, state, busy, act, onStop }) => {
  const who = NAMES[job.editor], gem = job.editor === "gemini", asleep = gem && !state.gemini?.online, n = job.nova, late = n?.silent === "order", failed = n?.call === "failed", mac = state.macs.find((m) => m.online);
  return (
    <>
      <h2>{late ? `${who} has not picked this up` : failed ? `${who} could not ${gem ? "start" : "be reached"}` : `Waiting for ${who}`}</h2>
      <p className="es-lead">{onNova(job)}. {late ? "It was sent more than 10 minutes ago. Nothing has started." : failed ? (gem ? "Nothing has started." : "Studio OS tries again by itself.") : asleep ? "It starts when your Mac is back." : n?.call === "sending" ? "Sending the order." : "The order was sent. You get a plan to approve."}</p>
      {failed && n?.error && <p className="es-warn"><TriangleAlert aria-hidden /><span>{n.error}</span></p>}
      {asleep && <p className="es-warn"><TriangleAlert aria-hidden /><span>Your Mac is off or asleep, or Gemini's caller has stopped.</span></p>}
      {!gem && n?.place === "mac" && !mac && <p className="es-warn"><TriangleAlert aria-hidden /><span>Your Mac is not online. Nova needs it on, with the ChatGPT app open.</span></p>}
      {(late || failed) && <Silent job={job} macs={state.macs} busy={busy} act={act} />}
      <button type="button" className="es-btn es-wide" disabled={Boolean(busy)} onClick={onStop}>Cancel this edit</button>
    </>
  );
};
export const Quiet: React.FC<{ job: Job; macs: Mac[]; busy: string; act: Act }> = ({ job, macs, busy, act }) => job.nova?.silent === "work"
  ? <><p className="es-warn"><TriangleAlert aria-hidden /><span>{NAMES[job.editor]} has not reported for a while. Send it again to let it carry on, or stop the edit to use another editor.</span></p><Silent job={job} macs={macs} busy={busy} act={act} /></>
  : job.nova?.call === "failed" && job.editor === "gemini" ? <><p className="es-warn"><TriangleAlert aria-hidden /><span>{job.nova.error}</span></p><Silent job={job} macs={macs} busy={busy} act={act} /></>
  : job.nova?.call === "failed" ? <p className="es-warn"><TriangleAlert aria-hidden /><span>{job.nova.error} Studio OS tries again by itself.</span></p> : null;

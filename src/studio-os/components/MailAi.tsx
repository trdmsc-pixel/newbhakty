/** Mail: ask an AI to write this email, watch it, read the draft, ask for changes. Only the owner's Send button sends. */
import React, { useEffect, useRef, useState } from "react";
import { Check, Loader2, PhoneCall, X } from "lucide-react";
import { aimSettings } from "./SettingsIndex";
import { aimConnectors } from "../connectors/Connectors";
import type { AiOption } from "./useAiFix";
import { isBusyMail, loadAis, mailAi, useMailAi, type MailAiRequest } from "./useMailAi";
import "./MailAi.css";

const placed = new Map<string, string>(); // the draft last put in the box, per request
const chosen = () => { try { return localStorage.getItem("sos-fix-ai") || ""; } catch { return ""; } };
const useful = (a: AiOption) => a.state === "ready" || a.state === "away";
const since = (d: string | null, now: number) => { const s = d ? Math.max(0, Math.round((now - Date.parse(d)) / 1000)) : 0; return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`; };
export const mailAiLine = (r: MailAiRequest) => r.status === "proposed" ? `${r.ai_name} wrote a draft` : r.status === "question" ? `${r.ai_name} has a question` : r.status === "failed" ? `${r.ai_name} could not be called` : `${r.ai_name} is ${r.status === "reading" ? (r.writing_at ? "writing" : "reading") : "called"}`;

export const MailAi: React.FC<{
  account: string; threadId: string | null; projectId?: string; subject?: string; text: string; setText: (t: string) => void; setSubject?: (s: string) => void;
  open: boolean; setOpen: (o: boolean) => void; toast: (m: string, k?: any) => void;
}> = ({ account, threadId, projectId, subject, text, setText, setSubject, open, setOpen, toast }) => {
  const { ais, forThread } = useMailAi(), r = forThread(account, threadId);
  const [key, setKey] = useState(chosen), [note, setNote] = useState(""), [busy, setBusy] = useState(""), [error, setError] = useState(""), [now, setNow] = useState(Date.now());
  const box = useRef<HTMLTextAreaElement>(null), working = isBusyMail(r);
  useEffect(() => { if (open || r) void loadAis(); }, [open, !!r]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open && !r) box.current?.focus({ preventScroll: true }); }, [open, !!r]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!working) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [working]);
  const last = r?.rounds[r.rounds.length - 1], draft = r?.status === "proposed" && last?.type === "draft" ? last : null;
  // A new draft goes into the reply box by itself, but never over words you wrote.
  const take = () => { if (!r || !draft?.body) return; placed.set(r.id, draft.body); setText(draft.body); if (draft.subject) setSubject?.(draft.subject); };
  useEffect(() => { if (r && draft?.body && (!text.trim() || (text === placed.get(r.id) && text !== draft.body))) take(); }, [r?.id, r?.round, draft?.body]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (name: string, path: string, body: unknown, done?: () => void) => {
    setBusy(name); setError("");
    try { await mailAi(path, body); setNote(""); done?.(); } catch (e: any) { setError(e?.message || "That did not work. Try again"); } finally { setBusy(""); }
  };
  if (!open && !r) return null;
  const list = ais || [], ai = list.find((a) => a.key === key && useful(a)) || list.find((a) => a.state === "ready") || list.find(useful);
  const spin = (n: string) => busy === n && <Loader2 className="animate-spin" aria-hidden />;
  const field = (label: string, hint: string) => <textarea ref={box} aria-label={label} rows={2} value={note} placeholder={hint} onChange={(e) => setNote(e.target.value)} />;

  return (
    <section className="mai" data-ai-noclick aria-label="Call an AI for this email">
      {!r ? (<>
        <header><b>Call an AI</b><span>It reads {threadId ? "this conversation" : "your note"} and the project, then writes. You send it</span><button type="button" className="mai-x" aria-label="Close" onClick={() => setOpen(false)}><X aria-hidden /></button></header>
        {!ais ? <p className="mai-line"><Loader2 className="animate-spin" aria-hidden /> Looking for your AIs</p> : !list.some(useful) ? (
          <p className="mai-line">No AI can be called yet <button type="button" className="mai-link" onClick={() => { aimSettings("connectors"); aimConnectors("ais"); window.dispatchEvent(new CustomEvent("sos:route", { detail: "settings" })); }}>Set one up in Settings</button></p>
        ) : (<>
          <div className="mai-who" role="radiogroup" aria-label="Which AI">
            {list.map((a) => <button key={a.key} type="button" role="radio" aria-checked={ai?.key === a.key} disabled={!useful(a)} title={a.reason || (useful(a) ? undefined : "Needs set-up in Settings")} onClick={() => { setKey(a.key); try { localStorage.setItem("sos-fix-ai", a.key); } catch { /* */ } }}>{a.name}{!useful(a) ? <small>{a.state === "blocked" ? "Off" : "Not set up"}</small> : a.state !== "ready" && <small>Comes by itself</small>}</button>)}
          </div>
          {field("What the AI should know", threadId ? "Anything it should say or know (optional)" : "Who it is for, and what it should say")}
          <div className="mai-foot"><button type="button" className="mai-go" disabled={!!busy || !ai || !account || (!threadId && !note.trim())} onClick={() => void act("call", "/call", { ai_key: ai!.key, account, thread_id: threadId, project_id: projectId, subject, note: note.trim() })}>{spin("call") || <PhoneCall aria-hidden />} Call {ai?.name}</button></div>
        </>)}
      </>) : working ? (<>
        <header role="status"><b>{r.status === "reading" ? (r.writing_at ? `${r.ai_name} is writing` : `${r.ai_name} is reading and writing`) : list.find((a) => a.key === r.ai_key)?.state === "away" ? "Waiting for your Mac" : `${r.ai_name} was called`}</b><span className="mai-time">{since(r.called_at || r.created_at, now)}</span></header>
        <ol className="mai-steps" aria-hidden>{[true, !!r.arrived_at, !!r.writing_at].map((on, i) => <li key={i} data-on={on || undefined}>{["Called", "Reading", "Writing"][i]}</li>)}</ol>
        <div className="mai-foot"><button type="button" onClick={() => void act("cancel", `/${r.id}/cancel`, {}, () => setOpen(false))} disabled={!!busy}>{spin("cancel")} Stop</button>
          {r.called_at && now - Date.parse(r.called_at) > 120_000 && r.status !== "reading" && <button type="button" onClick={() => void act("again", `/${r.id}/again`, {})} disabled={!!busy}>{spin("again")} Call again</button>}
          <small>You can leave Mail, a notification comes when it is ready</small></div>
      </>) : r.status === "failed" ? (<>
        <header><b>{r.ai_name} could not be called</b></header><p className="mai-line">{r.error}</p>
        <div className="mai-foot"><button type="button" className="mai-go" disabled={!!busy} onClick={() => void act("again", `/${r.id}/again`, {})}>{spin("again") || <PhoneCall aria-hidden />} Call again</button><button type="button" disabled={!!busy} onClick={() => void act("cancel", `/${r.id}/cancel`, {}, () => setOpen(true))}>Choose another AI</button></div>
      </>) : r.status === "question" ? (<>
        <header><b>{r.ai_name} asks</b></header><p className="mai-line">{last?.text}</p>
        {field("Your answer", "Your answer")}
        <div className="mai-foot"><button type="button" className="mai-go" disabled={!!busy || !note.trim()} onClick={() => void act("answer", `/${r.id}/answer`, { round: r.round, comment: note.trim() })}>{spin("answer")} Answer</button><button type="button" disabled={!!busy} onClick={() => void act("cancel", `/${r.id}/cancel`, {}, () => setOpen(false))}>Stop</button></div>
      </>) : (<>
        <header><b><Check aria-hidden /> {r.ai_name} wrote this email</b><span>{draft?.text || "Read it below, change what you like, then send"}</span></header>
        {!!draft?.for_owner?.length && <ul className="mai-notes" aria-label="Check before sending">{draft.for_owner.map((n, i) => <li key={i}>{n}</li>)}</ul>}
        {field("What should change", "Ask for a change")}
        <div className="mai-foot"><button type="button" className="mai-go" disabled={!!busy || !note.trim()} onClick={() => void act("redirect", `/${r.id}/redirect`, { round: r.round, comment: note.trim(), edited: text.trim() && text !== draft?.body ? text : "" })}>{spin("redirect")} Ask for changes</button>
          {draft?.body && text !== draft.body && <button type="button" onClick={() => { if (text.trim() && text !== placed.get(r.id)) { const mine = text; take(); toast("Draft put in the box", { label: "Undo", onClick: () => setText(mine) }); } else take(); }}>{text.trim() ? "Use the draft again" : "Use the draft"}</button>}
          <button type="button" disabled={!!busy} onClick={() => void act("refuse", `/${r.id}/refuse`, { round: r.round }, () => { if (text === draft?.body) setText(""); setOpen(false); })}>{spin("refuse")} Discard</button></div>
      </>)}
      {error && <p className="mai-line" role="alert">{error}</p>}
    </section>
  );
};

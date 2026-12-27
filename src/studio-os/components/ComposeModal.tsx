import React, { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { CalendarClock, HardDrive, Loader2, Paperclip, PhoneCall, Send, Trash2, X } from "lucide-react";
import { fileSize, postMail, sendSoon, splitEmails, type ComposeStart } from "./mailCompose";
import { cancelLater, laterText } from "./mailLater";
import { LaterPicker } from "./LaterPicker";
import { MailAi } from "./MailAi";
import { mailWasSent, useMailAi } from "./useMailAi";
import { studioApi } from "../api";
import { useStudioOS } from "../StudioOSContext";
import { ThemedSelect } from "../../components/ThemedSelect";

export interface MailAccountInfo {
  id: string;
  email: string;
  can_send: boolean;
  can_modify: boolean;
  has_signature: boolean;
}

const SIG_LABEL: Record<string, string> = {
  "shyam@thechantingstudio.in": "Shyam Default",
  "studio@thechantingstudio.in": "Studio Official",
  "accounts@thechantingstudio.in": "Accounts",
};

/** Signature picker options: each account's signature, studio default, or none. */
export function signatureOptions(accounts: MailAccountInfo[]) {
  return [
    ...accounts.filter((a) => a.has_signature).map((a) => ({ value: a.email, label: SIG_LABEL[a.email] || a.email })),
    { value: "default", label: "Studio default" },
    { value: "none", label: "No signature" },
  ];
}

let accountsCache: { at: number; data: MailAccountInfo[] } | null = null;
export async function loadMailAccounts(force = false): Promise<MailAccountInfo[]> {
  if (!force && accountsCache && Date.now() - accountsCache.at < 60_000) return accountsCache.data;
  const res = await studioApi<{ accounts: MailAccountInfo[] }>("/api/studio-os/mail/accounts");
  accountsCache = { at: Date.now(), data: res.accounts };
  return res.accounts;
}

const DrivePicker = React.lazy(() => import("./GoogleDrive").then((m) => ({ default: m.DrivePickerModal })));
const inputCls = "w-full h-11 px-3.5 rounded-[14px] border text-[14px]";
const inputStyle = { background: "var(--sos-surface-2)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" };

export const ComposeModal: React.FC<{
  onClose: () => void;
  initial?: ComposeStart;
  /** Puts this email back on screen after Undo; without it the email is sent at once. */
  onReopen?: (start: ComposeStart) => void;
  onDone?: () => void;
  /** Addresses to suggest. */
  people?: { name: string; email: string }[];
}> = ({ onClose, initial, onReopen, onDone, people = [] }) => {
  const { pushToast } = useStudioOS();
  const [accounts, setAccounts] = useState<MailAccountInfo[]>([]);
  const [from, setFrom] = useState(initial?.account || "");
  const [to, setTo] = useState(initial?.to || "");
  const [cc, setCc] = useState(initial?.cc || "");
  const [bcc, setBcc] = useState(initial?.bcc || "");
  const [showBcc, setShowBcc] = useState(Boolean(initial?.bcc));
  const [files, setFiles] = useState<File[]>(initial?.files || []);
  const [carry, setCarry] = useState(initial?.carry || []);
  const [drive, setDrive] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const [calling, setCalling] = useState(false), { forThread } = useMailAi(), askable = !initial?.draftId, asked = askable ? forThread(from, initial?.threadId || null) : undefined;
  const [subject, setSubject] = useState(initial?.subject || "");
  const [body, setBody] = useState(initial?.body || "");
  const [signature, setSignature] = useState(initial?.signature || "account");
  const [busy, setBusy] = useState<"send" | "draft" | "later" | null>(null);
  const [timing, setTiming] = useState(false), waits = initial?.later;

  useEffect(() => {
    loadMailAccounts()
      .then((list) => {
        setAccounts(list);
        const pick = initial?.account || list.find((a) => a.email.startsWith("studio@"))?.email || list[0]?.email || "";
        setFrom(pick);
        if (!initial?.signature) setSignature(list.find((a) => a.email === pick)?.has_signature ? pick : "default");
      })
      .catch((err) => pushToast(err?.message || "Connect a Gmail account in Settings first", "warn"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = async (mode: "send" | "draft" | "later", at?: Date) => {
    const toList = splitEmails(to);
    if (!from || (mode !== "draft" && !toList.length)) return pushToast("Choose a From account and at least one recipient", "warn");
    if (mode !== "draft" && !body.trim()) return pushToast("Write a message first", "warn");
    const message = { account: from, to: toList, cc: splitEmails(cc), bcc: splitEmails(bcc), subject, body, signature, mode, send_at: at?.toISOString(), project_id: initial?.projectId, draft_id: initial?.draftId, thread_id: initial?.threadId, in_reply_to: initial?.inReplyTo || undefined, references: initial?.references || undefined };
    if (mode === "send" && onReopen) {
      const now: ComposeStart = { ...initial, to, cc, bcc, subject, body, account: from, signature, files, carry };
      sendSoon(() => postMail(message, files, carry), pushToast, { undo: () => onReopen(now), sent: () => { mailWasSent(asked); onDone?.(); } });
      return onClose();
    }
    setBusy(mode);
    try {
      const r = await postMail(message, files, carry), id = r.later?.id;
      if (mode !== "draft") mailWasSent(asked);
      if (at && id) pushToast(`Goes out ${laterText(at)}`, "success", { label: "Undo", onClick: () => { cancelLater([id]).then(() => { pushToast("Not scheduled. The email is in Drafts", "info"); onDone?.(); }).catch((e: any) => pushToast(e?.message || "Could not take it back", "warn")); } });
      else pushToast(mode === "send" ? "Email sent" : "Saved to Gmail drafts", "success");
      onDone?.(); onClose();
    } catch (err: any) {
      pushToast(err?.message || "Couldn't send", "warn");
    } finally {
      setBusy(null);
    }
  };
  const stop = async () => {
    try { await cancelLater([waits!.id]); pushToast("Not scheduled any more. The email is in Drafts", "info"); onDone?.(); onClose(); }
    catch (err: any) { pushToast(err?.message || "Could not take it back", "warn"); }
  };
  const discard = async () => {
    try { await studioApi("/api/studio-os/mail/draft-delete", { body: { account: from, draft_id: initial!.draftId } }); pushToast("Draft discarded", "info"); onDone?.(); onClose(); }
    catch (err: any) { pushToast(err?.message || "Could not discard the draft", "warn"); }
  };

  const fromAcct = accounts.find((a) => a.email === from);

  return (
    <motion.div
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/40 backdrop-blur-[2px] p-0 md:p-4"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      onClick={onClose}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label="Compose email"
        className="w-full md:max-w-2xl max-h-[94vh] overflow-y-auto rounded-t-[28px] md:rounded-[28px] p-5 md:p-6 shadow-2xl border space-y-3"
        style={{ background: "var(--sos-surface)", borderColor: "var(--sos-border)" }}
        initial={{ opacity: 0, y: 24, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 16, scale: 0.98 }}
        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="sos-display text-[18px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
            {initial?.title || "New email"}
          </h3>
          <button type="button" onClick={onClose} className="w-11 h-11 rounded-full flex items-center justify-center" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }} aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>
        {waits && <p className="lt-note"><span>Goes out {laterText(waits.due_at)}, also if you close this</span><button type="button" onClick={() => void stop()}>Do not send</button></p>}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <label className="block">
            <span className="block text-[12px] font-semibold mb-1" style={{ color: "var(--sos-text-2)" }}>From</span>
            <ThemedSelect value={from} onChange={(e) => setFrom(e.target.value)} className={inputCls} style={inputStyle}>
              {accounts.map((a) => (
                <option key={a.id} value={a.email}>{a.email}</option>
              ))}
            </ThemedSelect>
          </label>
          <label className="block">
            <span className="block text-[12px] font-semibold mb-1" style={{ color: "var(--sos-text-2)" }}>Signature</span>
            <ThemedSelect value={signature} onChange={(e) => setSignature(e.target.value)} className={inputCls} style={inputStyle}>
              {signatureOptions(accounts).map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </ThemedSelect>
          </label>
          <input aria-label="To" value={to} onChange={(e) => setTo(e.target.value)} placeholder="To" list="sos-mail-people" className={`${inputCls} sm:col-span-2`} style={inputStyle} />
          <input aria-label="Cc" value={cc} onChange={(e) => setCc(e.target.value)} placeholder="Cc" list="sos-mail-people" className={inputCls} style={inputStyle} />
          {showBcc ? <input aria-label="Bcc" value={bcc} onChange={(e) => setBcc(e.target.value)} placeholder="Bcc" list="sos-mail-people" className={inputCls} style={inputStyle} />
            : <button type="button" onClick={() => setShowBcc(true)} className="h-11 px-3 text-left text-[13px] font-medium" style={{ color: "var(--sos-text-2)" }}>Add Bcc</button>}
          <datalist id="sos-mail-people">{people.map((p) => <option key={p.email} value={p.email}>{p.name}</option>)}</datalist>
          <input aria-label="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" className={`${inputCls} sm:col-span-2`} style={inputStyle} />
          {askable && (calling || asked) && <div className="sm:col-span-2"><MailAi account={from} threadId={initial?.threadId || null} projectId={initial?.projectId} subject={subject} text={body} setText={setBody} setSubject={(s) => { if (!subject.trim()) setSubject(s); }} open={calling} setOpen={setCalling} toast={(t, a) => pushToast(t, "info", a)} /></div>}
          <textarea
            aria-label="Message"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={9}
            placeholder="Write your message…"
            className="sm:col-span-2 w-full px-3.5 py-3 rounded-[14px] border text-[14px] leading-relaxed resize-y"
            style={inputStyle}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input ref={picker} type="file" multiple hidden onChange={(e) => { const list = Array.from(e.target.files || []); e.target.value = ""; setFiles((f) => [...f, ...list]); }} />
          {askable && !asked && <button type="button" aria-expanded={calling} onClick={() => setCalling(!calling)} className="sos-pill-btn h-11 px-4 text-[13px] font-medium border inline-flex items-center gap-2" style={{ borderColor: "var(--sos-border)", color: "var(--sos-text-1)", background: "var(--sos-surface)" }}><PhoneCall className="w-4 h-4" /> Call an AI</button>}
          <button type="button" onClick={() => picker.current?.click()} className="sos-pill-btn h-11 px-4 text-[13px] font-medium border inline-flex items-center gap-2" style={{ borderColor: "var(--sos-border)", color: "var(--sos-text-1)", background: "var(--sos-surface)" }}><Paperclip className="w-4 h-4" /> Attach files</button>
          <button type="button" onClick={() => setDrive(true)} className="sos-pill-btn h-11 px-4 text-[13px] font-medium border inline-flex items-center gap-2" style={{ borderColor: "var(--sos-border)", color: "var(--sos-text-1)", background: "var(--sos-surface)" }}><HardDrive className="w-4 h-4" /> Link from Drive</button>
          {[...carry.map((c) => ({ key: c.attachment_id, name: c.filename, size: c.size, drop: () => setCarry((l) => l.filter((x) => x !== c)) })), ...files.map((f, i) => ({ key: f.name + i, name: f.name, size: f.size, drop: () => setFiles((l) => l.filter((x) => x !== f)) }))].map((f) => (
            <span key={f.key} className="inline-flex items-center gap-2 h-11 pl-3 pr-1 rounded-[12px] text-[13px] max-w-full" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }}>
              <span className="truncate max-w-[200px]">{f.name}</span><span style={{ color: "var(--sos-text-3)" }}>{fileSize(f.size)}</span>
              <button type="button" onClick={f.drop} className="w-9 h-9 grid place-items-center" aria-label={`Remove ${f.name}`}><X className="w-4 h-4" /></button>
            </span>
          ))}
        </div>
        {drive && <React.Suspense fallback={null}><DrivePicker onClose={() => setDrive(false)} onPick={(p) => { setDrive(false); if (p.file.webViewLink) setBody((b) => `${b}${b && !b.endsWith("\n") ? "\n" : ""}${p.file.name}: ${p.file.webViewLink}\n`); }} /></React.Suspense>}
        {fromAcct && !fromAcct.can_send && (
          <p className="text-[12px] px-3 py-2 rounded-[12px]" style={{ background: "var(--sos-warn-bg)", color: "var(--sos-warn-text)" }}>
            Reconnect {fromAcct.email} in Settings to allow sending — you can still save a draft.
          </p>
        )}
        {timing && <div className="lt-box"><LaterPicker title={waits ? "Choose a new time" : "When should it go out?"} busy={Boolean(busy)} onPick={(at) => void submit("later", at)} /></div>}
        <div className="flex flex-wrap justify-end gap-2 pt-1">
          {initial?.draftId && <button type="button" disabled={Boolean(busy)} onClick={() => void discard()} className="mr-auto h-11 px-3 text-[13px] font-medium inline-flex items-center gap-2" style={{ color: "var(--sos-danger-text)" }}><Trash2 className="w-4 h-4" /> Discard draft</button>}
          <button type="button" disabled={Boolean(busy)} onClick={() => submit("draft")} className="sos-pill-btn h-11 px-5 text-[14px] font-medium border disabled:opacity-50 inline-flex items-center gap-2" style={{ borderColor: "var(--sos-border)", color: "var(--sos-text-1)", background: "var(--sos-surface)" }}>
            {busy === "draft" && <Loader2 className="w-4 h-4 animate-spin" />} Save Draft
          </button>
          <button type="button" aria-expanded={timing} disabled={Boolean(busy) || (fromAcct && !fromAcct.can_send)} onClick={() => setTiming(!timing)} className="sos-pill-btn h-11 px-4 text-[14px] font-medium border disabled:opacity-50 inline-flex items-center gap-2" style={{ borderColor: "var(--sos-border)", color: "var(--sos-text-1)", background: "var(--sos-surface)" }}>
            {busy === "later" ? <Loader2 className="w-4 h-4 animate-spin" /> : <CalendarClock className="w-4 h-4" />} {waits ? "Change time" : "Send later"}
          </button>
          <button type="button" disabled={Boolean(busy) || (fromAcct && !fromAcct.can_send)} onClick={() => submit("send")} className="sos-pill-btn h-11 px-6 text-[14px] font-semibold text-[var(--sos-on-primary)] disabled:opacity-50 inline-flex items-center gap-2" style={{ background: "var(--sos-primary-fill)" }}>
            {busy === "send" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} {waits ? "Send now" : asked?.status === "proposed" && body.trim() ? "Approve and send" : "Send"}
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
};

import React, { useEffect, useMemo, useRef, useState } from "react";
import { PageHeader } from "../shell/PageHeader";
import { leadSla, leadStatus } from "./growthMetrics";
import "./growth.css";

export interface SubmissionItem {
  id: string;
  full_name: string;
  email: string;
  company?: string;
  budget?: string;
  grade_selected?: string;
  project_brief?: string;
  status?: string;
  created_at: string;
  source?: string;
  phone?: string;
  duration?: string;
}
export interface InquiriesTabProps {
  submissions: SubmissionItem[];
  onUpdateStatus: (id: string, status: string) => Promise<any>;
  onDeleteSubmission: (id: string) => Promise<boolean>;
}
const statuses = ["All", "New", "Replied", "Archived"] as const;
const date = (value: string) => Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString() : "Unknown";
const organic = (lead: SubmissionItem) => /^organic(?: search)?\b/i.test(lead.source || "");
export const InquiriesTab: React.FC<InquiriesTabProps> = ({ submissions, onUpdateStatus, onDeleteSubmission }) => {
  const [filter, setFilter] = useState<string>("All");
  const [search, setSearch] = useState("");
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [source, setSource] = useState("All sources");
  const [id, select] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [undoStatus, setUndoStatus] = useState<string>();
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(timer); }, []);
  const modal = useRef<HTMLDialogElement>(null);
  const lastButton = useRef<HTMLButtonElement | null>(null);
  const current = submissions.find((lead) => lead.id === id);
  const items = useMemo(() => submissions.map((lead) => ({ lead, status: leadStatus(lead.status), sla: leadSla(lead.created_at, lead.status, now) })), [submissions, now]);
  const filtered = items.filter(({ lead, status, sla }) =>
    (filter === "All" || status === filter) && (source !== "Organic search" || organic(lead)) &&
    (!overdueOnly || sla.state === "late") && [lead.full_name,lead.company,lead.email,lead.project_brief,lead.source].some(v => (v || "").toLowerCase().includes(search.trim().toLowerCase()))
  ).sort((a,b) => (Number(b.sla.state === "late") - Number(a.sla.state === "late")) || Date.parse(b.lead.created_at) - Date.parse(a.lead.created_at));
  const [limit, setLimit] = useState(50);
  const open = (lead: SubmissionItem, button: HTMLButtonElement) => {
    setMessage(""); setUndoStatus(undefined); select(lead.id); lastButton.current = button;
    modal.current?.showModal();
  };
  const close = () => modal.current?.close();
  const finish = () => { select(""); setMessage(""); if (lastButton.current?.isConnected) lastButton.current.focus(); };
  const update = async (status: string) => {
    if (!current || busy || leadStatus(current.status) === status) return;
    const previous = leadStatus(current.status); setBusy(true); setMessage("");
    try {
      if (!await onUpdateStatus(current.id,status)) throw Error();
      setUndoStatus(previous);
      setMessage(`Status updated to ${status}.`);
    } catch { setMessage("Status was not updated. Try again."); }
    finally { setBusy(false); }
  };
  async function remove() {
    if (!current || busy) return;
    setBusy(true);
    // Existing owner handler asks for confirmation and verifies deletion.
    // Native modal must close first so the host confirmation remains interactive.
    const target = current.id;
    close();
    try { await onDeleteSubmission(target); }
    finally { setBusy(false); }
  }
  return <section className="ad-growth">
    <PageHeader title="Leads" eyebrow="GROWTH / INBOX" />
    <p className="text-sm text-[var(--a-text-2)]">{items.filter(x=>x.status==="New").length} awaiting reply · {items.filter(x=>x.sla.state==="late").length} overdue · 24-hour target from receipt</p>
    <div className="flex flex-wrap gap-2 items-center">
      <input type="search" className="ad-growth-control flex-1 min-w-0" value={search} onChange={e=>{ setSearch(e.target.value); setLimit(50); }} aria-label="Search leads" placeholder="Name, company, email or brief" />
      <select className="ad-growth-control" value={filter} onChange={e=>{setFilter(e.target.value);setLimit(50);}} aria-label="Lead status">{statuses.map(s=><option key={s}>{s}</option>)}</select>
      <select className="ad-growth-control" value={source} onChange={e=>{setSource(e.target.value);setLimit(50);}} aria-label="Traffic source"><option>All sources</option><option>Organic search</option></select>
      <button type="button" className="ad-growth-button" aria-pressed={overdueOnly} onClick={()=>{setOverdueOnly(!overdueOnly);setLimit(50);}}>Overdue only</button>
    </div>
    {filtered.length ? <div className="ad-growth-table">
      <table><caption className="sr-only">Leads, most recent first with overdue replies prioritized</caption>
        <thead><tr><th scope="col">Lead</th><th scope="col">Status</th><th scope="col">Reply target</th><th scope="col">Received</th><th scope="col">Source</th><th scope="col">Budget</th></tr></thead>
        <tbody>{filtered.slice(0,limit).map(({lead,status,sla})=><tr key={lead.id}>
          <td><button className="min-h-10 text-start underline underline-offset-4 text-[var(--a-text)]" onClick={e=>open(lead,e.currentTarget)} type="button">{lead.full_name || "Unnamed lead"}</button>{lead.company && <small className="block text-[var(--a-text-2)]">{lead.company}</small>}</td>
          <td>{status}</td><td className={sla.state==="late" ? "ad-growth-danger font-semibold" : ""}>{sla.label}</td><td>{date(lead.created_at)}</td><td>{lead.source || "Unknown"}</td><td>{lead.budget || "—"}</td>
        </tr>)}</tbody>
      </table>
    </div> : <p className="rounded-xl border border-[var(--a-line)] p-5">{submissions.length ? "No leads match those filters. Clear your search or choose All." : "No leads yet. New submissions will land here."}</p>}
    {filtered.length > limit && <button type="button" className="ad-growth-button justify-self-start" onClick={()=>setLimit(limit+50)}>Show more ({filtered.length-limit} remaining)</button>}
    <dialog ref={modal} className="ad-growth-dialog" aria-labelledby="admin-lead-detail" onClose={finish}>
      {current && <div className="space-y-4">
        <header className="flex justify-between items-start gap-2"><div><h2 id="admin-lead-detail" className="text-xl font-semibold">{current.full_name || "Lead details"}</h2><p>{current.company || "Company not supplied"}</p></div><button type="button" className="ad-growth-button" onClick={close}>Close</button></header>
        <dl className="grid grid-cols-2 gap-3 break-words">{[
          ["Email",current.email],["Phone",current.phone],["Scope",current.grade_selected],["Budget",current.budget],["Timeline",current.duration],["Source",current.source],["Received",date(current.created_at)],["Reply target",leadSla(current.created_at,current.status,now).label]
        ].map(([label,value])=><div key={label}><dt className="text-xs text-[var(--a-text-2)]">{label}</dt><dd>{value || "—"}</dd></div>)}</dl>
        <div><h3 className="font-semibold">Project brief</h3><p className="whitespace-pre-wrap break-words">{current.project_brief || "Not supplied."}</p></div>
        <label className="flex items-center gap-2">Status <select className="ad-growth-control" value={leadStatus(current.status)} disabled={busy} onChange={e=>void update(e.target.value)}>
          {!(statuses as readonly string[]).includes(leadStatus(current.status)) && <option>{leadStatus(current.status)}</option>}
          {statuses.slice(1).map(s=><option key={s}>{s}</option>)}</select></label>
        <div className="flex flex-wrap items-center gap-3">
          {current.email && <a className="ad-growth-button" href={`mailto:${encodeURIComponent(current.email).replace(/%40/g,"@")}?subject=The%20Chanting%20Studio%20%E2%80%94%20Project%20Inquiry`}>Reply by email</a>}
          {current.email && <button type="button" className="ad-growth-button" onClick={()=>void navigator.clipboard.writeText(current.email).then(()=>setMessage("Email copied."),()=>setMessage("Clipboard unavailable."))}>Copy email</button>}
          <details className="relative"><summary className="ad-growth-button cursor-pointer">More actions</summary><button type="button" disabled={busy} className="ad-growth-button ad-growth-danger my-1" onClick={()=>void remove()}>Delete inquiry…</button></details>
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          {message && <p role="status">{message}</p>}
          {undoStatus && <button type="button" className="ad-growth-button" disabled={busy} onClick={()=>void update(undoStatus)}>Undo status change</button>}
        </div>
      </div>}
    </dialog>
  </section>;
};

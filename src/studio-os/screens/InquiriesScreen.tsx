/**
 * Inquiries — every lead (website form, mail, WhatsApp) in one clean list.
 * A lead is a project in status "lead". From here: reply, convert it into a
 * real client project (with portal access), or archive it.
 */
import React, { useState } from "react";
import { formatDistanceToNowStrict, parseISO } from "date-fns";
import { ArrowRight, Archive, CheckCircle2, Mail, MessageCircle, Phone, Search, Sparkles, X } from "lucide-react";
import { useStudioOS } from "../StudioOSContext";
import { INQUIRY_SEEN_KEY, useInquiries, type InquiryTab as Tab } from "../inquiries";
import { CredentialsModal, PortalLoginModal, type PortalLogin } from "../components/ClientManager";
import type { ClientContact, ProjectType, StudioProject } from "../types";
import { ThemedSelect } from "../../components/ThemedSelect";

const TYPES: { id: ProjectType; label: string }[] = [
  { id: "ad_film", label: "Ad film" },
  { id: "explainer", label: "Explainer" },
  { id: "music_video", label: "Music video" },
  { id: "series", label: "Series" },
  { id: "trailer", label: "Trailer" },
  { id: "reel", label: "Reel / social" },
];

const ago = (iso?: string) => {
  try {
    return iso ? `${formatDistanceToNowStrict(parseISO(iso))} ago` : "";
  } catch {
    return "";
  }
};

const btn = "h-9 px-3.5 rounded-full text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors";

export const InquiriesScreen: React.FC = () => {
  const { updateProject, updateTask, openProject, pushToast, supabaseSyncStatus } = useStudioOS();
  const rows = useInquiries();
  const live = supabaseSyncStatus === "synced";
  const [tab, setTab] = useState<Tab>("open");
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [converting, setConverting] = useState<(typeof rows)[number] | null>(null);
  const [loginFor, setLoginFor] = useState<ClientContact | null>(null);
  const [creds, setCreds] = useState<{ login: PortalLogin; name: string } | null>(null);

  // Opening the screen marks every current inquiry as seen (clears the Today alert).
  React.useEffect(() => {
    try {
      localStorage.setItem(INQUIRY_SEEN_KEY, JSON.stringify(rows.filter((r) => r.state === "open").map((r) => r.project.id)));
      window.dispatchEvent(new Event("sos-inquiries-seen"));
    } catch {
      /* ignore */
    }
  }, [rows]);

  const counts = { open: 0, converted: 0, archived: 0 } as Record<Tab, number>;
  rows.forEach((r) => (counts[r.state] += 1));
  const needle = q.trim().toLowerCase();
  const list = rows.filter(
    (r) =>
      r.state === tab &&
      (!needle ||
        [r.client?.name, r.client?.organisation, r.contact?.name, r.contact?.email, r.brief].some((v) => (v || "").toLowerCase().includes(needle)))
  );

  const archive = (r: (typeof rows)[number]) => {
    updateProject(r.project.id, { status: "lost" });
    pushToast("Inquiry archived.", "info", { label: "Undo", onClick: () => updateProject(r.project.id, { status: "lead" }) });
  };
  const markReplied = (r: (typeof rows)[number]) => {
    if (r.reply) updateTask(r.reply.id, { status: "done" });
    pushToast("Marked as replied.", "success");
  };

  return (
    <div className="space-y-6 max-w-[1100px]">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="sos-display text-[32px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Inquiries</h1>
          <p className="text-[14px]" style={{ color: "var(--sos-text-2)" }}>
            Leads from the website and mail. Reply, then convert the good ones into a client project.
          </p>
        </div>
        <label className="relative">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2" style={{ color: "var(--sos-text-3)" }} />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search name, company, brief"
            className="h-10 pl-9 pr-3 rounded-full border text-[14px] w-[260px]"
            style={{ borderColor: "var(--sos-border)", background: "var(--sos-surface)", color: "var(--sos-text-1)" }}
          />
        </label>
      </div>

      <div className="flex gap-1.5">
        {(["open", "converted", "archived"] as Tab[]).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className="h-9 px-4 rounded-full text-[13px] font-semibold"
            style={tab === t ? { background: "var(--sos-primary-fill)", color: "#fff" } : { background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }}
          >
            {t === "open" ? "New" : t === "converted" ? "Converted" : "Archived"} · {counts[t]}
          </button>
        ))}
      </div>

      {list.length === 0 && (
        <div className="sos-card p-10 text-center">
          <p className="text-[15px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
            {tab === "open" ? "No new inquiries." : tab === "converted" ? "Nothing converted yet." : "Nothing archived."}
          </p>
          <p className="text-[13px] mt-1" style={{ color: "var(--sos-text-3)" }}>
            Website form submissions land here automatically, with a push notification.
          </p>
        </div>
      )}

      <div className="space-y-2.5">
        {list.map((r) => {
          const expanded = openId === r.project.id;
          const name = r.contact?.name || r.client?.name || "Unknown";
          const org = r.client?.organisation && r.client.organisation !== name ? r.client.organisation : "";
          const wa = (r.contact?.whatsapp || r.contact?.phone || "").replace(/[^\d]/g, "");
          return (
            <div key={r.project.id} className="sos-card p-4 sm:p-5">
              <button type="button" onClick={() => setOpenId(expanded ? null : r.project.id)} className="w-full text-left flex items-start gap-4">
                <div
                  className="w-11 h-11 rounded-full shrink-0 flex items-center justify-center text-[15px] font-semibold"
                  style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }}
                >
                  {name.slice(0, 1).toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-[16px] font-semibold" style={{ color: "var(--sos-text-1)" }}>{name}</span>
                    {org && <span className="text-[14px]" style={{ color: "var(--sos-text-2)" }}>· {org}</span>}
                    {r.state === "open" && (
                      <span
                        className="text-[11px] font-semibold px-2 py-0.5 rounded-full"
                        style={r.replied ? { background: "var(--sos-ok-bg)", color: "var(--sos-ok-text)" } : { background: "var(--sos-primary-fill)", color: "#fff" }}
                      >
                        {r.replied ? "Replied" : "Needs reply"}
                      </span>
                    )}
                    {r.budget && <span className="text-[12px] px-2 py-0.5 rounded-full" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }}>{r.budget}</span>}
                  </div>
                  <p className={`text-[14px] mt-1 ${expanded ? "whitespace-pre-wrap" : "line-clamp-2"}`} style={{ color: "var(--sos-text-2)" }}>
                    {r.brief || "No brief given."}
                  </p>
                </div>
                <span className="text-[12px] shrink-0 pt-1" style={{ color: "var(--sos-text-3)" }}>{ago(r.when)}</span>
              </button>

              {expanded && (
                <div className="mt-4 pt-4 border-t flex flex-wrap items-center gap-2" style={{ borderColor: "var(--sos-border)" }}>
                  {r.contact?.email && (
                    <a className={btn} style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }} href={`mailto:${r.contact.email}?subject=${encodeURIComponent("Your project with The Chanting Studio")}`}>
                      <Mail className="w-4 h-4" /> {r.contact.email}
                    </a>
                  )}
                  {r.contact?.phone && (
                    <a className={btn} style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }} href={`tel:${r.contact.phone}`}>
                      <Phone className="w-4 h-4" /> {r.contact.phone}
                    </a>
                  )}
                  {wa.length >= 10 && (
                    <a className={btn} style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }} href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer">
                      <MessageCircle className="w-4 h-4" /> WhatsApp
                    </a>
                  )}
                  <span className="flex-1" />
                  {r.state === "open" ? (
                    <>
                      {!r.replied && r.reply && (
                        <button type="button" disabled={!live} className={btn} style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }} onClick={() => markReplied(r)}>
                          <CheckCircle2 className="w-4 h-4" /> Mark replied
                        </button>
                      )}
                      <button type="button" disabled={!live} className={btn} style={{ color: "var(--sos-text-3)" }} onClick={() => archive(r)}>
                        <Archive className="w-4 h-4" /> Archive
                      </button>
                      <button type="button" disabled={!live} className={btn} style={{ background: "var(--sos-primary-fill)", color: "#fff" }} onClick={() => setConverting(r)}>
                        <Sparkles className="w-4 h-4" /> Convert to client
                      </button>
                    </>
                  ) : r.state === "archived" ? (
                    <button type="button" disabled={!live} className={btn} style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }} onClick={() => updateProject(r.project.id, { status: "lead" })}>
                      Restore
                    </button>
                  ) : (
                    <button type="button" className={btn} style={{ background: "var(--sos-primary-fill)", color: "#fff" }} onClick={() => openProject(r.project.id)}>
                      Open project <ArrowRight className="w-4 h-4" />
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {converting && (
        <ConvertModal
          row={converting}
          onClose={() => setConverting(null)}
          onDone={(withPortal) => {
            const r = converting;
            setConverting(null);
            setTab("converted");
            pushToast(`${r.client?.name || "Client"} is now a client project.`, "success", { label: "Open", onClick: () => openProject(r.project.id) });
            if (withPortal && r.contact) setLoginFor(r.contact);
          }}
        />
      )}
      {loginFor && <PortalLoginModal open contact={loginFor} onClose={() => setLoginFor(null)} onDone={(login, name) => setCreds({ login, name })} />}
      {creds && <CredentialsModal login={creds.login} name={creds.name} onClose={() => setCreds(null)} />}
    </div>
  );
};

const ConvertModal: React.FC<{
  row: ReturnType<typeof useInquiries>[number];
  onClose: () => void;
  onDone: (withPortal: boolean) => void;
}> = ({ row, onClose, onDone }) => {
  const { updateProject, updateTask, addTask } = useStudioOS();
  const base = row.client?.organisation || row.client?.name || "New client";
  const [title, setTitle] = useState(row.project.title.replace(/\s*— inquiry$/, "") || base);
  const [type, setType] = useState<ProjectType>(row.project.type || "ad_film");
  const [status, setStatus] = useState<"quoted" | "active">("quoted");
  const [fee, setFee] = useState("");
  const [deadline, setDeadline] = useState("");
  const [portal, setPortal] = useState(Boolean(row.contact?.email));
  const [kickoff, setKickoff] = useState(true);

  const submit = () => {
    const patch: Partial<StudioProject> = { title: title.trim() || base, type, status, portal_visible: portal };
    if (fee && Number(fee) > 0) patch.fee_amount = Number(fee);
    if (deadline) patch.hard_deadline = deadline;
    updateProject(row.project.id, patch);
    if (row.reply && row.reply.status !== "done") updateTask(row.reply.id, { status: "done" });
    if (kickoff) {
      const steps = status === "quoted" ? ["Send quote and scope", "Confirm brief and references"] : ["Kick-off call", "Confirm brief and references", "Share first treatment"];
      steps.forEach((t) => addTask({ project_id: row.project.id, title: t, type: "task", status: "todo", priority: "normal", estimate_hours: 1, is_in_now: false } as any));
    }
    onDone(portal);
  };

  const field = "w-full h-10 px-3 rounded-[12px] border text-[14px]";
  const fieldStyle = { borderColor: "var(--sos-border)", background: "var(--sos-surface)", color: "var(--sos-text-1)" };
  const label = "text-[12px] font-semibold mb-1 block";
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4" style={{ background: "rgba(0,0,0,.45)" }} onClick={onClose}>
      <div className="sos-card w-full max-w-[520px] p-6 space-y-4" style={{ background: "var(--sos-surface)" }} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[20px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Convert to client</h2>
            <p className="text-[13px]" style={{ color: "var(--sos-text-3)" }}>{base} becomes a client project. The brief stays on it.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" style={{ color: "var(--sos-text-3)" }}><X className="w-5 h-5" /></button>
        </div>
        <div>
          <label className={label} style={{ color: "var(--sos-text-2)" }}>Project name</label>
          <input className={field} style={fieldStyle} value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={label} style={{ color: "var(--sos-text-2)" }}>Type</label>
            <ThemedSelect className={field} style={fieldStyle} value={type} onChange={(e) => setType(e.target.value as ProjectType)}>
              {TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            </ThemedSelect>
          </div>
          <div>
            <label className={label} style={{ color: "var(--sos-text-2)" }}>Stage</label>
            <ThemedSelect className={field} style={fieldStyle} value={status} onChange={(e) => setStatus(e.target.value as any)}>
              <option value="quoted">Quoting</option>
              <option value="active">Confirmed, in production</option>
            </ThemedSelect>
          </div>
          <div>
            <label className={label} style={{ color: "var(--sos-text-2)" }}>Fee (optional)</label>
            <input className={field} style={fieldStyle} inputMode="numeric" value={fee} onChange={(e) => setFee(e.target.value.replace(/[^\d]/g, ""))} placeholder="₹" />
          </div>
          <div>
            <label className={label} style={{ color: "var(--sos-text-2)" }}>Deadline (optional)</label>
            <input type="date" className={field} style={fieldStyle} value={deadline} onChange={(e) => setDeadline(e.target.value)} />
          </div>
        </div>
        <label className="flex items-center gap-2 text-[14px]" style={{ color: "var(--sos-text-1)" }}>
          <input type="checkbox" checked={kickoff} onChange={(e) => setKickoff(e.target.checked)} /> Add first tasks ({status === "quoted" ? "quote, brief" : "kick-off, brief, treatment"})
        </label>
        <label className="flex items-center gap-2 text-[14px]" style={{ color: row.contact?.email ? "var(--sos-text-1)" : "var(--sos-text-3)" }}>
          <input type="checkbox" disabled={!row.contact?.email} checked={portal} onChange={(e) => setPortal(e.target.checked)} /> Give {row.contact?.name || "the client"} portal access
        </label>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className={btn} style={{ color: "var(--sos-text-2)" }}>Cancel</button>
          <button type="button" onClick={submit} className={btn} style={{ background: "var(--sos-primary-fill)", color: "#fff" }}>
            <Sparkles className="w-4 h-4" /> Convert
          </button>
        </div>
      </div>
    </div>
  );
};

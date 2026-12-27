import { StudioActionOverflow } from "../components/StudioActionOverflow";
/**
 * Clients — three views over the same data:
 *  - Cards (collapsible), List (compact rows that expand), Directory (search +
 *    full client file with portal messages). Search and filters apply to all.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Receipt } from "../../review/Receipt";
import { chatDay, chatQuotePreview, usePortalChatSignal, useVisibleChatReads } from "../../review/portalChat";
import { GmailScanButton } from "../components/GmailScanButton";
import { AnimatePresence, motion } from "motion/react";
import { formatDistanceToNowStrict, parseISO } from "date-fns";
import {
  ArrowRightLeft,
  ChevronDown,
  Globe,
  KeyRound,
  LayoutGrid,
  List as ListIcon,
  Lock,
  MessageSquare,
  PanelsTopLeft,
  Pencil,
  Paperclip,
  Plus,
  Reply,
  Search,
  Send,
  X,
} from "lucide-react";
import { studioApi } from "../api";
import { supabase } from "../../lib/supabase";
import { useStudioOS } from "../StudioOSContext";
import { describeTimezone, shortTimezoneLabel, suggestedTimezone } from "../timezones";
import { ClientFormModal, ContactFormModal, CredentialsModal, PortalLoginModal, type PortalLogin } from "../components/ClientManager";
import { PortalDirectoryMove } from "../components/PortalDirectoryMove";
import { projectClientDirectory } from "../portalDirectory";
import { ActivePill, EASE } from "../motion";
import type { ClientContact, StudioClient } from "../types";

type View = "cards" | "list" | "directory";
type Filter = "all" | "active" | "portal" | "waiting" | "unread" | "hidden" | "demo";
const VIEW_KEY = "sos_clients_view";
import { CLIENT_FOCUS_KEY } from "../components/ClientPulse";
import { ThemedSelect } from "../../components/ThemedSelect";
import { askConfirm, askPrompt, askAlert } from "../../components/ConfirmDialog";

interface PortalMessage {
  id: string;
  client_id: string;
  project_id: string | null;
  body: string;
  from_studio: boolean;
  author_name: string | null;
  created_at: string;
  read_by_studio_at: string | null;
  read_by_client_at: string | null;
  delivered_to_client_at?: string | null;
  delivered_to_studio_at?: string | null;
  parent_id?: string | null;
  subject?: string | null;
  attachments?: Array<{path: string; name: string}>;
}
type ClientChatFocus = { clientId: string; messageId: string; version: number };
const CHAT_FOCUS_KEY = "sos_client_feedback_message";
const CHAT_FOCUS_EVENT = "sos:client-feedback-route";
const MESSAGE_COLUMNS = "id, client_id, project_id, body, from_studio, author_name, created_at, read_by_studio_at, read_by_client_at, delivered_to_client_at, delivered_to_studio_at, parent_id, subject, attachments";

// ---------------------------------------------------------------------------
// Shared: one client's details (contacts + portal logins + projects)
// ---------------------------------------------------------------------------
interface Actions {
  live: boolean;
  canMove: boolean;
  onMove: (ct: ClientContact) => void;
  scopedClientName: (id: string) => string;
  onEditContact: (clientId: string, ct: ClientContact | null) => void;
  onLogin: (ct: ClientContact) => void;
  onEmailLink: (ct: ClientContact) => void;
  onRevoke: (ct: ClientContact) => void;
  onRemoveContact: (ct: ClientContact) => void;
  inviting: string | null;
}

const smallBtn = "shrink-0 inline-flex items-center gap-1 px-2.5 h-8 rounded-full text-[11px] font-semibold disabled:opacity-50";
const softStyle = { background: "var(--sos-surface)", color: "var(--sos-text-2)" };

const ClientDetail: React.FC<{ client: StudioClient; actions: Actions }> = ({ client: c, actions: a }) => {
  const { projects, openProject } = useStudioOS();
  const clientProjects = projects.filter((p) => p.client_id === c.id);
  const preservedScopes = new Set(c.contacts.filter((contact) => contact.is_portal_user && contact.client_id !== c.id).map((contact) => contact.client_id));
  const sharedProjects = projects.filter((p) => p.client_id && preservedScopes.has(p.client_id) && p.portal_visible &&
    ["lead", "quoted", "active", "on_hold", "parked", "delivered", "paid"].includes(p.status));
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 text-[12px]">
        <div className="sos-tile p-3">
          <p style={{ color: "var(--sos-text-3)" }}>Approval time</p>
          <p className="font-semibold sos-tabular" style={{ color: "var(--sos-text-1)" }}>{c.avg_approval_latency_days} working days</p>
        </div>
        <div className="sos-tile p-3">
          <p style={{ color: "var(--sos-text-3)" }}>Time zone · billing</p>
          {(() => {
            const d = describeTimezone(c.timezone);
            const hint = suggestedTimezone(c);
            return (
              <>
                <p className="font-semibold truncate" style={{ color: "var(--sos-text-1)" }} title={d.tz}>
                  {d.city}{d.country ? `, ${d.country}` : ""}{d.offset ? ` · ${d.offset}` : ""} · {c.currency}
                </p>
                {hint && (
                  <p className="mt-0.5" style={{ color: "var(--sos-amber, #9A3412)" }}>
                    Still on the India default; the contact's phone suggests {shortTimezoneLabel(hint)}. Edit the client to set it.
                  </p>
                )}
              </>
            );
          })()}
        </div>
      </div>

      <div className="space-y-2">
        {c.contacts.length === 0 && <p className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>No contacts yet.</p>}
        {c.contacts.map((ct) => (
          <div key={ct.id} className="rounded-[14px] p-2.5 space-y-1.5" style={{ background: "var(--sos-surface-2)" }}>
            <div className="flex items-start justify-between gap-2">
              <button type="button" disabled={!a.live} onClick={() => a.onEditContact(ct.client_id, ct)} className="text-left min-w-0">
                <p className="text-[13px] font-semibold truncate" style={{ color: "var(--sos-text-1)" }}>
                  {ct.name} {ct.role ? <span className="font-normal" style={{ color: "var(--sos-text-3)" }}>· {ct.role}</span> : null}
                </p>
                <p className="text-[12px] truncate" style={{ color: ct.email ? "var(--sos-text-2)" : "var(--sos-text-3)" }}>
                  {ct.email || "No email"}
                  {ct.phone ? ` · ${ct.phone}` : ""}
                </p>
              </button>
              {ct.is_portal_user && (
                <span
                  className="shrink-0 text-[11px] font-semibold px-2 py-0.5 rounded-full"
                  style={{ background: "var(--sos-ok-bg)", color: "var(--sos-ok-text)" }}
                  title={ct.portal_last_login_at ? `Last signed in ${formatDistanceToNowStrict(parseISO(ct.portal_last_login_at), { addSuffix: true })}` : "Not signed in yet"}
                >
                  {ct.portal_login_id || "Portal ✓"}
                </span>
              )}
            </div>
            {ct.directory_client_id && (
              <p className="text-[11px]" style={{ color: "var(--sos-text-3)" }}>
                Portal data stays with <strong>{a.scopedClientName(ct.client_id)}</strong>. No access to {c.name} was granted by this move.
              </p>
            )}
            {a.live && (
              <div className="flex flex-wrap gap-1.5">
                <button type="button" onClick={() => a.onEditContact(ct.client_id, ct)} className={smallBtn} style={softStyle} aria-label={`Edit ${ct.name}`}>
                  <Pencil className="w-3 h-3" /> {ct.email ? "Edit" : "Add email"}
                </button>
                <button type="button" onClick={() => a.onLogin(ct)} className={smallBtn} style={softStyle}>
                  <KeyRound className="w-3 h-3" /> {ct.portal_login_id && ct.is_portal_user ? "Reset password" : "Create portal login"}
                </button>
                {ct.email && (
                  <button type="button" disabled={a.inviting === ct.id} onClick={() => a.onEmailLink(ct)} className={smallBtn} style={softStyle}>
                    <Send className="w-3 h-3" /> Email link
                  </button>
                )}
                {ct.is_portal_user && (
                  <button type="button" onClick={() => a.onRevoke(ct)} className={smallBtn} style={softStyle}>
                    Turn off portal
                  </button>
                )}
                {a.canMove && (ct.is_portal_user || ct.directory_client_id) && (
                  <button type="button" onClick={() => a.onMove(ct)} className={smallBtn} style={softStyle} title="Move this login’s listing without changing its portal access">
                    <ArrowRightLeft className="w-3 h-3" /> Move portal
                  </button>
                )}
                {ct.is_portal_user && (
                  <ThemedSelect
                    defaultValue={ct.portal_role || "admin"}
                    onChange={async (e) => {
                      const role = e.target.value;
                      const { error } = (await supabase?.from("studio_client_contacts").update({ portal_role: role }).eq("id", ct.id)) || {};
                      if (error) return void askAlert(error.message);
                      ct.portal_role = role as any;
                      e.target.blur();
                    }}
                    className="h-7 px-2 rounded-full border text-[11px] font-semibold"
                    style={{ borderColor: "var(--sos-border)", color: "var(--sos-text-2)", background: "var(--sos-surface)" }}
                    title="Portal permission: Admin (everything) · Approver (approve, comment, no invoices) · Reviewer (comment only) · Finance (invoices only) · Viewer (read only)"
                    aria-label="Portal permission"
                  >
                    <option value="admin">Admin</option>
                    <option value="approver">Approver</option>
                    <option value="reviewer">Reviewer</option>
                    <option value="finance">Finance</option>
                    <option value="viewer">Viewer</option>
                  </ThemedSelect>
                )}
                <StudioActionOverflow label={"More actions for " + ct.name} actions={[
                  { label: "Remove contact", tone: "danger", run: () => a.onRemoveContact(ct) },
                ]} />
              </div>
            )}
          </div>
        ))}
        {a.live && !c.directory_archived_at && (
          <button type="button" onClick={() => a.onEditContact(c.id, null)} className="text-[12px] font-semibold inline-flex items-center gap-1" style={{ color: "var(--sos-primary)" }}>
            <Plus className="w-3.5 h-3.5" /> Add contact
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-1.5 pt-2 border-t" style={{ borderColor: "var(--sos-border)" }}>
        {clientProjects.map((p) => (
          <button key={p.id} type="button" onClick={() => openProject(p.id)} className="px-2.5 py-1 rounded-full text-[12px] font-semibold" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }}>
            {p.emoji} {p.code}
          </button>
        ))}
        {clientProjects.length === 0 && <span className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>No projects yet</span>}
      </div>
      {sharedProjects.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold" style={{ color: "var(--sos-text-3)" }}>Existing portal project access:</span>
          {sharedProjects.map((p) => (
            <button key={p.id} type="button" onClick={() => openProject(p.id)} className="px-2.5 py-1 rounded-full text-[11px] font-semibold"
              style={{ background: "var(--sos-violet-soft)", color: "var(--sos-primary)" }} title={`Existing login access only; project stays under ${a.scopedClientName(p.client_id!)}`}>
              {p.emoji} {p.code} · {p.title}
            </button>
          ))}
          <p className="basis-full text-[11px]" style={{ color: "var(--sos-text-3)" }}>Only the moved logins keep this access. New logins under {c.name} do not inherit it.</p>
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Messages with a client (Directory view)
// ---------------------------------------------------------------------------
const ClientMessages: React.FC<{ client: StudioClient; messages: PortalMessage[]; onSent: () => void; focus?: ClientChatFocus }> = ({ client, messages, onSent, focus }) => {
  const { pushToast, projects, isOwner } = useStudioOS();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [replyId, setReplyId] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const pane = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const stayAtBottom = useRef(true);
  const thread = useMemo(() => messages.filter((m) => m.client_id === client.id).sort((a, b) => a.created_at.localeCompare(b.created_at)), [messages, client.id]);
  const hasPortal = client.contacts.some((c) => c.is_portal_user);
  const reply = thread.find((m) => m.id === replyId) || null;
  const unread = thread.filter((m) => !m.from_studio && !m.read_by_studio_at).map((m) => m.id).join(",");
  const chat = usePortalChatSignal(supabase, isOwner && hasPortal ? client.id : undefined, "studio", onSent);
  const targetInThread = !!focus && thread.some((m) => m.id === focus.messageId);
  useEffect(() => {
    if (!focus || !targetInThread) return;
    stayAtBottom.current = false;
    setHighlight(focus.messageId);
    const move = window.setTimeout(() => {
      pane.current?.querySelector<HTMLElement>(`[data-chat-message="${focus.messageId}"]`)?.scrollIntoView({ block: "center", inline: "nearest" });
    }, 230);
    const clear = window.setTimeout(() => setHighlight(null), 4600);
    return () => {window.clearTimeout(move);window.clearTimeout(clear);};
  }, [focus, targetInThread]);

  useVisibleChatReads(pane, isOwner ? unread : "", async (ids) => {
    if (!supabase || !isOwner) return false;
    const { error } = await supabase.rpc("studio_chat_receipts",{p_ids:ids,p_client:client.id,p_read:true});
    if (!error) onSent();
    return !error;
  }, client.id);
  useEffect(() => {
    if (pane.current && stayAtBottom.current) pane.current.scrollTop = pane.current.scrollHeight;
  }, [client.id, thread.at(-1)?.id]);

  const chooseReply = (m: PortalMessage) => {
    chat.stopTyping();
    setReplyId((m.parent_id && thread.find((row) => row.id === m.parent_id)?.id) || m.id);
    input.current?.focus();
  };
  const openAttachment = async (path: string) => {
    if (!supabase || !path.startsWith(`${client.id}/`)) return;
    const { data, error } = await supabase.storage.from("client-uploads").createSignedUrl(path, 600);
    if (error || !data?.signedUrl) return pushToast("Could not open this attachment.", "warn");
    window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  };

  const send = async () => {
    if (!supabase || !text.trim() || busy || !isOwner || !hasPortal) return;
    if (replyId && !reply) return pushToast("That conversation changed. Pick a message to reply to again.", "warn");
    chat.stopTyping();
    setBusy(true);
    const { error } = await supabase.from("studio_portal_messages").insert({
      client_id: client.id, body: text.trim(), from_studio: true, author_name: "The Chanting Studio",
      parent_id: reply?.id ?? null, project_id: reply?.project_id ?? null, subject: reply?.subject ?? null,
    });
    setBusy(false);
    if (error) return pushToast(error.message, "warn");
    setText("");
    stayAtBottom.current = true;
    onSent();
  };

  return (
    <div className="sos-chat-readable space-y-2">
      <div ref={pane} onScroll={(e) => {const p=e.currentTarget;stayAtBottom.current=p.scrollHeight-p.scrollTop-p.clientHeight<90;}} className="sos-chat-pane max-h-[52dvh] overflow-y-auto overscroll-contain space-y-1.5">
        {thread.length === 0 && (
          <p className="py-2 text-[13px]" style={{ color: "var(--sos-text-3)" }}>
            {hasPortal ? "No messages yet. Clients can write to you from the portal; your replies show there." : "Give a contact a portal login to start messaging."}
          </p>
        )}
        {thread.map((m, index) => {
          const proj = projects.find((p) => p.id === m.project_id);
          const day = chatDay(m.created_at);
          const splitDay = index === 0 || day !== chatDay(thread[index-1].created_at);
          const parent = m.parent_id && thread.find((row) => row.id === m.parent_id);
          return (
            <React.Fragment key={m.id}>{splitDay && <p className="w-fit mx-auto rounded-full px-2.5 py-1 text-[11px] font-semibold" style={{ background:"var(--sos-chat-in)", color:"var(--sos-chat-meta)" }}>{day}</p>}
            <div data-chat-message={m.id} className={`sos-chat-line ${isOwner && hasPortal ? "sos-chat-line--actions" : ""} ${m.from_studio ? "justify-end" : "justify-start"}`}>
              <div
                className={`sos-chat-bubble px-2.5 sm:px-3 py-1.5 rounded-[14px] text-[13px] ${m.from_studio ? "rounded-br-[5px]" : "rounded-bl-[5px]"}${highlight === m.id ? " outline outline-2 outline-[var(--sos-primary)] -outline-offset-2" : ""}`}
                style={{ background: m.from_studio ? "var(--sos-chat-out)" : "var(--sos-chat-in)", color:"var(--sos-text-1)" }}
              >
                {!m.from_studio && <p className="text-[11px] font-semibold mb-0.5" style={{ color:"var(--sos-chat-meta)" }}>{m.author_name || "Client"}</p>}
                {(parent || m.subject) && <p className="sos-chat-quote text-[11px] font-semibold mb-0.5" style={{ color:"var(--sos-primary)" }}>{parent ? `Reply · ${chatQuotePreview(parent.subject || parent.body)}` : chatQuotePreview(m.subject)}</p>}
                <p className="whitespace-pre-wrap leading-snug">{m.body}</p>
                {!!m.attachments?.length && <div className="min-w-0 flex flex-wrap gap-1 mt-1">{m.attachments.map((attachment) => <button type="button" key={attachment.path} onClick={() => void openAttachment(attachment.path)} className="sos-chat-attachment inline-flex items-center gap-1.5 rounded-full px-2 h-7 text-[11px]" title={attachment.name} style={{ background:"var(--sos-surface)", color:"var(--sos-primary)" }}><Paperclip className="w-3.5 h-3.5 shrink-0" /><span className="min-w-0 truncate">{attachment.name}</span></button>)}</div>}
                <p className="text-[10px] mt-0.5 flex justify-end flex-wrap items-center gap-x-1.5 leading-tight" style={{ color:"var(--sos-chat-meta)" }}>
                  <span className="min-w-0">
                    {proj ? `${proj.code} · ` : ""}{new Date(m.created_at).toLocaleTimeString([], {hour:"numeric",minute:"2-digit"})}
                  </span>
                  {m.from_studio && <Receipt read={m.read_by_client_at} delivered={m.delivered_to_client_at} />}
                </p>
              </div>
              {isOwner && hasPortal && <button type="button" onClick={() => chooseReply(m)} className="shrink-0 w-8 h-8 rounded-full flex items-center justify-center" style={{ color:"var(--sos-chat-meta)" }} aria-label="Reply in this conversation"><Reply className="w-3.5 h-3.5" /></button>}
            </div></React.Fragment>
          );
        })}
      </div>
      {hasPortal && isOwner && (
        <div className="space-y-1.5">
          {chat.remoteTyping && <p role="status" className="sos-chat-typing text-[11px]">Client is typing…</p>}
          {reply && <div className="min-w-0 flex items-center gap-2 rounded-lg pl-2.5 pr-1 text-[11px]" style={{ background:"var(--sos-surface-2)",color:"var(--sos-text-2)" }}><span className="sos-chat-quote flex-1">Replying to: {chatQuotePreview(reply.subject || reply.body)}</span><button type="button" className="shrink-0 grid place-items-center w-8 h-8" onClick={() => {chat.stopTyping();setReplyId(null);}} aria-label="Cancel reply"><X className="w-4 h-4" /></button></div>}
          <div className="min-w-0 grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
          <textarea
            ref={input}
            value={text}
            aria-label="Message"
            maxLength={8000}
            onChange={(e) => {setText(e.target.value);chat.signalTyping(reply?.id || null,Boolean(e.target.value.trim()));}}
            onBlur={chat.stopTyping}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.altKey && !e.nativeEvent.isComposing) {e.preventDefault();void send();}
            }}
            rows={2}
            placeholder={reply ? "Write a reply…" : `Message ${client.name}…`}
            className="min-w-0 w-full px-2.5 py-1.5 rounded-[14px] border text-[14px] resize-none"
            style={{ background: "var(--sos-surface-2)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" }}
          />
          <button type="button" disabled={busy || !text.trim()} onClick={send} className="w-11 h-11 rounded-full flex items-center justify-center text-white disabled:opacity-40 shrink-0" style={{ background: "var(--sos-primary-fill)", color: "var(--sos-on-primary)" }} aria-label="Send reply">
            <Send className="w-4 h-4" />
          </button>
          </div>
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------
export const ClientsScreen: React.FC = () => {
  const { clients: sourceClients, projects, gates, pushToast, reloadFromCloud, supabaseSyncStatus, isOwner } = useStudioOS();
  const live = supabaseSyncStatus === "synced";
  const clients = useMemo(() => projectClientDirectory(sourceClients), [sourceClients]);
  const activeCount = clients.filter((c) => !c.directory_archived_at && !c.is_demo).length;
  const [viewKey] = useState(() => { try { return localStorage.getItem("tcs_studio_os_theme") === "callboard" ? `${VIEW_KEY}-board` : VIEW_KEY; } catch { return VIEW_KEY; } });
  const [view, setView] = useState<View>(() => {
    try { // Call Board opens on the list with the client beside it.
      return (localStorage.getItem(viewKey) as View) || (viewKey === VIEW_KEY ? "cards" : "directory");
    } catch {
      return "cards";
    }
  });
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const [inviting, setInviting] = useState<string | null>(null);
  const [clientForm, setClientForm] = useState<{ client: StudioClient | null } | null>(null);
  const [contactForm, setContactForm] = useState<{ clientId: string; contact: ClientContact | null } | null>(null);
  const [loginFor, setLoginFor] = useState<ClientContact | null>(null);
  const [moveFor, setMoveFor] = useState<ClientContact | null>(null);
  const [creds, setCreds] = useState<{ login: PortalLogin; name: string } | null>(null);
  const [messages, setMessages] = useState<PortalMessage[]>([]);
  const [chatFocus, setChatFocus] = useState<ClientChatFocus>();
  const [pendingClientFocus, setPendingClientFocus] = useState<string>();

  useEffect(() => {
    try {
      localStorage.setItem(viewKey, view);
    } catch {
      /* ignore */
    }
  }, [view]);

  // Deep link from a "Message from …" update: open that client in Directory.
  useEffect(() => {
    const consume = () => {
      try {
        const params = new URLSearchParams(window.location.search);
        const uid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
        const fromUrl = params.get("feedbackClient");
        const msgFromUrl = params.get("feedbackMessage");
        const clientId = sessionStorage.getItem(CLIENT_FOCUS_KEY) || (fromUrl && uid.test(fromUrl) ? fromUrl : null);
        if (!clientId) return;
        const marker = sessionStorage.getItem(CHAT_FOCUS_KEY) || (msgFromUrl && uid.test(msgFromUrl) ? `message:${msgFromUrl}` : null);
        if (fromUrl) {
          params.delete("feedbackClient");
          params.delete("feedbackMessage");
          const keep = params.toString();
          window.history.replaceState(window.history.state, "", window.location.pathname + (keep ? `?${keep}` : ""));
        }
        sessionStorage.removeItem(CLIENT_FOCUS_KEY);
        sessionStorage.removeItem(CHAT_FOCUS_KEY);
        const messageId = /^message:([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.exec(marker || "")?.[1]?.toLowerCase();
        setChatFocus(messageId ? { clientId, messageId, version: Date.now() } : undefined);
        setPendingClientFocus(clientId);
      } catch { /* optional session storage */ }
    };
    consume();
    window.addEventListener(CHAT_FOCUS_EVENT, consume);
    return () => window.removeEventListener(CHAT_FOCUS_EVENT, consume);
  }, []);
  useEffect(() => {
    if (!pendingClientFocus) return;
    const target = sourceClients.find((c) => c.id === pendingClientFocus);
    if (!target) return;
    setQuery("");
    setFilter(target.directory_archived_at ? "hidden" : "all");
    setSelected(target.id);
    setView("directory");
    setPendingClientFocus(undefined);
  }, [pendingClientFocus, sourceClients]);

  const messageLoadVersion = useRef(0);
  const loadMessages = useCallback(async () => {
    if (!supabase || !live || !isOwner) return;
    const version = ++messageLoadVersion.current;
    const { data } = await supabase
      .from("studio_portal_messages")
      .select(MESSAGE_COLUMNS)
      .is("archived_at", null)
      .order("created_at", { ascending: false })
      .limit(500);
    const list = (data || []) as PortalMessage[];
    // A notification can point to a message older than the latest shared 500.
    if (chatFocus && !list.some((m) => m.id === chatFocus.messageId && m.client_id === chatFocus.clientId)) {
      const { data: exact } = await supabase.from("studio_portal_messages")
        .select(MESSAGE_COLUMNS).eq("id", chatFocus.messageId).eq("client_id", chatFocus.clientId).is("archived_at", null).maybeSingle();
      if (exact) list.push(exact as PortalMessage);
    }
    if (version !== messageLoadVersion.current) return;
    setMessages(list);
    // Client messages have reached the studio → "Delivered" on the client's side.
    const undelivered = list.filter((m) => !m.from_studio && !m.delivered_to_studio_at).map((m) => m.id);
    if (undelivered.length) void supabase.rpc("studio_chat_receipts",{p_ids:undelivered.slice(0,500),p_client:null,p_read:false}).then(() => {});
  }, [chatFocus,live,isOwner]);
  useEffect(() => {
    loadMessages();
    if (!supabase || !live || !isOwner) return;
    const ch = supabase.channel("clients-messages").on("postgres_changes", { event: "*", schema: "public", table: "studio_portal_messages" }, () => loadMessages()).subscribe();
    return () => {
      supabase?.removeChannel(ch);
    };
  }, [loadMessages,live,isOwner]);

  const stats = useMemo(() => {
    const m = new Map<string, { active: number; waiting: number; portal: boolean; unread: number; lastMsg?: string }>();
    for (const c of clients) {
      const ps = projects.filter((p) => p.client_id === c.id);
      const active = ps.filter((p) => ["active", "on_hold", "quoted"].includes(p.status)).length;
      const waiting = gates.filter((g) => g.status === "waiting_on_client" && ps.some((p) => p.id === g.project_id)).length;
      const msgs = messages.filter((x) => x.client_id === c.id);
      m.set(c.id, {
        active,
        waiting,
        portal: c.contacts.some((ct) => ct.is_portal_user),
        unread: msgs.filter((x) => !x.from_studio && !x.read_by_studio_at).length,
        lastMsg: msgs[0]?.created_at,
      });
    }
    return m;
  }, [clients, projects, gates, messages]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return clients
      .filter((c) => {
        if (Boolean(c.directory_archived_at) !== (filter === "hidden")) return false;
        const s = stats.get(c.id)!;
        if (filter === "demo" && (!isOwner || !c.is_demo)) return false;
        // Test/demo clients stay out of the everyday directory (never deleted):
        // they show under "Demo clients" or when searched for by name.
        if (c.is_demo && filter !== "demo" && !q) return false;
        if (filter === "active" && !s.active) return false;
        if (filter === "portal" && !s.portal) return false;
        if (filter === "waiting" && !s.waiting) return false;
        if (filter === "unread" && !s.unread) return false;
        if (!q) return true;
        const hay = [
          c.name,
          c.organisation,
          c.notes,
          ...c.contacts.flatMap((ct) => [ct.name, ct.email, ct.phone, ct.portal_login_id, ct.role]),
          ...projects.filter((p) => p.client_id === c.id).flatMap((p) => [p.code, p.title]),
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => {
        const sa = stats.get(a.id)!;
        const sb = stats.get(b.id)!;
        return sb.unread - sa.unread || sb.waiting - sa.waiting || sb.active - sa.active || a.name.localeCompare(b.name);
      });
  }, [clients, stats, filter, query, projects, isOwner]);

  useEffect(() => {
    if (view === "directory" && (!selected || !filtered.some((c) => c.id === selected))) setSelected(filtered[0]?.id || null);
  }, [view, filtered, selected]);

  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  // ---- actions ----
  const actions: Actions = {
    live,
    canMove: live && isOwner,
    onMove: (ct) => setMoveFor(ct),
    scopedClientName: (id) => sourceClients.find((client) => client.id === id)?.name || "the original client",
    inviting,
    onEditContact: (clientId, contact) => setContactForm({ clientId, contact }),
    onLogin: (ct) => setLoginFor(ct),
    onEmailLink: async (ct) => {
      if (!ct.email) return;
      setInviting(ct.id);
      try {
        const res = await studioApi<{ email: string }>("/api/studio-os/portal/invite", { body: { contact_id: ct.id, email: ct.email } });
        pushToast(`Sign-in link emailed to ${res.email}`, "success");
        reloadFromCloud();
      } catch (err: any) {
        pushToast(err?.message || "Could not send the link", "warn");
      } finally {
        setInviting(null);
      }
    },
    onRevoke: async (ct) => {
      if (!await askConfirm(`Turn off portal access for ${ct.name}?`)) return;
      try {
        await studioApi("/api/studio-os/portal/revoke", { body: { contact_id: ct.id } });
        pushToast("Portal access turned off", "success");
        reloadFromCloud();
      } catch (err: any) {
        pushToast(err?.message || "Couldn't revoke", "warn");
      }
    },
    onRemoveContact: async (ct) => {
      if (!await askConfirm({
        title: "Remove " + ct.name + " from this client?",
        message: ct.is_portal_user ? "This removes the contact from the directory and turns off their portal access." : "This removes the contact from the active client directory.",
        confirmLabel: "Remove contact", tone: "danger",
      })) return;
      try {
        const result = await studioApi<{ audit_recorded?: boolean }>("/api/studio-os/contacts/" + ct.id, { method: "DELETE" });
        const logged = result.audit_recorded !== false;
        pushToast(logged ? "Contact removed" : "Contact removed, but the audit entry could not be saved.", logged ? "success" : "warn");
        reloadFromCloud();
      } catch (err: any) {
        pushToast(err?.message || "Couldn't remove", "warn");
      }
    },
  };

  const setDirectoryHidden = async (c: StudioClient, hidden: boolean) => {
    if (!await askConfirm(hidden
      ? `Hide ${c.name} from active Clients? Existing portal access, projects, invoices and messages stay there and are not disabled. You can restore it from Hidden clients.`
      : `Restore ${c.name} to the active Clients list?`)) return;
    try {
      await studioApi(`/api/studio-os/clients/${encodeURIComponent(c.id)}/directory-archive`, { method: "PATCH", body: { hidden } });
      pushToast(hidden ? "Client hidden from the active directory" : "Client restored to the active directory", "success", hidden ? {
        label: "Undo",
        duration: 10000,
        onClick: async () => {
          try {
            await studioApi("/api/studio-os/clients/" + encodeURIComponent(c.id) + "/directory-archive", { method: "PATCH", body: { hidden: false } });
            setFilter("all");
            await reloadFromCloud();
            pushToast("Client restored to the active directory", "success");
          } catch (err) {
            pushToast(err instanceof Error ? err.message : "Could not restore the client", "warn");
          }
        },
      } : undefined);
      if (!hidden) setFilter("all");
      reloadFromCloud();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Could not update the directory", "warn");
    }
  };

  /** Permanently delete a client and everything linked to them (typed-name confirmation). */
  const deleteClient = async (c: StudioClient) => {
    if (!isOwner) return;
    const projectCount = projects.filter((p) => p.client_id === c.id).length;
    const typed = await askPrompt(
      [
        `Permanently delete ${c.name}?`,
        "",
        `This removes ${projectCount} project${projectCount === 1 ? "" : "s"} with all their stages, tasks, deliverables, invoices and time logs, ${c.contacts.length} contact${c.contacts.length === 1 ? "" : "s"}, their portal logins and messages.`,
        "This cannot be undone.",
        "",
        `Type the client's name to confirm: ${c.name}`,
      ].join("\n"), "", { tone: "danger", confirmLabel: "Delete client permanently" }
    );
    if (typed === null) return;
    if (typed.trim().toLowerCase() !== c.name.trim().toLowerCase()) return pushToast("Name didn't match — nothing was deleted", "warn");
    try {
      const res = await studioApi<{ projects: number }>(`/api/studio-os/clients/${c.id}/purge`, { method: "DELETE", body: { confirm_name: typed.trim() } });
      pushToast(`Deleted ${c.name}${res.projects ? ` and ${res.projects} project${res.projects === 1 ? "" : "s"}` : ""}`, "success");
      if (selected === c.id) setSelected(null);
      reloadFromCloud();
    } catch (err: any) {
      pushToast(err?.message || "Couldn't delete the client", "warn");
    }
  };

  const Badges: React.FC<{ c: StudioClient }> = ({ c }) => {
    const s = stats.get(c.id)!;
    return (
      <span className="flex flex-wrap items-center gap-1">
        {s.unread > 0 && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-[#B42318] text-white sos-pulse-badge">{s.unread} new</span>}
        {s.waiting > 0 && <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full" style={{ background: "var(--sos-warn-bg)", color: "var(--sos-warn-text)" }}>{s.waiting} awaiting</span>}
        {s.active > 0 && <span className="text-[11px] font-medium px-1" style={{ color: "var(--sos-text-3)" }}>{s.active} active</span>}
        {s.portal && <span className="text-[11px] font-medium px-1" style={{ color: "var(--sos-text-3)" }}>Portal</span>}
      </span>
    );
  };

  const Avatar: React.FC<{ c: StudioClient; size?: number }> = ({ c, size = 36 }) => (
    <span className="rounded-full flex items-center justify-center text-white font-bold shrink-0" style={{ background: c.color, width: size, height: size, fontSize: size * 0.36 }}>
      {c.name.slice(0, 2).toUpperCase()}
    </span>
  );

  const ClientHeaderActions: React.FC<{ c: StudioClient }> = ({ c }) =>
    live ? (
      <span className="flex gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
        <button type="button" onClick={() => setClientForm({ client: c })} className="w-8 h-8 rounded-full flex items-center justify-center" style={{ color: "var(--sos-text-2)" }} aria-label={`Edit ${c.name}`}>
          <Pencil className="w-3.5 h-3.5" />
        </button>
        {isOwner && <StudioActionOverflow label={"More actions for " + c.name} actions={[
          ...(c.directory_archived_at || (!c.contacts.length && sourceClients.find((source) => source.id === c.id)?.contacts.some((ct) => ct.directory_client_id && ct.is_portal_user))
            ? [{ label: c.directory_archived_at ? "Restore to active directory" : "Hide from active directory", hint: "Keeps portal access, projects and invoices", run: () => setDirectoryHidden(c, !c.directory_archived_at) }]
            : []),
          ...(!/^internal/i.test(c.name) && !sourceClients.some((source) => source.contacts.some((ct) => ct.directory_client_id && (ct.client_id === c.id || ct.directory_client_id === c.id)))
            ? [{ label: "Delete client permanently", tone: "danger" as const, hint: "This cannot be undone", run: () => deleteClient(c) }]
            : []),
        ]} />}
      </span>
    ) : null;

  const FILTERS: Array<{ id: Filter; label: string }> = [
    { id: "all", label: "All" },
    { id: "active", label: "Active work" },
    { id: "waiting", label: "Awaiting approval" },
    { id: "portal", label: "Portal access" },
    { id: "unread", label: "Unread messages" },
    ...(isOwner && clients.some((c) => c.is_demo && !c.directory_archived_at) ? [{ id: "demo" as const, label: "Demo clients" }] : []),
    ...(isOwner && clients.some((c) => c.directory_archived_at) ? [{ id: "hidden" as const, label: "Hidden clients" }] : []),
  ];
  const VIEWS: Array<{ id: View; label: string; icon: React.ReactNode }> = [
    { id: "cards", label: "Cards", icon: <LayoutGrid className="w-3.5 h-3.5" /> },
    { id: "list", label: "List", icon: <ListIcon className="w-3.5 h-3.5" /> },
    { id: "directory", label: "Directory", icon: <PanelsTopLeft className="w-3.5 h-3.5" /> },
  ];
  const selectedClient = clients.find((c) => c.id === selected) || null;
  const linkedConversations = isOwner && selectedClient
    ? sourceClients.filter((source) => source.id !== selectedClient.id &&
      selectedClient.contacts.some((contact) => contact.is_portal_user && contact.client_id === source.id))
    : [];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="sos-display text-[32px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Clients</h1>
          <p className="text-[14px]" style={{ color: "var(--sos-text-2)" }}>
            {activeCount} active clients · contacts, portal logins and messages.{" "}
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(`${window.location.origin}/portal`);
                pushToast("Portal link copied", "info");
              }}
              className="font-medium"
              style={{ color: "var(--sos-primary)" }}
            >
              Copy portal link
            </button>
          </p>
        </div>
        {live && (
          <div className="flex flex-wrap items-center gap-2">
          <GmailScanButton target="clients" />
          <button type="button" onClick={() => setClientForm({ client: null })} className="sos-pill-btn inline-flex items-center gap-1.5 px-4 h-10 text-[13px] font-semibold text-white" style={{ background: "var(--sos-primary-fill)" }}>
            <Plus className="w-4 h-4" /> New client
          </button>
          </div>
        )}
      </div>

      {!live && (
        <p className="text-[13px] px-4 py-3 rounded-[14px]" style={{ background: "var(--sos-info-bg)", color: "var(--sos-info-text)" }}>
          Sign in with cloud sync on to add clients and manage portal logins.
        </p>
      )}

      {/* Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center gap-3">
        <div className="flex items-center gap-2 px-4 h-11 rounded-full flex-1 border" style={{ background: "var(--sos-surface)", borderColor: "var(--sos-border)" }}>
          <Search className="w-4 h-4 shrink-0" style={{ color: "var(--sos-text-3)" }} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name, contact, email, Client ID or project code…"
            className="w-full bg-transparent outline-none text-[14px]"
            style={{ color: "var(--sos-text-1)" }}
            aria-label="Search clients"
          />
          {query && (
            <button type="button" onClick={() => setQuery("")} aria-label="Clear search" style={{ color: "var(--sos-text-3)" }}>
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <div className="relative inline-flex p-1 rounded-full self-start" style={{ background: "var(--sos-surface-2)" }} role="tablist" aria-label="Client view">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              role="tab"
              aria-selected={view === v.id}
              onClick={() => setView(v.id)}
              className="relative px-3.5 h-9 rounded-full text-[13px] font-semibold inline-flex items-center gap-1.5"
              style={{ color: view === v.id ? "var(--sos-ink-text)" : "var(--sos-text-2)" }}
            >
              {view === v.id && <ActivePill layoutId="clients-view-pill" style={{ background: "var(--sos-ink)" }} />}
              <span className="relative z-[1] inline-flex items-center gap-1.5">
                {v.icon} {v.label}
              </span>
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setFilter(f.id)}
            aria-pressed={filter === f.id}
            className="px-3 h-8 rounded-full text-[12px] font-semibold border"
            style={filter === f.id ? { background: "var(--sos-ink)", color: "var(--sos-ink-text)", borderColor: "var(--sos-ink)" } : { borderColor: "var(--sos-border)", color: "var(--sos-text-2)", background: "var(--sos-surface)" }}
          >
            {f.label}
          </button>
        ))}
        {view === "cards" && filtered.length > 0 && (
          <button
            type="button"
            onClick={() => setExpanded(expanded.size >= filtered.length ? new Set() : new Set(filtered.map((c) => c.id)))}
            className="ml-auto text-[12px] font-semibold"
            style={{ color: "var(--sos-primary)" }}
          >
            {expanded.size >= filtered.length ? "Collapse all" : "Expand all"}
          </button>
        )}
      </div>

      {filtered.length === 0 && (
        <div className="sos-card p-8 text-center text-[14px]" style={{ color: "var(--sos-text-3)" }}>
          <p className="font-semibold" style={{ color: "var(--sos-text-1)" }}>{query || filter !== "all" ? "No clients match" : "No active clients yet"}</p>
          <p className="mt-1">{query || filter !== "all" ? "Clear the search and filters to return to the active directory." : live ? "Use New client above to add a client and their contacts." : "Sign in with cloud sync to open your client directory."}</p>
          {(query || filter !== "all") && <button className="mt-3 font-semibold min-h-10" type="button" onClick={() => { setQuery(""); setFilter("all"); }} style={{ color: "var(--sos-primary)" }}>Clear search and filters</button>}
        </div>
      )}

      {/* Cards */}
      {view === "cards" && filtered.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-start">
          {filtered.map((c) => {
            const open = expanded.has(c.id);
            return (
              <motion.div key={c.id} layout transition={{ duration: 0.22, ease: EASE }} className="sos-card overflow-hidden">
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => toggle(c.id)}
                  onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), toggle(c.id))}
                  className="w-full p-4 flex items-center gap-3 text-left cursor-pointer"
                  aria-expanded={open}
                >
                  <Avatar c={c} />
                  <div className="min-w-0 flex-1">
                    <p className="sos-display text-[16px] font-semibold flex items-center gap-1.5 truncate" style={{ color: "var(--sos-text-1)" }}>
                      {c.name} {c.is_confidential && <Lock className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--sos-primary)" }} />} {c.is_demo && <span className="px-1.5 py-px rounded-full text-[10px] font-semibold shrink-0" style={{ background: "#FFF1E6", color: "#9A3412" }} title="Demo client: for testing, never counted as real money">Demo</span>}
                    </p>
                    <div className="mt-1"><Badges c={c} /></div>
                  </div>
                  <ClientHeaderActions c={c} />
                  <ChevronDown className="w-4 h-4 shrink-0 transition-transform duration-200" style={{ color: "var(--sos-text-3)", transform: open ? "rotate(180deg)" : undefined }} />
                </div>
                <AnimatePresence initial={false}>
                  {open && (
                    <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.22, ease: EASE }} className="overflow-hidden">
                      <div className="px-4 pb-4">
                        <ClientDetail client={c} actions={actions} />
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.div>
            );
          })}
        </div>
      )}

      {/* List */}
      {view === "list" && filtered.length > 0 && (
        <div className="sos-card overflow-hidden divide-y" style={{ borderColor: "var(--sos-border)" }}>
          {filtered.map((c) => {
            const open = expanded.has(c.id);
            const s = stats.get(c.id)!;
            return (
              <div key={c.id} style={{ borderColor: "var(--sos-border)" }}>
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => toggle(c.id)}
                  onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), toggle(c.id))}
                  className="flex items-center gap-3 px-4 py-3 cursor-pointer hover:brightness-[0.985]"
                  style={{ background: open ? "var(--sos-surface-2)" : undefined }}
                  aria-expanded={open}
                >
                  <Avatar c={c} size={30} />
                  <div className="min-w-0 flex-1 grid grid-cols-1 md:grid-cols-[1.4fr_1.2fr_auto] md:items-center gap-x-4 gap-y-0.5">
                    <p className="text-[14px] font-semibold truncate flex items-center gap-1.5" style={{ color: "var(--sos-text-1)" }}>
                      {c.name} {c.is_confidential && <Lock className="w-3 h-3 shrink-0" style={{ color: "var(--sos-primary)" }} />} {c.is_demo && <span className="px-1.5 py-px rounded-full text-[10px] font-semibold shrink-0" style={{ background: "#FFF1E6", color: "#9A3412" }} title="Demo client: for testing, never counted as real money">Demo</span>}
                    </p>
                    <p className="text-[12px] truncate" style={{ color: "var(--sos-text-3)" }}>
                      {c.contacts[0] ? `${c.contacts[0].name}${c.contacts[0].email ? ` · ${c.contacts[0].email}` : ""}` : "No contact"}
                      {c.contacts.length > 1 ? ` +${c.contacts.length - 1}` : ""}
                    </p>
                    <Badges c={c} />
                  </div>
                  <span className="hidden lg:inline text-[12px] sos-tabular shrink-0" style={{ color: "var(--sos-text-3)" }}>
                    <Globe className="w-3 h-3 inline mr-1" />
                    {suggestedTimezone(c) ? (
                      <span style={{ color: "var(--sos-amber, #9A3412)" }} title="Still on the India default, but a contact's phone is from another country">
                        Time zone not set
                      </span>
                    ) : (
                      <span title={c.timezone}>{shortTimezoneLabel(c.timezone)}</span>
                    )}
                  </span>
                  {s.lastMsg && (
                    <span className="hidden xl:inline text-[11px] shrink-0" style={{ color: "var(--sos-text-3)" }}>
                      <MessageSquare className="w-3 h-3 inline mr-1" />
                      {formatDistanceToNowStrict(parseISO(s.lastMsg), { addSuffix: true })}
                    </span>
                  )}
                  <ClientHeaderActions c={c} />
                  <ChevronDown className="w-4 h-4 shrink-0 transition-transform duration-200" style={{ color: "var(--sos-text-3)", transform: open ? "rotate(180deg)" : undefined }} />
                </div>
                <AnimatePresence initial={false}>
                  {open && (
                    <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.22, ease: EASE }} className="overflow-hidden">
                      <div className="px-4 pb-4 pt-1 md:pl-[58px]" style={{ background: "var(--sos-surface-2)" }}>
                        <div className="max-w-3xl">
                          <ClientDetail client={c} actions={actions} />
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>
      )}

      {/* Directory */}
      {view === "directory" && filtered.length > 0 && (
        <div className="prism-client-grid min-w-0 grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,19rem)_minmax(0,1fr)] gap-3 sm:gap-4 items-start">
          <div className="min-w-0 sos-card p-2 lg:max-h-[calc(100vh-260px)] overflow-y-auto">
            {filtered.map((c) => {
              const s = stats.get(c.id)!;
              const active = selected === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelected(c.id)}
                  className="relative w-full flex items-center gap-3 px-3 py-2.5 rounded-[14px] text-left"
                  aria-current={active ? "true" : undefined}
                >
                  {active && <ActivePill layoutId="clients-dir-pill" className="!rounded-[14px]" style={{ background: "var(--sos-surface-2)", borderRadius: 14 }} />}
                  <span className="relative z-[1] flex items-center gap-3 min-w-0 w-full">
                    <Avatar c={c} size={32} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-semibold truncate" style={{ color: "var(--sos-text-1)" }}>{c.name}</span>
                      <span className="block text-[11px] truncate" style={{ color: "var(--sos-text-3)" }}>
                        {[s.active ? `${s.active} active` : null, s.waiting ? `${s.waiting} awaiting` : null, c.contacts[0]?.name].filter(Boolean).join(" · ") || "No activity"}
                      </span>
                    </span>
                    {s.unread > 0 && <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#B42318] text-white text-[10px] font-bold flex items-center justify-center sos-pulse-badge">{s.unread}</span>}
                  </span>
                </button>
              );
            })}
          </div>
          <AnimatePresence mode="wait">
            {selectedClient && (
              <motion.div key={selectedClient.id} initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -10 }} transition={{ duration: 0.2, ease: EASE }} className="min-w-0 space-y-3 sm:space-y-4">
                <div className="sos-card p-5">
                  <div className="flex items-start gap-3 mb-4">
                    <Avatar c={selectedClient} size={48} />
                    <div className="min-w-0 flex-1">
                      <h2 className="sos-display text-[22px] font-semibold flex items-center gap-2 truncate" style={{ color: "var(--sos-text-1)" }}>
                        {selectedClient.name} {selectedClient.is_confidential && <Lock className="w-4 h-4 shrink-0" style={{ color: "var(--sos-primary)" }} />} {selectedClient.is_demo && <span className="px-1.5 py-px rounded-full text-[10px] font-semibold shrink-0" style={{ background: "#FFF1E6", color: "#9A3412" }} title="Demo client: for testing, never counted as real money">Demo</span>}
                      </h2>
                      <p className="text-[13px] truncate" style={{ color: "var(--sos-text-3)" }}>{selectedClient.organisation}</p>
                      <div className="mt-1.5"><Badges c={selectedClient} /></div>
                    </div>
                    <ClientHeaderActions c={selectedClient} />
                  </div>
                  {selectedClient.notes && (
                    <p className="text-[13px] mb-3 p-3 rounded-[14px] whitespace-pre-wrap" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }}>{selectedClient.notes}</p>
                  )}
                  <ClientDetail client={selectedClient} actions={actions} />
                </div>
                <div className="min-w-0 sos-card p-3 sm:p-5">
                  <h3 className="sos-display text-[18px] font-semibold mb-3 flex items-center gap-2" style={{ color: "var(--sos-text-1)" }}>
                    <MessageSquare className="w-4 h-4" /> Messages
                  </h3>
                  {linkedConversations.length > 0 && <div className="flex items-center flex-wrap gap-2 mb-3 text-[12px]" style={{ color:"var(--sos-text-3)" }}>
                    Existing conversations for moved portal logins:
                    {linkedConversations.map((source) => <button key={source.id} type="button" onClick={() => {
                      setQuery("");setFilter(source.directory_archived_at ? "hidden" : "all");setSelected(source.id);
                    }} className="rounded-full px-2.5 py-1.5 font-semibold" style={{ background:"var(--sos-violet-soft)",color:"var(--sos-primary)" }}>Open {source.name} chat</button>)}
                  </div>}
                  <ClientMessages client={sourceClients.find((c) => c.id === selectedClient.id) || selectedClient} messages={messages} onSent={loadMessages}
                    focus={chatFocus?.clientId === selectedClient.id ? chatFocus : undefined} />
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {clientForm && <ClientFormModal open client={clientForm.client} onClose={() => setClientForm(null)} onCreated={(login, name) => login && setCreds({ login, name })} />}
      {contactForm && <ContactFormModal open clientId={contactForm.clientId} contact={contactForm.contact} onClose={() => setContactForm(null)} onLogin={(login, name) => setCreds({ login, name })} />}
      {loginFor && <PortalLoginModal open contact={loginFor} onClose={() => setLoginFor(null)} onDone={(login, name) => setCreds({ login, name })} />}
      {moveFor && isOwner && <PortalDirectoryMove contact={moveFor} clients={sourceClients} onClose={() => setMoveFor(null)} onMoved={(destination) => {
        setMoveFor(null);
        setQuery("");
        setFilter("all");
        setSelected(destination.id);
        setExpanded((previous) => new Set(previous).add(destination.id));
        pushToast(`Portal listed under ${destination.name}. Access unchanged.`, "success");
        reloadFromCloud();
      }} />}
      {creds && <CredentialsModal login={creds.login} name={creds.name} onClose={() => setCreds(null)} />}
    </div>
  );
};

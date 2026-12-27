import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { format, isThisYear, isToday, parseISO } from "date-fns";
import {
  AlarmClock, Archive, ArrowLeft, Bookmark, CalendarCheck, CalendarClock, CalendarPlus, CircleAlert, Video, CheckCheck, ChevronDown, Download, ExternalLink, FileText, Folder, Forward, Image as ImageIcon, Inbox, ListPlus, Loader2, Mail, MailOpen, MailWarning, Paperclip, PenSquare, PhoneCall, Plus, RefreshCw, Reply, ReplyAll, Search, Send, Sparkles, SquareCheck, Star, Tag, Trash2, Undo2, X, type LucideIcon, Ellipsis, ListChecks,
} from "lucide-react";
import { useStudioOS } from "../StudioOSContext";
import { studioApi } from "../api";
import { supabase } from "../../lib/supabase";
import { ComposeModal, loadMailAccounts, MailAccountInfo, signatureOptions } from "../components/ComposeModal";
import { postMail, sendSoon, type CarryFile, type ComposeStart } from "../components/mailCompose";
import { cancelLater, laterText, type LaterRow } from "../components/mailLater";
import { LaterPicker } from "../components/LaterPicker";
import { askPrompt } from "../../components/ConfirmDialog";
import { gmailThreadUrl } from "../InboxContext";
import { ThemedSelect } from "../../components/ThemedSelect";
import { MailFrame } from "../components/MailFrame";
import { MailAi, mailAiLine } from "../components/MailAi";
import { mailWasSent, useMailAi } from "../components/useMailAi";
import { people as namesIn, shortPeople, splitQuote } from "./mailText";
import { MailSmart, smartBadge } from "../components/MailSmart";
import { loadAgenda, takeWanted, type SmartMail } from "../today/agenda";
import { ActionBar, hold, Sheet, SheetRow, Swipe, useTouch } from "../touch/touch";
import "./mail.css";

/** A folder below, or "label:<name>". */
type Filter = string;

interface ThreadRow {
  account: string;
  thread_id: string;
  subject: string;
  from_name: string;
  from_email: string;
  snippet: string;
  date: string | null;
  unread: boolean;
  /** Was unread when the inbox was read: these stand first. */
  top?: boolean;
  important: boolean;
  starred?: boolean;
  draft?: boolean;
  labels?: string[];
  to_name?: string;
  message_count: number;
  needs_reply: boolean;
  project: { id: string; code: string; emoji: string } | null;
  tasks: Array<{ id: string; key: string; title: string }>;
  /** A meeting or something urgent that was found in it. */
  smart?: SmartMail | null;
  /** Waiting to go out, or to come back. */
  later?: LaterRow | null;
  came_back?: string | null;
}

interface ThreadMessage {
  id: string;
  message_id_header: string;
  references: string;
  from: { name: string; email: string };
  to: string;
  cc: string;
  date: string | null;
  subject: string;
  text: string;
  attachments: Array<{ filename: string; mimeType: string; size: number; attachment_id?: string }>;
  unread: boolean;
  sent: boolean;
  draft?: boolean;
  has_html?: boolean;
  unsubscribe?: string | null;
}

interface ThreadDetail {
  thread_id: string;
  account: string;
  important: boolean;
  unread: boolean;
  starred?: boolean;
  in_inbox?: boolean;
  in_trash?: boolean;
  in_spam?: boolean;
  labels?: string[];
  messages: ThreadMessage[];
}

const FOLDERS: Array<{ id: Filter; label: string; icon: LucideIcon; gap?: boolean }> = [
  { id: "all", label: "Inbox", icon: Inbox },
  { id: "meetings", label: "Meetings", icon: CalendarCheck },
  { id: "important", label: "Important", icon: Bookmark },
  { id: "needs_reply", label: "Needs reply", icon: Reply },
  { id: "has_task", label: "Has a task", icon: SquareCheck },
  { id: "starred", label: "Starred", icon: Star, gap: true },
  { id: "snoozed", label: "Snoozed", icon: AlarmClock },
  { id: "sent", label: "Sent", icon: Send },
  { id: "scheduled", label: "Scheduled", icon: CalendarClock },
  { id: "drafts", label: "Drafts", icon: FileText },
  { id: "archive", label: "Archive", icon: Archive },
  { id: "spam", label: "Spam", icon: MailWarning },
  { id: "trash", label: "Trash", icon: Trash2 },
];
/** Their number is unread mail that waits for the owner. */
const SMART = ["meetings", "important", "needs_reply", "has_task"];
const folderName = (id: Filter) => (id.startsWith("label:") ? id.slice(6) : id === "unread" ? "Inbox" : FOLDERS.find((f) => f.id === id)?.label || "Mail");
type Action = "read" | "unread" | "important" | "unimportant" | "star" | "unstar" | "archive" | "inbox" | "spam" | "notspam" | "trash" | "untrash" | "label" | "unlabel";
const DONE: Partial<Record<Action, [string, Action]>> = { archive: ["Archived", "inbox"], trash: ["Moved to trash", "untrash"], spam: ["Moved to spam", "notspam"], inbox: ["Moved to the inbox", "archive"], untrash: ["Restored from trash", "trash"], notspam: ["Moved to the inbox", "spam"] };

const shortDate = (iso: string | null) => {
  if (!iso) return "";
  const d = parseISO(iso);
  return isToday(d) ? format(d, "h:mm a") : format(d, isThisYear(d) ? "d MMM" : "d MMM yyyy");
};

const ease = [0.22, 1, 0.36, 1] as const;

// ---------------------------------------------------------------------------
// Mail cache: lists and threads stay in memory while Studio OS is open, so
// switching tabs is instant. Lists refresh in the background every 10 minutes.
// ---------------------------------------------------------------------------
const REFRESH_MS = 10 * 60 * 1000;
/** An open email counts as read after this long. */
const READ_AFTER = 3000;
/** Tells the menu badge at once; the exact number from Gmail follows. */
const tellBadge = (change: number) => window.dispatchEvent(new CustomEvent("sos:mail-changed", { detail: change }));
/** Unread is a sealed envelope. While the email is open a ring fills around it, then the envelope opens. */
const Seal: React.FC<{ state: "sealed" | "reading" | "open" }> = ({ state }) => (
  <svg className="ml-seal" data-state={state} viewBox="0 0 32 32" aria-hidden>
    {state === "reading" && <circle cx="16" cy="16" r="14.5" pathLength={1} />}
    <rect x="8" y="11" width="16" height="11" rx="2" /><path d="m8.6 12 7.4 5.6 7.4-5.6" />
  </svg>
);
/** Read here moments ago: a list that was asked for earlier may still call these unread. */
const justRead = new Map<string, number>();
const stillRead = (t: ThreadRow) => (justRead.get(dkeyOf(t)) || 0) > Date.now() - 60_000;
type ListEntry = { threads: ThreadRow[]; errors: string[]; at: number; next?: Record<string, string> | null };
interface Folders { unread: Record<string, number>; labels: { name: string; unread: number; accounts: string[] }[] }
let foldersCache: Folders | null = null;
const listCache = new Map<string, ListEntry>();
const inflight = new Map<string, Promise<ListEntry>>();
const detailCache = new Map<string, ThreadDetail>();
let accountsCache: MailAccountInfo[] | null = null;
const listeners = new Set<() => void>();

const listKey = (filter: Filter, account: string, q: string) => JSON.stringify([filter, account, q]);

const waitingFor = new Map<string, number>();
function fetchList(filter: Filter, account: string, q: string): Promise<ListEntry> {
  const key = listKey(filter, account, q);
  const running = inflight.get(key);
  if (running) return running;
  const params = new URLSearchParams({ filter });
  if (account) params.set("account", account);
  if (q) params.set("q", q);
  const p = studioApi<{ threads: ThreadRow[]; errors: string[]; busy?: boolean; next?: Record<string, string> | null }>(`/api/studio-os/mail/threads?${params}`)
    .then((res) => {
      // Google asked for a pause: what is on the page stays, and it looks again by itself.
      const before = listCache.get(key);
      if (res.busy && !waitingFor.has(key)) waitingFor.set(key, window.setTimeout(() => { waitingFor.delete(key); fetchList(filter, account, q).catch(() => {}); }, 65_000));
      if (!res.threads.length && res.errors?.length && before?.threads.length) res = { ...res, threads: before.threads, next: before.next };
      const entry = { threads: res.threads.map((t) => (t.unread && stillRead(t) ? { ...t, unread: false } : t)), errors: res.errors || [], at: Date.now(), next: res.next };
      listCache.set(key, entry);
      listeners.forEach((l) => l());
      return entry;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

let refreshTimer: number | null = null;
/** Load the default mail view once (call after sign-in) and keep it fresh every 10 minutes. */
export function prefetchMail() {
  if (!listCache.has(listKey("all", "", ""))) fetchList("all", "", "").catch(() => {});
  if (!accountsCache) loadMailAccounts().then((a) => (accountsCache = a)).catch(() => {});
  if (refreshTimer === null && typeof window !== "undefined") {
    refreshTimer = window.setInterval(() => {
      // Refresh every list that has been opened, quietly.
      void (async () => { for (const k of [...listCache.keys()]) { const [f, a, q] = JSON.parse(k); await fetchList(f, a, q).catch(() => {}); } })();
    }, REFRESH_MS);
  }
}

/** Turn URLs and email addresses in plain text into clickable links. */
const LINK_RE = /(https?:\/\/[^\s<>()"']+[^\s<>()"'.,;:!?\]])|(www\.[^\s<>()"']+[^\s<>()"'.,;:!?\]])|([\w.+-]+@[\w-]+(?:\.[\w-]+)+)/g;
export function Linkified({ text }: { text: string }) {
  const out: React.ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  LINK_RE.lastIndex = 0;
  while ((m = LINK_RE.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const raw = m[0];
    const href = m[3] ? `mailto:${raw}` : m[2] ? `https://${raw}` : raw;
    out.push(
      <a key={m.index} href={href} target={m[3] ? undefined : "_blank"} rel="noopener noreferrer" className="underline break-all" style={{ color: "var(--sos-primary)" }}>
        {raw}
      </a>
    );
    last = m.index + raw.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out}</>;
}

const fmtSize = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b} B`);

/** Download a Gmail attachment through the server (in 4 MB parts for big files). */
async function downloadAttachment(account: string, messageId: string, a: { filename: string; mimeType: string; attachment_id?: string }, open = false) {
  if (!a.attachment_id) throw new Error("This attachment can't be downloaded.");
  const token = supabase ? (await supabase.auth.getSession()).data.session?.access_token : "";
  const parts: ArrayBuffer[] = [];
  let total = 1;
  for (let part = 0; part < total; part++) {
    const r = await fetch(`/api/studio-os/mail/attachment?${new URLSearchParams({ account, message_id: messageId, attachment_id: a.attachment_id, part: String(part) })}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      throw new Error(j.error || `Download failed (${r.status})`);
    }
    total = Number(r.headers.get("X-Total-Parts") || 1);
    parts.push(await r.arrayBuffer());
  }
  const url = URL.createObjectURL(new Blob(parts, { type: a.mimeType || "application/octet-stream" }));
  if (open) window.open(url, "_blank", "noopener");
  else {
    const link = document.createElement("a");
    link.href = url;
    link.download = a.filename || "attachment";
    document.body.appendChild(link);
    link.click();
    link.remove();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Read: the loud badge goes. A meeting keeps a quiet one with its time until it is over. */
const seenNow = (t: { smart?: SmartMail | null }) => (t.smart ? { smart: { ...t.smart, seen_at: new Date().toISOString(), pressing: false } } : {});
const dkeyOf = (t: ThreadRow) => `${t.account}:${t.thread_id}:${t.message_count}`;
const rowKey = (t: { account: string; thread_id: string }) => `${t.account}:${t.thread_id}`;

export const MailScreen: React.FC = () => {
  const { pushToast, openQuickAdd, isOwner, clients } = useStudioOS();
  const [filter, setFilter] = useState<Filter>("all");
  const [account, setAccount] = useState("");
  const [query, setQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [withFiles, setWithFiles] = useState(false);
  const q = [submittedQuery, withFiles ? "has:attachment" : ""].filter(Boolean).join(" ");
  const initial = listCache.get(listKey("all", "", ""));
  const [threads, setThreads] = useState<ThreadRow[]>(initial?.threads || []);
  const [errors, setErrors] = useState<string[]>(initial?.errors || []);
  const [next, setNext] = useState<Record<string, string> | null>(initial?.next || null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [accounts, setAccounts] = useState<MailAccountInfo[]>(accountsCache || []);
  const [folders, setFolders] = useState<Folders | null>(foldersCache);
  const [selected, setSelected] = useState<ThreadRow | null>(null);
  const [detail, setDetail] = useState<ThreadDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const close = () => { setSelected(null); setDetail(null); };
  const [planning, setPlanning] = useState("");
  const touch = useTouch(), [picking, setPicking] = useState(false), [sheet, setSheet] = useState<"" | "folders" | "more" | "snooze" | "labels">("");
  const [compose, setCompose] = useState<ComposeStart | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [labelsFor, setLabelsFor] = useState<"open" | "picked" | null>(null);
  const [snoozeFor, setSnoozeFor] = useState<"open" | "picked" | null>(null);
  const keepUnread = useRef(""), openedAt = useRef(0);
  const [refused, setRefused] = useState("");
  const [nowRead, setNowRead] = useState<{ key: string; saved: boolean } | null>(null);
  const mailAi = useMailAi();
  // Newest first, as in the list.
  const trail = useMemo(() => (detail?.messages || []).filter((m) => !m.draft).sort((a, b) => String(b.date || "").localeCompare(String(a.date || ""))), [detail]);
  const searchBox = useRef<HTMLInputElement>(null);
  const reader = useRef<HTMLElement>(null);
  const showing = useRef("");
  showing.current = listKey(filter, account, q);

  useEffect(() => {
    if (accountsCache) return;
    loadMailAccounts().then((a) => { accountsCache = a; setAccounts(a); }).catch(() => setAccounts([]));
  }, []);
  const loadFolders = useCallback(() => {
    studioApi<Folders>("/api/studio-os/mail/folders").then((f) => { foldersCache = f; setFolders(f); }).catch(() => {});
  }, []);
  useEffect(() => { loadFolders(); }, [loadFolders]);

  /** force=true: always ask Gmail; otherwise show the kept list and refresh only if older than 10 min. */
  const load = useCallback(async (force = false) => {
    const key = listKey(filter, account, q), hit = listCache.get(key);
    if (hit) {
      setThreads(hit.threads); setErrors(hit.errors); setNext(hit.next || null);
      if (!force && Date.now() - hit.at < REFRESH_MS) return;
    } else { setThreads([]); setNext(null); }
    setLoading(true);
    try {
      const res = await fetchList(filter, account, q);
      if (showing.current !== key) return;
      setThreads(res.threads); setErrors(res.errors); setNext(res.next || null);
    } catch (err: any) {
      if (!hit && showing.current === key) setErrors([err?.message || "Could not load mail"]);
    } finally {
      if (showing.current === key) setLoading(false);
    }
  }, [filter, account, q]);
  useEffect(() => { setPicked(new Set()); void load(); }, [load]);

  // Background refreshes (every 10 min) update the open list without a spinner.
  useEffect(() => {
    prefetchMail();
    const onUpdate = () => {
      const hit = listCache.get(listKey(filter, account, q));
      if (hit) { setThreads(hit.threads); setErrors(hit.errors); setNext(hit.next || null); }
    };
    listeners.add(onUpdate);
    return () => { listeners.delete(onUpdate); };
  }, [filter, account, q]);

  const loadMore = async () => {
    if (!next || loadingMore) return;
    const key = listKey(filter, account, q);
    setLoadingMore(true);
    try {
      const params = new URLSearchParams({ filter, next: JSON.stringify(next) });
      if (account) params.set("account", account);
      if (q) params.set("q", q);
      const res = await studioApi<{ threads: ThreadRow[]; next?: Record<string, string> | null }>(`/api/studio-os/mail/threads?${params}`);
      if (showing.current !== key) return;
      setThreads((prev) => { const seen = new Set(prev.map(rowKey)), all = [...prev, ...res.threads.filter((t) => !seen.has(rowKey(t)))]; if (filter !== "meetings") { const top = all.filter((t) => t.top), rest = all.filter((t) => !t.top).sort((x, y) => String(y.came_back || y.date || "").localeCompare(String(x.came_back || x.date || ""))); all.splice(0, all.length, ...top, ...rest); } const hit = listCache.get(key); if (hit) listCache.set(key, { ...hit, threads: all, next: res.next }); return all; });
      setNext(res.next || null);
    } catch (err: any) { pushToast(err?.message || "Could not load older mail", "warn"); }
    finally { setLoadingMore(false); }
  };

  const openDraft = async (t: ThreadRow) => {
    setDetailLoading(true);
    try {
      const d = await studioApi<any>(`/api/studio-os/mail/draft?${new URLSearchParams({ account: t.account, thread_id: t.thread_id, ...(t.later?.draft_id ? { draft_id: t.later.draft_id } : {}) })}`);
      setCompose({ title: d.later ? "Scheduled email" : "Draft", later: d.later, account: t.account, to: d.to, cc: d.cc, bcc: d.bcc, subject: d.subject, body: d.body, draftId: d.draft_id, threadId: d.in_reply_to ? d.thread_id : undefined, inReplyTo: d.in_reply_to, references: d.references, carry: d.carry, signature: "none" });
    } catch (err: any) { pushToast(err?.message || "Could not open the draft", "warn"); }
    finally { setDetailLoading(false); }
  };
  const openThread = async (t: ThreadRow) => {
    if (filter === "scheduled" || (filter === "drafts" && t.message_count === 1)) return void openDraft(t);
    setSelected(t); setLabelsFor(null); setSnoozeFor(null); keepUnread.current = ""; openedAt.current = Date.now(); setNowRead(null); setRefused("");
    requestAnimationFrame(() => reader.current?.scrollTo?.({ top: 0 }));
    const kept = detailCache.get(dkeyOf(t));
    setDetail(kept || null); setDetailLoading(!kept);
    try {
      const d = kept || (await studioApi<ThreadDetail>(`/api/studio-os/mail/thread/${t.thread_id}?account=${encodeURIComponent(t.account)}`));
      detailCache.set(dkeyOf(t), d);
      if (detailCache.size > 80) detailCache.delete(detailCache.keys().next().value as string);
      setSelected((now) => { if (now && rowKey(now) === rowKey(t)) setDetail(d); return now; });
    } catch (err: any) { pushToast(err?.message || "Couldn't open this email", "warn"); }
    finally { setDetailLoading(false); }
  };
  // Opened from Today, a reminder or a notification.
  useEffect(() => {
    const go = async () => {
      const w = takeWanted(); if (!w) return;
      const here = [...listCache.values()].flatMap((e) => e.threads).find((t) => rowKey(t) === rowKey(w));
      if (here) return void openThread(here);
      try {
        const d = await studioApi<ThreadDetail & { smart?: SmartMail | null }>(`/api/studio-os/mail/thread/${w.thread_id}?account=${encodeURIComponent(w.account)}`), real = d.messages.filter((m) => !m.draft), last = [...real].reverse().find((m) => !m.sent) || real[real.length - 1];
        const row: ThreadRow = { ...w, subject: real[0]?.subject || "(no subject)", from_name: last?.from.name || last?.from.email || "", from_email: last?.from.email || "", snippet: "", date: last?.date || null, unread: d.unread, important: d.important, starred: d.starred, labels: d.labels, message_count: d.messages.length, needs_reply: false, project: null, tasks: [], smart: d.smart };
        detailCache.set(dkeyOf(row), d); void openThread(row);
      } catch (e: any) { pushToast(e?.message || "Could not open this email", "warn"); }
    };
    void go(); const f = () => void go();
    window.addEventListener("sos:mail-open", f); return () => window.removeEventListener("sos:mail-open", f);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const patchRows = (rows: ThreadRow[], change: Partial<ThreadRow> | ((t: ThreadRow) => Partial<ThreadRow>)) => {
    const keys = new Set(rows.map(rowKey)), f = (t: ThreadRow) => (keys.has(rowKey(t)) ? { ...t, ...(typeof change === "function" ? change(t) : change) } : t);
    setThreads((prev) => prev.map(f)); setSelected((s) => (s ? f(s) : s));
    for (const [k, e] of listCache) if (e.threads.some((t) => keys.has(rowKey(t)))) listCache.set(k, { ...e, threads: e.threads.map(f) });
  };

  // An unread email becomes read, here and in Gmail, three seconds after it was opened (and never before its text is there).
  const readKey = selected?.unread && detail && rowKey(detail) === rowKey(selected) ? dkeyOf(selected) : "";
  useEffect(() => {
    const t = selected, acct = accounts.find((a) => a.email === t?.account);
    if (!readKey || !t || keepUnread.current === rowKey(t)) return;
    const timer = window.setTimeout(() => {
      if (acct && !acct.can_modify) return setRefused("Reconnect this Gmail account in Settings, then mail you read here is read in Gmail too");
      justRead.set(dkeyOf(t), Date.now()); patchRows([t], { unread: false, ...seenNow(t) }); setNowRead({ key: rowKey(t), saved: false });
      const tell = () => studioApi("/api/studio-os/mail/modify", { body: { account: t.account, thread_id: t.thread_id, action: "read" } });
      tell().catch(() => new Promise((ok) => setTimeout(ok, 1500)).then(tell)).then(() => { setNowRead((n) => (n?.key === rowKey(t) ? { ...n, saved: true } : n)); tellBadge(t.important ? -1 : 0); loadFolders(); void loadAgenda(); }, (e: any) => {
        setNowRead(null);
        justRead.delete(dkeyOf(t)); keepUnread.current = rowKey(t); patchRows([t], { unread: true }); setRefused(`Gmail did not mark this as read: ${e?.message || "no answer"}`);
      });
    }, Math.max(300, READ_AFTER - (Date.now() - openedAt.current)));
    return () => window.clearTimeout(timer);
  }, [readKey, accounts]); // eslint-disable-line react-hooks/exhaustive-deps

  /** One action for the open conversation or for everything ticked. Moves leave the list at once and can be taken back. */
  const act = async (action: Action, rows: ThreadRow[], label?: string) => {
    if (!rows.length) return;
    const keys = new Set(rows.map(rowKey)), before = threads;
    const leaves = action === "trash" || action === "spam" || (action === "archive" && ["important", "all", "unread", "snoozed"].includes(filter)) || (action === "inbox" && ["archive", "snoozed"].includes(filter)) || (action === "untrash" && filter === "trash") || (action === "notspam" && filter === "spam") || (action === "unlabel" && filter === `label:${label}`) || (action === "unstar" && filter === "starred");
    const change = (t: ThreadRow): Partial<ThreadRow> => action === "read" ? { unread: false, ...seenNow(t) } : action === "unread" ? { unread: true } : action === "star" || action === "unstar" ? { starred: action === "star" } : action === "important" || action === "unimportant" ? { important: action === "important" }
      : action === "label" ? { labels: [...new Set([...(t.labels || []), label!])] } : action === "unlabel" ? { labels: (t.labels || []).filter((l) => l !== label) } : {};
    if (leaves) {
      const at = before.findIndex((t) => keys.has(rowKey(t))), rest = before.filter((t) => !keys.has(rowKey(t)));
      setThreads(rest);
      if (selected && keys.has(rowKey(selected))) { const after = window.matchMedia("(min-width: 1024px)").matches && rows.length === 1 ? rest[Math.min(at, rest.length - 1)] : undefined; if (after && filter !== "drafts") void openThread(after); else { setSelected(null); setDetail(null); } }
    } else patchRows(rows, change);
    setPicked(new Set()); setNowRead(null);
    if (action === "unread" || action === "read") for (const t of rows) { if (action === "read") justRead.set(dkeyOf(t), Date.now()); else { justRead.delete(dkeyOf(t)); keepUnread.current = rowKey(t); } }
    for (const t of rows) detailCache.delete(dkeyOf(t));
    if (!leaves && selected && keys.has(rowKey(selected))) setDetail((d) => (d ? { ...d, ...change(selected) } as ThreadDetail : d));
    try {
      const r = await studioApi<{ failed: number }>("/api/studio-os/mail/modify", { body: { threads: rows.map((t) => ({ account: t.account, thread_id: t.thread_id })), action, label } });
      const n = rows.length > 1 ? ` (${rows.length - (r.failed || 0)})` : "", said = DONE[action];
      if (r.failed) { pushToast(`${r.failed} could not be changed`, "warn"); void load(true); }
      else if (said) pushToast(said[0] + n, "info", { label: "Undo", onClick: () => { setThreads(before); studioApi("/api/studio-os/mail/modify", { body: { threads: rows.map((t) => ({ account: t.account, thread_id: t.thread_id })), action: said[1] } }).then(() => load(true)).catch((e) => pushToast(e?.message || "Could not undo", "warn")); } });
      for (const k of listCache.keys()) if (k !== listKey(filter, account, q)) listCache.delete(k);
      tellBadge(action === "read" || action === "unread" ? rows.filter((t) => t.important && t.unread === (action === "read")).length * (action === "read" ? -1 : 1) : 0);
      loadFolders();
    } catch (err: any) { setThreads(before); pushToast(err?.message || "Gmail update failed", "warn"); }
  };

  const refreshAll = () => { for (const k of listCache.keys()) if (k !== listKey(filter, account, q)) listCache.delete(k); loadFolders(); };
  const snooze = async (rows: ThreadRow[], at: Date) => {
    if (!rows.length) return;
    const keys = new Set(rows.map(rowKey)), before = threads, leaves = ["important", "all", "unread"].includes(filter);
    setSnoozeFor(null); setPicked(new Set());
    if (leaves) { setThreads(before.filter((t) => !keys.has(rowKey(t)))); if (selected && keys.has(rowKey(selected))) close(); }
    try {
      const r = await studioApi<{ ids: string[]; failed: number }>("/api/studio-os/mail/snooze", { body: { until: at.toISOString(), threads: rows.map((t) => ({ account: t.account, thread_id: t.thread_id, subject: t.subject.slice(0, 400) })) } });
      if (r.failed) pushToast(`${r.failed} could not be snoozed`, "warn");
      pushToast(`Comes back ${laterText(at)}`, "info", { label: "Undo", onClick: () => { cancelLater(r.ids).then(() => { refreshAll(); void load(true); }).catch((e: any) => pushToast(e?.message || "Could not undo", "warn")); } });
      refreshAll(); if (!leaves || r.failed) void load(true);
    } catch (err: any) { setThreads(before); pushToast(err?.message || "Could not snooze", "warn"); }
  };
  const stopSending = async (rows: ThreadRow[]) => {
    const ids = rows.map((t) => t.later?.id).filter((x): x is string => Boolean(x));
    if (!ids.length) return;
    try { await cancelLater(ids); pushToast("Not scheduled any more. Look in Drafts", "info"); setPicked(new Set()); refreshAll(); void load(true); } catch (err: any) { pushToast(err?.message || "Could not take it back", "warn"); void load(true); }
  };

  const people = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of clients) if (c.email) m.set(c.email.toLowerCase(), c.name);
    for (const t of threads) if (t.from_email && !m.has(t.from_email)) m.set(t.from_email, t.from_name);
    return [...m].map(([email, name]) => ({ email, name })).slice(0, 200);
  }, [clients, threads]);

  const pickedRows = threads.filter((t) => picked.has(rowKey(t)));
  const toggle = (t: ThreadRow) => setPicked((s) => { const n = new Set(s); if (!n.delete(rowKey(t))) n.add(rowKey(t)); return n; });
  const forward = () => {
    if (!detail || !selected) return;
    const m = [...detail.messages].reverse().find((x) => !x.draft) || detail.messages[0];
    setCompose({
      title: "Forward", account: detail.account, subject: /^fwd?:/i.test(m.subject) ? m.subject : `Fwd: ${m.subject || selected.subject}`, projectId: selected.project?.id,
      body: `\n\n---------- Forwarded message ----------\nFrom: ${m.from.name} <${m.from.email}>\nDate: ${m.date ? format(parseISO(m.date), "d MMM yyyy, h:mm a") : ""}\nSubject: ${m.subject}\nTo: ${m.to}\n\n${m.text}`,
      carry: m.attachments.filter((a) => a.attachment_id).map((a): CarryFile => ({ message_id: m.id, attachment_id: a.attachment_id!, filename: a.filename, mimeType: a.mimeType, size: a.size })),
    });
  };

  // Gmail's own keys, so the hands already know them.
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const el = e.target as HTMLElement;
    if (e.metaKey || e.ctrlKey || e.altKey || compose || labelsFor || snoozeFor || el.closest("input, textarea, select, [contenteditable], [role=dialog]")) return;
    const at = selected ? threads.findIndex((t) => rowKey(t) === rowKey(selected)) : -1, one = selected ? [selected] : pickedRows;
    const run: Record<string, () => void> = {
      j: () => threads[at + 1] && void openThread(threads[at + 1]), k: () => at > 0 && void openThread(threads[at - 1]), u: close, Escape: close,
      c: () => setCompose({}), e: () => void act("archive", one), "#": () => void act("trash", one), "!": () => void act("spam", one),
      s: () => void act(one[0]?.starred ? "unstar" : "star", one), U: () => void act("unread", one), l: () => one.length && setLabelsFor(selected ? "open" : "picked"), b: () => { if (one.length && !inTrash && !inSpam && filter !== "scheduled") setSnoozeFor(selected ? "open" : "picked"); },
      x: () => selected && toggle(selected), f: forward, r: () => window.dispatchEvent(new CustomEvent("sos-mail-reply", { detail: "reply" })), a: () => window.dispatchEvent(new CustomEvent("sos-mail-reply", { detail: "all" })),
    };
    const go = run[e.key];
    if (go) { e.preventDefault(); e.stopPropagation(); go(); }
    else if (e.key === "/") { e.preventDefault(); e.stopPropagation(); searchBox.current?.focus(); }
  };
  useEffect(() => { const f = (e: KeyboardEvent) => keys.current(e); window.addEventListener("keydown", f, true); return () => window.removeEventListener("keydown", f, true); }, []);

  if (!isOwner) return null;

  const labels = folders?.labels || [];
  const go = (id: Filter) => { setFilter(id); close(); };
  const count = (id: Filter) => (id === "all" || id === "unread" ? folders?.unread.all : id === "spam" ? folders?.unread.spam : ["drafts", "snoozed", "scheduled", ...SMART].includes(id) ? folders?.unread[id] : 0) || 0;
  const inTrash = filter === "trash" || Boolean(detail?.in_trash), inSpam = filter === "spam" || Boolean(detail?.in_spam);
  const newLabel = async () => {
    const acct = account || accounts[0]?.email, name = (await askPrompt("Name the label"))?.trim();
    if (!name || !acct) return;
    try { await studioApi("/api/studio-os/mail/label", { body: { account: acct, name } }); pushToast("Label created", "success"); loadFolders(); } catch (e: any) { pushToast(e?.message || "Could not create the label", "warn"); }
  };
  /** Where an email stands: sealed, being read (the ring), just opened, or simply read. */
  const sealOf = (t: ThreadRow) => {
    const on = selected && rowKey(selected) === rowKey(t);
    if (t.unread) return on && keepUnread.current !== rowKey(t) && accounts.find((a) => a.email === t.account)?.can_modify !== false ? "reading" as const : "sealed" as const;
    return nowRead?.key === rowKey(t) ? "open" as const : null;
  };
  const moves = (rows: ThreadRow[], words = false) => {
    const star = rows.length > 0 && rows.every((t) => t.starred), unread = rows.some((t) => t.unread), imp = rows.length > 0 && rows.every((t) => t.important);
    return (<>
      {inTrash ? <Tool icon={Undo2} label="Restore" words onClick={() => void act("untrash", rows)} /> : inSpam ? <Tool icon={Inbox} label="Not spam" words onClick={() => void act("notspam", rows)} /> : <>
        {filter === "scheduled" ? <Tool icon={Undo2} label="Do not send" words onClick={() => void stopSending(rows)} /> : filter === "archive" || filter === "snoozed" ? <Tool icon={Inbox} label="Move to inbox" words={words} onClick={() => void act("inbox", rows)} /> : <Tool icon={Archive} label="Archive" words={words} onClick={() => void act("archive", rows)} />}
        <Tool icon={Trash2} label="Trash" words={words} onClick={() => void act("trash", rows)} />
        <Tool icon={MailWarning} label="Report spam" onClick={() => void act("spam", rows)} />
      </>}
      <Tool icon={unread ? MailOpen : Mail} label={unread ? "Mark read" : "Mark unread"} onClick={() => void act(unread ? "read" : "unread", rows)} />
      <Tool icon={Star} label={star ? "Remove star" : "Star"} on={star} onClick={() => void act(star ? "unstar" : "star", rows)} />
      <Tool icon={Bookmark} label={imp ? "Not important" : "Mark important"} on={imp} onClick={() => void act(imp ? "unimportant" : "important", rows)} />
    </>);
  };
  const snoozeMenu = (which: "open" | "picked", rows: ThreadRow[]) => !inTrash && !inSpam && filter !== "scheduled" && (
    <span className="ml-pop"><Tool icon={AlarmClock} label="Snooze" onClick={() => { setLabelsFor(null); setSnoozeFor(snoozeFor === which ? null : which); }} />
      {snoozeFor === which && <Pop onClose={() => setSnoozeFor(null)}><LaterPicker title="Bring it back" onPick={(at) => void snooze(rows, at)} /></Pop>}</span>
  );
  const labelMenu = (rows: ThreadRow[]) => (
    <LabelMenu all={labels.map((l) => l.name)} on={(l) => rows.length > 0 && rows.every((t) => t.labels?.includes(l))} onClose={() => setLabelsFor(null)}
      onPick={(l, has) => { void act(has ? "unlabel" : "label", rows, l); }} />
  );

  /* Touch layout: the same actions as a bar under the thumb, with the rest in a sheet. */
  const forRows = pickedRows.length ? pickedRows : selected ? [selected] : [], endPick = () => { setPicking(false); setPicked(new Set()); };
  const then = (f: () => void) => () => { setSheet(""); f(); };
  const picksOn = touch && (picking || pickedRows.length > 0), allStar = forRows.length > 0 && forRows.every((t) => t.starred), anyNew = forRows.some((t) => t.unread), allImp = forRows.length > 0 && forRows.every((t) => t.important);
  const leave = (a: Action) => { const rows = forRows; void act(a, rows); if (picking) endPick(); };
  const touchParts = touch && (<>
    <ActionBar show={forRows.length > 0 && !sheet && !compose} label={pickedRows.length ? "Selected mail" : "This conversation"} acts={[
      inTrash ? { icon: Undo2, label: "Restore", run: () => leave("untrash") } : inSpam ? { icon: Inbox, label: "Not spam", run: () => leave("notspam") }
        : filter === "scheduled" ? { icon: Undo2, label: "Do not send", run: () => { void stopSending(forRows); endPick(); } }
        : filter === "archive" || filter === "snoozed" ? { icon: Inbox, label: "To inbox", run: () => leave("inbox") } : { icon: Archive, label: "Archive", run: () => leave("archive") },
      !inTrash && !inSpam && { icon: Trash2, label: "Trash", danger: true, run: () => leave("trash") },
      !inTrash && !inSpam && filter !== "scheduled" && { icon: AlarmClock, label: "Snooze", run: () => setSheet("snooze") },
      { icon: anyNew ? MailOpen : Mail, label: anyNew ? "Read" : "Unread", run: () => leave(anyNew ? "read" : "unread") },
      { icon: Ellipsis, label: "More", run: () => setSheet("more") },
    ]} />
    <Sheet open={sheet === "folders"} title="Mail" onClose={() => setSheet("")}>
      <div className="tu-tiles">{FOLDERS.map((f) => <button key={f.id} type="button" aria-current={filter === f.id || (f.id === "all" && filter === "unread") ? "true" : undefined} onClick={then(() => go(f.id))}><f.icon aria-hidden /><span>{f.label}</span>{count(f.id) > 0 && <i data-hot={SMART.includes(f.id) || undefined}>{count(f.id)}</i>}</button>)}</div>
      <p className="tu-label">Labels</p>
      {labels.map((l) => <SheetRow key={l.name} icon={Folder} on={filter === `label:${l.name}`} end={l.unread || undefined} onClick={then(() => go(`label:${l.name}`))}>{l.name}</SheetRow>)}
      <SheetRow icon={Plus} onClick={then(() => void newLabel())}>New label</SheetRow>
      {accounts.length > 1 && <><p className="tu-label">Accounts</p><SheetRow on={!account} onClick={then(() => { setAccount(""); close(); })}>All accounts</SheetRow>{accounts.map((a) => <SheetRow key={a.id} on={account === a.email} onClick={then(() => { setAccount(a.email); close(); })}>{a.email}</SheetRow>)}</>}
    </Sheet>
    <Sheet open={sheet === "snooze" && forRows.length > 0} title="Bring it back" onClose={() => setSheet("")}><div className="tu-pad"><LaterPicker title="" onPick={(at) => { setSheet(""); void snooze(forRows, at); endPick(); }} /></div></Sheet>
    <Sheet open={sheet === "labels" && forRows.length > 0} title="Labels" onClose={() => setSheet("")}>
      {labels.map((l) => { const has = forRows.every((t) => t.labels?.includes(l.name)); return <SheetRow key={l.name} icon={Tag} on={has} onClick={() => void act(has ? "unlabel" : "label", forRows, l.name)}>{l.name}</SheetRow>; })}
      <SheetRow icon={Plus} onClick={then(() => void newLabel())}>New label</SheetRow>
    </Sheet>
    <Sheet open={sheet === "more" && forRows.length > 0} title={forRows.length === 1 ? forRows[0].subject : `${forRows.length} selected`} note={forRows.length === 1 ? forRows[0].from_name : undefined} onClose={() => setSheet("")}>
      <SheetRow icon={Star} on={allStar} onClick={then(() => void act(allStar ? "unstar" : "star", forRows))}>{allStar ? "Remove star" : "Star"}</SheetRow>
      <SheetRow icon={Bookmark} on={allImp} onClick={then(() => void act(allImp ? "unimportant" : "important", forRows))}>{allImp ? "Not important" : "Mark important"}</SheetRow>
      <SheetRow icon={Tag} onClick={() => setSheet("labels")}>Labels</SheetRow>
      {!inTrash && !inSpam && <SheetRow icon={MailWarning} onClick={then(() => leave("spam"))}>Report spam</SheetRow>}
      {selected && !pickedRows.length && <>
        <SheetRow icon={CalendarPlus} onClick={then(() => { setPlanning(rowKey(selected)); reader.current?.scrollTo({ top: 0 }); })}>Schedule a meeting</SheetRow>
        <SheetRow icon={ListPlus} onClick={then(() => openQuickAdd(`${selected.subject}, reply to ${selected.from_name}${selected.project ? ` #${selected.project.code}` : ""}`))}>Create task</SheetRow>
        <SheetRow icon={ExternalLink} onClick={then(() => window.open(gmailThreadUrl(selected.account, selected.thread_id), "_blank", "noopener"))}>Open in Gmail</SheetRow>
      </>}
    </Sheet>
    {!selected && !picksOn && <button type="button" className="tu-fab" onClick={() => setCompose(account ? { account } : {})}><PenSquare aria-hidden />Compose</button>}
  </>);

  return (
    <div className="ml" data-picking={picksOn || undefined} data-open={selected ? "" : undefined}>
      <header className="ml-top">
        <h1 className="sos-display">Mail</h1>
        <form className="ml-search" role="search" onSubmit={(e) => { e.preventDefault(); setSubmittedQuery(query.trim()); close(); }}>
          <Search aria-hidden />
          <input ref={searchBox} aria-label="Search mail" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search all mail" enterKeyHint="search" />
          {(query || submittedQuery) && <button type="button" aria-label="Clear search" onClick={() => { setQuery(""); setSubmittedQuery(""); }}><X /></button>}
        </form>
        {accounts.length > 1 && (
          <ThemedSelect aria-label="Account" value={account} onChange={(e) => { setAccount(e.target.value); close(); }} className="ml-account">
            <option value="">All accounts</option>
            {accounts.map((a) => <option key={a.id} value={a.email}>{a.email}</option>)}
          </ThemedSelect>
        )}
        <button type="button" className="ml-compose" onClick={() => setCompose(account ? { account } : {})}><PenSquare aria-hidden /> Compose</button>
      </header>

      <nav className="ml-rail" aria-label="Mail folders">
        {FOLDERS.map((f) => (
          <button key={f.id} type="button" data-gap={f.gap || undefined} aria-current={filter === f.id || (f.id === "all" && filter === "unread") ? "true" : undefined} onClick={() => go(f.id)}>
            <f.icon aria-hidden /><span>{f.label}</span>{count(f.id) > 0 && <i data-hot={SMART.includes(f.id) || undefined} title={SMART.includes(f.id) ? `${count(f.id)} unread` : undefined}>{count(f.id)}</i>}
          </button>
        ))}
        <p className="ml-rail-title"><span>Labels</span><button type="button" aria-label="New label" title="New label" onClick={() => void newLabel()}><Plus /></button></p>
        {labels.map((l) => (
          <button key={l.name} type="button" aria-current={filter === `label:${l.name}` ? "true" : undefined} title={l.name} onClick={() => go(`label:${l.name}`)}>
            <Folder aria-hidden /><span>{l.name.split("/").pop()}</span>{l.unread > 0 && <i>{l.unread}</i>}
          </button>
        ))}
      </nav>

      <section className="ml-list" aria-label="Threads">
        <div className="ml-bar">
          {touch ? (<>
            {picksOn ? <b className="tu-count" aria-live="polite">{pickedRows.length ? `${pickedRows.length} selected` : "Press the mail you want"}</b>
              : <button type="button" className="tu-where" aria-haspopup="dialog" onClick={() => setSheet("folders")}><b>{submittedQuery ? `Results for “${submittedQuery}”` : folderName(filter)}</b><ChevronDown aria-hidden /></button>}
            <span className="ml-space" />
            {picksOn ? <><button type="button" className="tu-btn" onClick={() => setPicked(new Set(threads.map(rowKey)))}>All</button><button type="button" className="tu-btn" onClick={endPick}>Done</button></> : <>
              {(filter === "unread" || count("all") > 0) && ["all", "unread"].includes(filter) && !submittedQuery && <button type="button" className="tu-btn" aria-pressed={filter === "unread"} onClick={() => go(filter === "unread" ? "all" : "unread")}>{filter === "unread" ? "Unread" : `${count("all")} unread`}</button>}
              <Tool icon={Paperclip} label="Only with files" on={withFiles} onClick={() => setWithFiles(!withFiles)} />
              {threads.length > 0 && <Tool icon={ListChecks} label="Select" onClick={() => setPicking(true)} />}
              <Tool icon={RefreshCw} label="Refresh" busy={loading} onClick={() => { void load(true); loadFolders(); }} />
            </>}
          </>) : pickedRows.length ? (<>
            <button type="button" className="ml-tick" data-on aria-label="Clear selection" onClick={() => setPicked(new Set())}><X /></button>
            <b>{pickedRows.length} selected</b><span className="ml-space" />{moves(pickedRows)}{snoozeMenu("picked", pickedRows)}
            <span className="ml-pop"><Tool icon={Tag} label="Labels" onClick={() => setLabelsFor(labelsFor === "picked" ? null : "picked")} />{labelsFor === "picked" && labelMenu(pickedRows)}</span>
          </>) : (<>
            <b>{submittedQuery ? `Results for “${submittedQuery}”` : folderName(filter)}</b>
            {(filter === "unread" || (filter === "all" && !submittedQuery && (count("all") > 0 || threads.some((t) => t.unread)))) && <button type="button" className="ml-unread-count" aria-pressed={filter === "unread"} title={filter === "unread" ? "Show the whole inbox" : "Show only unread"} onClick={() => go(filter === "unread" ? "all" : "unread")}>{filter === "unread" ? <>Only unread<X aria-hidden /></> : `${Math.max(count("all"), threads.filter((t) => t.unread).length)} unread`}</button>}
            <span className="ml-space" />
            <Tool icon={Paperclip} label="Only with files" on={withFiles} onClick={() => setWithFiles(!withFiles)} />
            {threads.length > 0 && <Tool icon={CheckCheck} label="Select all shown" onClick={() => setPicked(new Set(threads.map(rowKey)))} />}
            <Tool icon={RefreshCw} label="Refresh" busy={loading} onClick={() => { void load(true); loadFolders(); }} />
          </>)}
        </div>
        {errors.length > 0 && <p className="ml-warn" role="alert">{errors.join(". ")}</p>}
        <ul className="ml-rows" aria-busy={loading}>
          {loading && !threads.length && <li className="ml-empty"><Loader2 className="animate-spin" aria-label="Loading mail" /></li>}
          {!loading && !threads.length && (
            <li className="ml-empty"><Mail aria-hidden /><b>{accounts.length ? (q ? "Nothing matches" : filter === "meetings" ? "No meetings ahead" : filter === "snoozed" ? "Nothing snoozed" : filter === "scheduled" ? "Nothing scheduled" : `Nothing in ${folderName(filter)}`) : "No Gmail account connected"}</b><span>{accounts.length ? (q ? "Try fewer words, or a name or address" : filter === "snoozed" ? "Snooze an email and it comes back to the inbox at the time you choose" : filter === "scheduled" ? "Write an email and choose Send later" : "New mail appears here by itself") : "Connect one in Settings"}</span></li>
          )}
          {threads.map((t, i) => {
            const head = filter === "all" && !submittedQuery && threads[0].top ? (i === 0 ? "New" : !t.top && threads[i - 1].top ? "Earlier" : "") : "", ask = mailAi.forThread(t.account, t.thread_id), badge = smartBadge(t.smart, t.unread);
            const on = selected && rowKey(selected) === rowKey(t), seal = sealOf(t), who = t.to_name && ["sent", "drafts", "scheduled"].includes(filter) ? `To ${t.to_name}` : t.from_name;
            return (
              <React.Fragment key={rowKey(t)}>{head && <li className="ml-group">{head}</li>}
              <SwipeLi on={touch && !picksOn && !inTrash && !inSpam && filter !== "scheduled"} row={t} act={act} className="ml-row" data-on={on || undefined} data-unread={t.unread || undefined} data-picked={picked.has(rowKey(t)) || undefined}>
                <button type="button" className="ml-tick" data-on={picked.has(rowKey(t)) || undefined} role="checkbox" aria-checked={picked.has(rowKey(t))} aria-label={`Select ${t.subject}`} onClick={() => toggle(t)}><span aria-hidden data-seal={seal || undefined}>{seal && !picked.has(rowKey(t)) ? <Seal state={seal} /> : (who.replace(/^To /, "")[0] || "?").toUpperCase()}</span></button>
                <button type="button" className="ml-open" aria-current={on ? "true" : undefined} {...(touch ? hold(() => { setPicking(true); if (!picked.has(rowKey(t))) toggle(t); }) : {})} onClick={() => (picksOn ? toggle(t) : void openThread(t))}>
                  <span className="ml-who">{who}{t.message_count > 1 && <i>{t.message_count}</i>}</span>
                  <time dateTime={t.date || undefined}>{t.unread && <em>Unread</em>}{shortDate(t.date)}</time>
                  <span className="ml-subject">{t.important && <Bookmark aria-label="Important" />}{t.subject}</span>
                  <span className="ml-snippet">{t.snippet}</span>
                  {(badge || ask || t.later || t.came_back || t.project || t.tasks.length > 0 || t.needs_reply || Boolean(t.labels?.length)) && (
                    <span className="ml-tags">
                      {badge && <i data-smart={badge.kind} data-loud={badge.loud || undefined}>{badge.kind === "meeting" ? <Video aria-hidden /> : <CircleAlert aria-hidden />}{badge.text}</i>}
                      {ask && <i data-tone="when">{mailAiLine(ask)}</i>}
                      {t.later && <i data-tone="when">{t.later.kind === "send" ? "Goes out" : "Back"} {laterText(t.later.due_at)}</i>}
                      {t.came_back && <i data-tone="when">Back from snooze</i>}
                      {t.needs_reply && <i data-tone="ask">Reply owed</i>}
                      {t.project && <i>{t.project.code}</i>}
                      {t.tasks.length > 0 && <i>{t.tasks.length} task{t.tasks.length > 1 ? "s" : ""}</i>}
                      {t.labels?.slice(0, 3).map((l) => <i key={l}>{l.split("/").pop()}</i>)}
                    </span>
                  )}
                </button>
                <span className="ml-quick">
                  {!inTrash && !inSpam && filter !== "scheduled" && <><Tool icon={Archive} label="Archive" onClick={() => void act("archive", [t])} /><Tool icon={Trash2} label="Trash" onClick={() => void act("trash", [t])} /></>}
                  <Tool icon={Star} label={t.starred ? "Remove star" : "Star"} on={t.starred} onClick={() => void act(t.starred ? "unstar" : "star", [t])} />
                </span>
              </SwipeLi></React.Fragment>
            );
          })}
          {next && threads.length > 0 && <li><button type="button" className="ml-more" disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? "Loading…" : "Load older mail"}</button></li>}
        </ul>
      </section>

      <section className="ml-read" ref={reader} aria-label="Conversation">
        {!selected ? (
          <div className="ml-empty"><MailOpen aria-hidden /><b>No conversation open</b><span>J and K move through the list, E archives, C writes a new email</span></div>
        ) : (<>
          <div className="ml-bar ml-read-bar">
            {touch ? <button type="button" className="tu-where ml-back" aria-label="Back to the list" onClick={close}><ArrowLeft aria-hidden /><b>{submittedQuery ? "Results" : folderName(filter)}</b></button> : <Tool icon={ArrowLeft} label="Back to the list" className="ml-back" onClick={close} />}
            {moves([selected])}{snoozeMenu("open", [selected])}
            <span className="ml-pop"><Tool icon={Tag} label="Labels" onClick={() => setLabelsFor(labelsFor === "open" ? null : "open")} />{labelsFor === "open" && labelMenu([selected])}</span>
            <span className="ml-space" />
            <Tool icon={CalendarPlus} label="Schedule a meeting" onClick={() => setPlanning(planning === rowKey(selected) ? "" : rowKey(selected))} />
            <Tool icon={ListPlus} label="Create task" onClick={() => openQuickAdd(`${selected.subject}, reply to ${selected.from_name}${selected.project ? ` #${selected.project.code}` : ""}`)} />
            <a className="ml-tool" href={gmailThreadUrl(selected.account, selected.thread_id)} target="_blank" rel="noopener noreferrer" aria-label="Open in Gmail" title="Open in Gmail"><ExternalLink aria-hidden /></a>
          </div>
          <div className="ml-subject-line">
            <h2 className="sos-display">{selected.subject}</h2>
            <p>{[selected.account, selected.project?.code, ...(selected.labels || [])].filter(Boolean).join(", ")}</p>
            {sealOf(selected) && <p className="ml-state" role="status"><Seal state={sealOf(selected)!} />{selected.unread ? (sealOf(selected) === "reading" ? "Unread, marked as read after 3 seconds" : refused || "Unread") : nowRead?.saved ? "Read, also in Gmail" : "Read, telling Gmail"}</p>}
          </div>
          {detail && <MailSmart key={`smart-${rowKey(selected)}`} row={selected} planning={planning === rowKey(selected)} setPlanning={(on) => setPlanning(on ? rowKey(selected) : "")} onChange={(smart) => { patchRows([selected], { smart }); loadFolders(); }} toast={pushToast} />}
          {detailLoading && !detail && <div className="ml-empty"><Loader2 className="animate-spin" aria-label="Loading conversation" /></div>}
          {detail && trail[0] && <MessageCard key={trail[0].id} m={trail[0]} account={detail.account} defaultOpen />}
          {detail && <QuickReply key={rowKey(detail)} detail={detail} row={selected} accounts={accounts} onForward={forward} onFull={setCompose} onSent={() => { detailCache.delete(dkeyOf(selected)); void load(true); }} />}
          {detail && trail.length > 1 && <Trail key={`trail-${rowKey(detail)}`} list={trail.slice(1)} account={detail.account} />}
        </>)}
      </section>

      {touchParts}
      <AnimatePresence>{compose && <ComposeModal initial={compose} people={people} onClose={() => setCompose(null)} onReopen={setCompose} onDone={() => { listCache.delete(listKey("drafts", account, "")); listCache.delete(listKey("sent", account, "")); listCache.delete(listKey("scheduled", account, "")); void load(true); loadFolders(); }} />}</AnimatePresence>
    </div>
  );
};

/** A row of the list. In the touch layout it can be pushed: right for read or unread, left to archive. */
const SwipeLi: React.FC<React.LiHTMLAttributes<HTMLLIElement> & { on: boolean; row: ThreadRow; act: (a: Action, rows: ThreadRow[]) => unknown; children?: React.ReactNode }> = ({ on, row, act, children, className, ...rest }) => on ? (
  <li className="tu-li"><Swipe right={{ icon: row.unread ? MailOpen : Mail, label: row.unread ? "Read" : "Unread", run: () => void act(row.unread ? "read" : "unread", [row]) }} left={{ icon: Archive, label: "Archive", gone: true, run: () => void act("archive", [row]) }}><div className={className} {...(rest as React.HTMLAttributes<HTMLDivElement>)}>{children}</div></Swipe></li>
) : <li className={className} {...rest}>{children}</li>;

const Tool: React.FC<{ icon: LucideIcon; label: string; onClick: () => void; on?: boolean; busy?: boolean; words?: boolean; className?: string }> = ({ icon: Icon, label, onClick, on, busy, words, className = "" }) => (
  <button type="button" className={`ml-tool ${className}`} data-on={on || undefined} data-words={words || undefined} aria-label={label} title={label} onClick={onClick}><Icon aria-hidden className={busy ? "animate-spin" : undefined} />{words && <span>{label}</span>}</button>
);

const Pop: React.FC<{ onClose: () => void; children: React.ReactNode }> = ({ onClose, children }) => {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const f = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.parentElement?.contains(e.target as Node)) onClose(); };
    box.current?.querySelector("button")?.focus();
    document.addEventListener("pointerdown", f); document.addEventListener("keydown", f);
    return () => { document.removeEventListener("pointerdown", f); document.removeEventListener("keydown", f); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="ml-menu ml-when" ref={box}>{children}</div>;
};

const LabelMenu: React.FC<{ all: string[]; on: (l: string) => boolean; onPick: (l: string, has: boolean) => void; onClose: () => void }> = ({ all, on, onPick, onClose }) => {
  const [find, setFind] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const f = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.parentElement?.contains(e.target as Node)) onClose(); };
    document.addEventListener("pointerdown", f); document.addEventListener("keydown", f);
    return () => { document.removeEventListener("pointerdown", f); document.removeEventListener("keydown", f); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const name = find.trim(), list = all.filter((l) => l.toLowerCase().includes(name.toLowerCase()));
  return (
    <div className="ml-menu" ref={box}>
      <input autoFocus aria-label="Find or create a label" placeholder="Find or create" value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && name) { onPick(list[0] || name, false); onClose(); } }} />
      <div>{list.map((l) => { const has = on(l); return <button key={l} type="button" role="menuitemcheckbox" aria-checked={has} onClick={() => onPick(l, has)}><Tag aria-hidden /><span>{l}</span>{has && <CheckCheck aria-hidden />}</button>; })}
        {name && !all.some((l) => l.toLowerCase() === name.toLowerCase()) && <button type="button" onClick={() => { onPick(name, false); onClose(); }}><Plus aria-hidden /><span>Create “{name}”</span></button>}</div>
    </div>
  );
};

/** The older emails of a conversation, one line each, newest first. */
const Trail: React.FC<{ list: ThreadMessage[]; account: string }> = ({ list, account }) => {
  const [all, setAll] = useState(list.length <= 6);
  return (
    <section className="ml-trail" aria-label="Earlier emails">
      <h3>Earlier <span>{list.length}</span></h3>
      {(all ? list : list.slice(0, 5)).map((m) => <MessageCard key={m.id} m={m} account={account} defaultOpen={false} />)}
      {!all && <button type="button" className="ml-more" onClick={() => setAll(true)}>Show {list.length - 5} older</button>}
    </section>
  );
};
const whenOf = (d: string) => { const t = parseISO(d); return isToday(t) ? format(t, "h:mm a") : format(t, isThisYear(t) ? "d MMM, h:mm a" : "d MMM yyyy"); };

const MessageCard: React.FC<{ m: ThreadMessage; account: string; defaultOpen: boolean }> = ({ m, account, defaultOpen }) => {
  const [open, setOpen] = useState(defaultOpen);
  const [designed, setDesigned] = useState(false);
  const [older, setOlder] = useState(false), [everyone, setEveryone] = useState(false);
  const parts = useMemo(() => splitQuote(m.text), [m.text]), many = namesIn(m.to).length + namesIn(m.cc).length > 2;
  const [busyAtt, setBusyAtt] = useState<number | null>(null);
  const [attError, setAttError] = useState("");
  const grab = async (i: number, openIt: boolean) => {
    setBusyAtt(i); setAttError("");
    try { await downloadAttachment(account, m.id, m.attachments[i], openIt); } catch (e: any) { setAttError(e?.message || "Download failed"); } finally { setBusyAtt(null); }
  };
  return (
    <article className="ml-msg" data-shut={!open || undefined}>
      <button type="button" className="ml-msg-head" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span><b>{m.sent ? "You" : m.from.name || m.from.email}</b>{!open && <small>{parts.now.replace(/\s+/g, " ").trim().slice(0, 160) || "No text"}</small>}</span>
        <time dateTime={m.date || undefined} title={m.date ? format(parseISO(m.date), "EEEE d MMM yyyy, h:mm a") : undefined}>{!open && m.attachments.length > 0 && <Paperclip aria-label="Has files" />}{m.date ? whenOf(m.date) : ""}</time>
      </button>
      {open && (<>
        <p className="ml-to">{everyone || !many ? <>{m.from.email} to {m.to}{m.cc ? `, copy to ${m.cc}` : ""}</> : <>To {shortPeople([m.to, m.cc].filter(Boolean).join(", "))}</>}{many && <button type="button" aria-expanded={everyone} onClick={() => setEveryone(!everyone)}>{everyone ? "Less" : "Details"}</button>}</p>
        {designed ? <MailFrame account={account} messageId={m.id} /> : <pre className="ml-text">{m.text ? <Linkified text={older ? m.text : parts.now} /> : "This email has no text"}</pre>}
        {!designed && parts.older && <button type="button" className="ml-older" aria-expanded={older} onClick={() => setOlder(!older)}>{older ? "Hide the quoted emails" : "Show the quoted emails"}</button>}
        {m.attachments.length > 0 && (
          <div className="ml-files">
            {m.attachments.map((a, i) => (
              <span key={i}>
                <button type="button" disabled={busyAtt !== null} onClick={() => void grab(i, false)} title={`Download ${a.filename}`}>{busyAtt === i ? <Loader2 className="animate-spin" /> : /^image\//.test(a.mimeType) ? <ImageIcon /> : <Download />}<span>{a.filename}</span><small>{fmtSize(a.size)}</small></button>
                {/^(image\/|application\/pdf|text\/|video\/|audio\/)/.test(a.mimeType || "") && <button type="button" disabled={busyAtt !== null} onClick={() => void grab(i, true)}>Open</button>}
              </span>
            ))}
          </div>
        )}
        {attError && <p className="ml-warn" role="alert">{attError}</p>}
        {(m.has_html || m.unsubscribe) && <p className="ml-links">
          {m.has_html && <button type="button" aria-pressed={designed} onClick={() => setDesigned(!designed)}>{designed ? "Show as plain text" : "Show original look"}</button>}
          {m.unsubscribe && <a href={m.unsubscribe} target="_blank" rel="noopener noreferrer">Unsubscribe</a>}
        </p>}
      </>)}
    </article>
  );
};

const QuickReply: React.FC<{ detail: ThreadDetail; row: ThreadRow; accounts: MailAccountInfo[]; onSent: () => void; onForward: () => void; onFull: (c: ComposeStart) => void }> = ({ detail, row, accounts, onSent, onForward, onFull }) => {
  const { pushToast } = useStudioOS();
  const [body, setBody] = useState("");
  const [everyone, setEveryone] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const acct = accounts.find((a) => a.email === detail.account);
  const [signature, setSignature] = useState(acct?.has_signature ? detail.account : "default");
  const [calling, setCalling] = useState(false), { forThread } = useMailAi(), asked = forThread(detail.account, detail.thread_id);
  const [busy, setBusy] = useState<"ai" | "draft" | "later" | null>(null);
  const [timing, setTiming] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null), picker = useRef<HTMLInputElement>(null);
  const real = detail.messages.filter((m) => !m.draft), lastInbound = [...real].reverse().find((m) => !m.sent) || real[real.length - 1];
  const onlySent = Boolean(lastInbound?.sent);
  const mine = new Set(accounts.map((a) => a.email.toLowerCase()));
  const addresses = (s: string) => (s.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) || []).map((x) => x.toLowerCase());
  const to = onlySent ? addresses(lastInbound!.to) : [lastInbound?.from.email || row.from_email];
  const cc = lastInbound ? [...new Set([...(onlySent ? [] : addresses(lastInbound.to)), ...addresses(lastInbound.cc)])].filter((x) => !mine.has(x) && !to.includes(x)) : [];
  useEffect(() => {
    const f = (e: Event) => { setEveryone((e as CustomEvent).detail === "all"); ref.current?.focus(); ref.current?.scrollIntoView({ block: "center" }); };
    const put = (e: Event) => { const text = String((e as CustomEvent).detail || ""); setBody((b) => (b.trim() ? `${b.trimEnd()}\n\n${text}` : text)); requestAnimationFrame(() => { const el = ref.current; if (!el) return; el.focus(); el.setSelectionRange(el.value.length, el.value.length); el.scrollIntoView({ block: "center" }); }); };
    window.addEventListener("sos-mail-reply", f); window.addEventListener("sos-mail-fill", put);
    return () => { window.removeEventListener("sos-mail-reply", f); window.removeEventListener("sos-mail-fill", put); };
  }, []);
  const aiDraft = async () => {
    setBusy("ai");
    try {
      const res = await studioApi<{ text: string }>("/api/studio-os/mail/ai-draft", { body: { account: detail.account, thread_id: detail.thread_id } });
      setBody(res.text); setTimeout(() => ref.current?.focus(), 30);
    } catch (err: any) { pushToast(err?.message || "AI draft unavailable", "warn"); } finally { setBusy(null); }
  };
  const subject = lastInbound?.subject || row.subject, references = [lastInbound?.references, lastInbound?.message_id_header].filter(Boolean).join(" ") || undefined;
  const submit = async (mode: "send" | "draft" | "later", at?: Date) => {
    if (!body.trim()) return pushToast("Write a reply first", "warn");
    const text = body, sentFiles = files;
    const message = { account: detail.account, to, cc: everyone ? cc : [], subject, body: text, thread_id: detail.thread_id, in_reply_to: lastInbound?.message_id_header || undefined, references, signature, mode, send_at: at?.toISOString(), project_id: row.project?.id };
    if (mode === "send") {
      setBody(""); setFiles([]);
      return sendSoon(() => postMail(message, sentFiles, []), pushToast, { undo: () => { setBody(text); setFiles(sentFiles); }, sent: () => { mailWasSent(asked); onSent(); } });
    }
    setBusy(mode);
    try {
      const id = (await postMail(message, files, [])).later?.id;
      if (at) mailWasSent(asked);
      if (at && id) { pushToast(`Goes out ${laterText(at)}`, "success", { label: "Undo", onClick: () => { cancelLater([id]).then(() => { pushToast("Not scheduled. The reply is in Drafts", "info"); onSent(); }).catch((e: any) => pushToast(e?.message || "Could not take it back", "warn")); } }); onSent(); } else pushToast("Saved to Gmail drafts", "success");
      setBody(""); setFiles([]); setTiming(false);
    } catch (err: any) { pushToast(err?.message || "Couldn't save", "warn"); } finally { setBusy(null); }
  };
  return (
    <div className="ml-reply">
      <div className="ml-reply-how" role="group" aria-label="How to answer">
        <button type="button" aria-pressed={!everyone} onClick={() => { setEveryone(false); ref.current?.focus(); }}><Reply aria-hidden /> Reply</button>
        {cc.length > 0 && <button type="button" aria-pressed={everyone} onClick={() => { setEveryone(true); ref.current?.focus(); }}><ReplyAll aria-hidden /> Reply all</button>}
        <button type="button" onClick={onForward}><Forward aria-hidden /> Forward</button>
        <small>To {[...to, ...(everyone ? cc : [])].join(", ")}</small>
      </div>
      <MailAi account={detail.account} threadId={detail.thread_id} projectId={row.project?.id} subject={subject} text={body} setText={setBody} open={calling} setOpen={setCalling} toast={(t, a) => pushToast(t, "info", a)} />
      <textarea ref={ref} aria-label="Reply" value={body} rows={Math.min(16, Math.max(4, body.split("\n").length + 1))} placeholder="Write a reply" onChange={(e) => setBody(e.target.value)} onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); void submit("send"); } }} />
      {files.length > 0 && <div className="ml-files">{files.map((f, i) => <span key={f.name + i}><button type="button" onClick={() => setFiles((l) => l.filter((x) => x !== f))} title={`Remove ${f.name}`}><X /><span>{f.name}</span><small>{fmtSize(f.size)}</small></button></span>)}</div>}
      <div className="ml-reply-foot">
        {!asked && <button type="button" className="ml-ai" aria-expanded={calling} onClick={() => setCalling(!calling)}><PhoneCall aria-hidden /> Call an AI</button>}
        <button type="button" className="ml-ai" disabled={Boolean(busy)} onClick={() => void aiDraft()}>{busy === "ai" ? <Loader2 className="animate-spin" /> : <Sparkles aria-hidden />} Draft with AI</button>
        <input ref={picker} type="file" multiple hidden onChange={(e) => { const list = Array.from(e.target.files || []); e.target.value = ""; setFiles((f) => [...f, ...list]); }} />
        <Tool icon={Paperclip} label="Attach files" onClick={() => picker.current?.click()} />
        <Tool icon={PenSquare} label="Open in the full editor" onClick={() => { onFull({ title: "Reply", account: detail.account, to: to.join(", "), cc: everyone ? cc.join(", ") : "", subject, body, threadId: detail.thread_id, inReplyTo: lastInbound?.message_id_header, references, projectId: row.project?.id, files, signature }); setBody(""); setFiles([]); }} />
        <ThemedSelect aria-label="Signature" value={signature} onChange={(e) => setSignature(e.target.value)} className="ml-account">{signatureOptions(accounts).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</ThemedSelect>
        <span className="ml-space" />
        <button type="button" className="ml-ai" disabled={Boolean(busy)} onClick={() => void submit("draft")}>{busy === "draft" ? <Loader2 className="animate-spin" /> : <FileText aria-hidden />} Save draft</button>
        <Tool icon={CalendarClock} label="Send later" busy={busy === "later"} onClick={() => { if (acct && !acct.can_send) return pushToast("Reconnect this account in Settings to allow sending", "warn"); setTiming(!timing); }} />
        <button type="button" className="ml-compose" disabled={Boolean(busy) || (acct && !acct.can_send)} title={acct && !acct.can_send ? "Reconnect this account in Settings to allow sending" : "Ctrl or Cmd + Enter"} onClick={() => void submit("send")}><Send aria-hidden /> {asked?.status === "proposed" && body.trim() ? "Approve and send" : "Send"}</button>
      </div>
      {timing && <div className="lt-box"><LaterPicker title="When should it go out?" busy={Boolean(busy)} onPick={(at) => void submit("later", at)} /></div>}
    </div>
  );
};

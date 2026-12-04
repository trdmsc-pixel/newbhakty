/**
 * WhatsApp — the owner's WhatsApp chats (synced through the WhatSync MCP) in a WhatsApp-like view,
 * linked to clients and projects, with AI that turns chats into clients, projects, tasks and project updates.
 * Read-only: nothing is ever sent to WhatsApp from here.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { format, isToday, isYesterday, isSameDay, differenceInCalendarDays } from "date-fns";
import {
  ArrowLeft, Check, CheckCheck, ChevronDown, EyeOff, FileText, FolderKanban, Image as ImageIcon, Link2, ListPlus, Loader2,
  MessageCircle, Mic, PanelRightClose, PanelRightOpen, RefreshCw, Search, Sparkles, UserPlus, Users, Video, X,
} from "lucide-react";
import { supabase } from "../../lib/supabase";
import { studioApi } from "../api";
import { useStudioOS } from "../StudioOSContext";
import { syncAll, useWaStatus, WA_DARK, WA_GREEN, WhatsAppConnect } from "../components/WhatsAppConnect";

interface Chat {
  id: string; conversation_id: string; name: string | null; phone: string | null; is_group: boolean;
  last_message_at: string | null; last_preview: string | null; last_direction: string | null;
  message_count: number; unread_count: number; client_id: string | null; project_id: string | null;
  link_source: string | null; hidden: boolean; summary: Summary | null; summarized_at: string | null; backfilled: boolean;
}
interface Summary { headline: string; status_of_work: string; client_requests: string[]; decisions: string[]; next_steps: string[]; waiting_on: "studio" | "client" | "none"; mood: string; project: string | null; at: string }
interface Msg { id: string; sent_at: string; direction: "inbound" | "outbound"; sender: string | null; sender_name: string | null; type: string; text: string | null; attachment: any; quoted_text: string | null; delivery_status: string | null }
type Filter = "all" | "clients" | "unlinked" | "groups" | "hidden";
type ScanTarget = "link" | "clients" | "projects" | "tasks" | "updates";
interface ScanResult { target: ScanTarget; scanned: number; created: Array<{ kind: string; label: string; id: string }>; skipped: string[]; message?: string; days: number }

const SCANS: Array<{ id: ScanTarget; label: string; hint: string; icon: React.ReactNode }> = [
  { id: "link", label: "Identify clients in chats", hint: "Match unlinked chats to your clients and projects", icon: <Link2 className="w-4 h-4" /> },
  { id: "updates", label: "Project updates", hint: "Status of work, requests and next steps from linked chats", icon: <Sparkles className="w-4 h-4" /> },
  { id: "tasks", label: "Find tasks", hint: "Requests, promises and replies owed → Tasks", icon: <ListPlus className="w-4 h-4" /> },
  { id: "projects", label: "Find new projects", hint: "Briefs and enquiries → Projects (with stages)", icon: <FolderKanban className="w-4 h-4" /> },
  { id: "clients", label: "Find new clients", hint: "People who want work done → Clients", icon: <UserPlus className="w-4 h-4" /> },
];

const PALETTE = ["#E9435E", "#7C3AED", "#0EA5E9", "#F59E0B", "#10B981", "#EC4899", "#6366F1", "#14B8A6", "#F97316"];
const colorFor = (s: string) => PALETTE[[...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % PALETTE.length];
const titleOf = (c: Chat) => c.name || (c.phone ? `+${c.phone}` : c.conversation_id.split("@")[0]);
const initials = (s: string) => (s.replace(/[^\p{L}\p{N} ]/gu, "").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("") || "#").toUpperCase();
const when = (iso?: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  if (isToday(d)) return format(d, "HH:mm");
  if (isYesterday(d)) return "Yesterday";
  return differenceInCalendarDays(new Date(), d) < 7 ? format(d, "EEE") : format(d, "dd/MM/yy");
};
const dayLabel = (d: Date) => (isToday(d) ? "Today" : isYesterday(d) ? "Yesterday" : differenceInCalendarDays(new Date(), d) < 7 ? format(d, "EEEE") : format(d, "d MMMM yyyy"));

/* Linkify plain text safely (no HTML injection — React escapes). */
function Linkified({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s]+)/g);
  return <>{parts.map((p, i) => (/^https?:\/\//.test(p) ? <a key={i} href={p} target="_blank" rel="noreferrer noopener" className="underline break-all" style={{ color: "var(--sos-wa-link)" }}>{p}</a> : <React.Fragment key={i}>{p}</React.Fragment>))}</>;
}

const Avatar: React.FC<{ chat: Chat; size?: number }> = ({ chat, size = 44 }) => {
  const t = titleOf(chat);
  return (
    <span className="rounded-full grid place-items-center shrink-0 text-white font-semibold" style={{ width: size, height: size, background: chat.is_group ? "#8696A0" : colorFor(t), fontSize: size * 0.36 }}>
      {chat.is_group ? <Users style={{ width: size * 0.45, height: size * 0.45 }} /> : initials(t)}
    </span>
  );
};

export const WhatsAppScreen: React.FC = () => {
  const { clients, projects, pushToast, openProject, setRoute } = useStudioOS() as any;
  const { status, reload: reloadStatus } = useWaStatus();
  const [chats, setChats] = useState<Chat[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Set<string> | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [msgLoading, setMsgLoading] = useState(false);
  const [hasOlder, setHasOlder] = useState(false);
  const [syncing, setSyncing] = useState<string | null>(null);
  const [scanOpen, setScanOpen] = useState(false);
  const [scanning, setScanning] = useState<ScanTarget | null>(null);
  const [result, setResult] = useState<ScanResult | null>(null);
  const [panel, setPanel] = useState(() => { try { return localStorage.getItem("sos-wa-panel") !== "0"; } catch { return true; } });
  const threadRef = useRef<HTMLDivElement>(null);

  const loadChats = useCallback(async () => {
    const { data } = await supabase.from("studio_wa_chats").select("id,conversation_id,name,phone,is_group,last_message_at,last_preview,last_direction,message_count,unread_count,client_id,project_id,link_source,hidden,summary,summarized_at,backfilled").order("last_message_at", { ascending: false, nullsFirst: false }).limit(1000);
    setChats((data || []) as Chat[]);
    setLoading(false);
  }, []);
  useEffect(() => { loadChats(); }, [loadChats]);
  useEffect(() => {
    const ch = supabase.channel("wa-chats").on("postgres_changes", { event: "*", schema: "public", table: "studio_wa_chats" }, () => loadChats()).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [loadChats]);

  const sync = useCallback(async (quiet = false) => {
    if (syncing) return;
    setSyncing("Syncing…");
    try {
      const r = await syncAll((s) => setSyncing(`+${(s.messages_added || 0) + (s.backfilled || 0)} messages${s.pending?.backfill ? ` · loading history of ${s.pending.backfill} chats` : ""}`), quiet ? 3 : 12);
      if (!quiet) pushToast(r?.errors?.length ? `Synced — ${r.errors[0]}` : "WhatsApp is up to date", r?.errors?.length ? "warn" : "success");
    } catch (e: any) { if (!quiet) pushToast(e.message, "warn"); }
    setSyncing(null);
    loadChats(); reloadStatus();
  }, [syncing, pushToast, loadChats, reloadStatus]);

  // Fresh on open (if the last sync is >3 min old), then quietly every 4 minutes while the screen is open.
  const connected = Boolean(status?.signed_in);
  useEffect(() => {
    if (!connected) return;
    const stale = !status?.last_sync_at || Date.now() - new Date(status.last_sync_at).getTime() > 3 * 60_000;
    if (stale) sync(true);
    const t = setInterval(() => { if (document.visibilityState === "visible") sync(true); }, 4 * 60_000);
    return () => clearInterval(t);
  }, [connected]); // eslint-disable-line react-hooks/exhaustive-deps

  // Message search (debounced) → chat ids
  useEffect(() => {
    const s = q.trim();
    if (s.length < 3) { setHits(null); return; }
    const t = setTimeout(async () => {
      const { data } = await supabase.from("studio_wa_messages").select("chat_id").ilike("text", `%${s.replace(/[%_]/g, "")}%`).limit(300);
      setHits(new Set((data || []).map((r: any) => r.chat_id)));
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const clientName = useCallback((id?: string | null) => clients.find((c: any) => c.id === id)?.name || "", [clients]);
  const projectOf = useCallback((id?: string | null) => projects.find((p: any) => p.id === id), [projects]);

  const counts = useMemo(() => ({
    all: chats.filter((c) => !c.hidden).length,
    clients: chats.filter((c) => !c.hidden && c.client_id).length,
    unlinked: chats.filter((c) => !c.hidden && !c.client_id && !c.is_group).length,
    groups: chats.filter((c) => !c.hidden && c.is_group).length,
    hidden: chats.filter((c) => c.hidden).length,
  }), [chats]);
  const visible = useMemo(() => {
    const s = q.trim().toLowerCase();
    return chats.filter((c) => {
      if (filter === "hidden" ? !c.hidden : c.hidden) return false;
      if (filter === "clients" && !c.client_id) return false;
      if (filter === "unlinked" && (c.client_id || c.is_group)) return false;
      if (filter === "groups" && !c.is_group) return false;
      if (!s) return true;
      return titleOf(c).toLowerCase().includes(s) || (c.phone || "").includes(s.replace(/\D/g, "") || "~") || clientName(c.client_id).toLowerCase().includes(s) || hits?.has(c.id);
    });
  }, [chats, filter, q, hits, clientName]);

  const active = chats.find((c) => c.id === activeId) || null;

  const loadMsgs = useCallback(async (chatId: string, before?: string) => {
    setMsgLoading(true);
    let qq = supabase.from("studio_wa_messages").select("id,sent_at,direction,sender,sender_name,type,text,attachment,quoted_text,delivery_status").eq("chat_id", chatId).order("sent_at", { ascending: false }).limit(150);
    if (before) qq = qq.lt("sent_at", before);
    const { data } = await qq;
    const rows = ((data || []) as Msg[]).reverse();
    setHasOlder((data || []).length === 150);
    setMsgs((m) => (before ? [...rows, ...m] : rows));
    setMsgLoading(false);
    if (!before) requestAnimationFrame(() => { const el = threadRef.current; if (el) el.scrollTop = el.scrollHeight; });
  }, []);
  useEffect(() => { if (activeId) loadMsgs(activeId); else setMsgs([]); }, [activeId, loadMsgs]);
  // New messages for the open chat arrive with the chat row update.
  const activeLast = active?.last_message_at;
  useEffect(() => { if (activeId && msgs.length && activeLast && activeLast > msgs[msgs.length - 1].sent_at) loadMsgs(activeId); }, [activeLast]); // eslint-disable-line react-hooks/exhaustive-deps

  const updateChat = async (id: string, patch: Partial<Chat>) => {
    setChats((cs) => cs.map((c) => (c.id === id ? { ...c, ...patch } : c)));
    const { error } = await supabase.from("studio_wa_chats").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id);
    if (error) { pushToast(error.message, "warn"); loadChats(); }
  };

  const scan = async (target: ScanTarget, chatIds?: string[]) => {
    setScanOpen(false); setScanning(target);
    try {
      const r = await studioApi<Omit<ScanResult, "target">>("/api/studio-os/whatsapp/scan", { body: { target, ...(chatIds ? { chat_ids: chatIds, days: 120 } : {}) } });
      if (chatIds && target === "updates") pushToast(r.created.length ? "Update written" : r.message || "Nothing new in this chat", r.created.length ? "success" : "info");
      else setResult({ target, ...r });
      loadChats();
    } catch (e: any) { pushToast(e.message, "warn"); }
    setScanning(null);
  };

  const openAttachment = async (m: Msg) => {
    try {
      const { url } = await studioApi<{ url: string }>("/api/studio-os/whatsapp/attachment", { body: { message_id: m.id } });
      window.open(url, "_blank", "noopener");
    } catch (e: any) { pushToast(e.message, "warn"); }
  };

  /* ---------- not connected ---------- */
  if (status && !connected && !chats.length) {
    return (
      <div className="space-y-5 pb-16 max-w-3xl">
        <Header />
        <WhatsAppConnect onChange={() => { reloadStatus(); loadChats(); }} />
        <div className="sos-card p-5 text-[13px] space-y-2" style={{ color: "var(--sos-text-2)" }}>
          <p className="font-semibold" style={{ color: "var(--sos-text-1)" }}>What happens once you connect</p>
          <p>1. Your saved WhatsApp chats are copied into Studio OS (newest first, then older history in the background).</p>
          <p>2. Chats are matched to clients by phone number; AI identifies the rest.</p>
          <p>3. AI turns client chats into project updates, tasks, new projects and new clients — you choose what to run.</p>
        </div>
      </div>
    );
  }

  /* ---------- main ---------- */
  const listPane = (
    <div className={`flex flex-col min-h-0 border-r ${activeId ? "hidden md:flex" : "flex"} md:w-[340px] lg:w-[380px] w-full shrink-0`} style={{ borderColor: "var(--sos-border)" }}>
      <div className="p-3 space-y-2.5 border-b" style={{ borderColor: "var(--sos-border)" }}>
        <div className="relative">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2" style={{ color: "var(--sos-text-3)" }} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search chats, numbers, messages" className="w-full h-10 pl-9 pr-8 rounded-xl text-[13.5px] outline-none" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }} />
          {q && <button type="button" onClick={() => setQ("")} className="absolute right-2 top-1/2 -translate-y-1/2 p-1" aria-label="Clear search" style={{ color: "var(--sos-text-3)" }}><X className="w-3.5 h-3.5" /></button>}
        </div>
        <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
          {(["all", "clients", "unlinked", "groups", ...(counts.hidden ? ["hidden"] : [])] as Filter[]).map((f) => (
            <button key={f} type="button" onClick={() => setFilter(f)} className="h-8 px-3 rounded-full text-[12.5px] font-medium whitespace-nowrap shrink-0 transition-colors"
              style={filter === f ? { background: "rgba(37,211,102,.16)", color: WA_DARK } : { background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }}>
              {f === "all" ? "All" : f[0].toUpperCase() + f.slice(1)} <span className="opacity-60">{counts[f]}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="flex-1 overflow-y-auto">
        {loading ? (
          <div className="p-6 grid place-items-center"><Loader2 className="w-5 h-5 animate-spin" style={{ color: "var(--sos-text-3)" }} /></div>
        ) : !visible.length ? (
          <p className="p-6 text-center text-[13px]" style={{ color: "var(--sos-text-3)" }}>{chats.length ? "No chats match." : syncing ? "Bringing in your chats…" : "No chats yet — press Sync."}</p>
        ) : visible.map((c) => {
          const pr = projectOf(c.project_id);
          const on = c.id === activeId;
          return (
            <button key={c.id} type="button" onClick={() => setActiveId(c.id)} className="w-full text-left flex gap-3 px-3 py-2.5 transition-colors" style={{ background: on ? "var(--sos-surface-2)" : "transparent" }}>
              <Avatar chat={c} />
              <span className="flex-1 min-w-0 border-b pb-2.5 -mb-2.5" style={{ borderColor: "var(--sos-border)" }}>
                <span className="flex items-baseline gap-2">
                  <span className="flex-1 truncate text-[14.5px] font-medium" style={{ color: "var(--sos-text-1)" }}>{titleOf(c)}</span>
                  <span className="text-[11px] shrink-0" style={{ color: c.unread_count ? WA_GREEN : "var(--sos-text-3)" }}>{when(c.last_message_at)}</span>
                </span>
                <span className="flex items-center gap-1.5 mt-0.5">
                  {c.last_direction === "outbound" && <CheckCheck className="w-3.5 h-3.5 shrink-0" style={{ color: "#53BDEB" }} />}
                  <span className="flex-1 truncate text-[12.5px]" style={{ color: "var(--sos-text-2)" }}>{c.last_preview || (c.message_count ? `${c.message_count} messages` : "")}</span>
                  {c.unread_count > 0 && <span className="min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold grid place-items-center text-white" style={{ background: WA_GREEN }}>{c.unread_count}</span>}
                </span>
                {(c.client_id || c.summary?.waiting_on === "studio") && (
                  <span className="flex items-center gap-1.5 mt-1 flex-wrap">
                    {c.client_id && <span className="text-[10.5px] font-semibold px-1.5 py-0.5 rounded-md truncate max-w-[160px]" style={{ background: "var(--sos-violet-soft)", color: "var(--sos-primary)" }}>{clientName(c.client_id)}</span>}
                    {pr && <span className="text-[10.5px] font-semibold px-1.5 py-0.5 rounded-md" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }}>{pr.emoji} {pr.code}</span>}
                    {c.summary?.waiting_on === "studio" && <span className="text-[10.5px] font-semibold px-1.5 py-0.5 rounded-md" style={{ background: "rgba(245,158,11,.16)", color: "#B45309" }}>Reply owed</span>}
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );

  const threadPane = active ? (
    <div className={`flex-1 min-w-0 flex flex-col min-h-0 ${activeId ? "flex" : "hidden md:flex"}`}>
      <div className="h-[60px] px-3 flex items-center gap-3 border-b shrink-0" style={{ borderColor: "var(--sos-border)", background: "var(--sos-surface)" }}>
        <button type="button" onClick={() => setActiveId(null)} className="md:hidden p-1.5 -ml-1" aria-label="Back"><ArrowLeft className="w-5 h-5" style={{ color: "var(--sos-text-1)" }} /></button>
        <Avatar chat={active} size={40} />
        <div className="flex-1 min-w-0">
          <p className="text-[15px] font-semibold truncate" style={{ color: "var(--sos-text-1)" }}>{titleOf(active)}</p>
          <p className="text-[11.5px] truncate" style={{ color: "var(--sos-text-3)" }}>
            {active.is_group ? "Group" : active.phone ? `+${active.phone}` : ""}{active.message_count ? ` · ${active.message_count} messages` : ""}{!active.backfilled ? " · loading older history" : ""}
          </p>
        </div>
        <button type="button" onClick={() => scan("updates", [active.id])} disabled={Boolean(scanning)} title="AI update from this chat" className="h-9 px-3 rounded-full text-[12.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50" style={{ background: "var(--sos-violet-soft)", color: "var(--sos-primary)" }}>
          {scanning === "updates" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}<span className="hidden sm:inline">Update</span>
        </button>
        <button type="button" onClick={() => { const v = !panel; setPanel(v); try { localStorage.setItem("sos-wa-panel", v ? "1" : "0"); } catch {} }} className="hidden xl:inline-flex p-2 rounded-full" aria-label="Toggle details" style={{ color: "var(--sos-text-2)" }}>
          {panel ? <PanelRightClose className="w-5 h-5" /> : <PanelRightOpen className="w-5 h-5" />}
        </button>
      </div>
      <div ref={threadRef} className="flex-1 overflow-y-auto px-3 md:px-[6%] py-4 sos-wa-wall">
        {hasOlder && (
          <div className="text-center mb-3">
            <button type="button" onClick={() => loadMsgs(active.id, msgs[0]?.sent_at)} className="h-8 px-3 rounded-full text-[12px] font-medium shadow-sm" style={{ background: "var(--sos-wa-sys)", color: "var(--sos-text-2)" }}>
              {msgLoading ? "Loading…" : "Load older messages"}
            </button>
          </div>
        )}
        {!msgs.length && !msgLoading && <p className="text-center text-[12.5px] mt-10" style={{ color: "var(--sos-text-3)" }}>Messages for this chat arrive with the next sync.</p>}
        {msgs.map((m, i) => {
          const d = new Date(m.sent_at);
          const prev = msgs[i - 1];
          const newDay = !prev || !isSameDay(new Date(prev.sent_at), d);
          const out = m.direction === "outbound";
          const grouped = prev && !newDay && prev.direction === m.direction && prev.sender === m.sender && d.getTime() - new Date(prev.sent_at).getTime() < 5 * 60_000;
          const att = m.attachment;
          const icon = /image|photo|sticker/.test(m.type) ? <ImageIcon className="w-4 h-4" /> : /video/.test(m.type) ? <Video className="w-4 h-4" /> : /audio|voice|ptt/.test(m.type) ? <Mic className="w-4 h-4" /> : <FileText className="w-4 h-4" />;
          return (
            <React.Fragment key={m.id}>
              {newDay && (
                <div className="flex justify-center my-3"><span className="px-3 py-1 rounded-lg text-[11.5px] font-medium shadow-sm" style={{ background: "var(--sos-wa-sys)", color: "var(--sos-text-2)" }}>{dayLabel(d)}</span></div>
              )}
              <div className={`flex ${out ? "justify-end" : "justify-start"} ${grouped ? "mt-0.5" : "mt-2"}`}>
                <div className="relative max-w-[85%] md:max-w-[70%] rounded-lg px-2.5 pt-1.5 pb-1 shadow-sm text-[14px] leading-[1.4]"
                  style={{ background: out ? "var(--sos-wa-out)" : "var(--sos-wa-in)", color: "var(--sos-text-1)", borderTopRightRadius: out && !grouped ? 0 : undefined, borderTopLeftRadius: !out && !grouped ? 0 : undefined }}>
                  {active.is_group && !out && !grouped && <p className="text-[12.5px] font-semibold mb-0.5" style={{ color: colorFor(m.sender || "x") }}>{m.sender_name || (m.sender ? `+${String(m.sender).split("@")[0]}` : "")}</p>}
                  {m.quoted_text && (
                    <div className="mb-1 rounded-md px-2 py-1 text-[12.5px] border-l-4 line-clamp-3" style={{ background: "var(--sos-wa-quote)", borderColor: WA_DARK, color: "var(--sos-text-2)" }}>{m.quoted_text}</div>
                  )}
                  {att && (
                    <div className="mb-1 flex items-center gap-2 rounded-md px-2 py-1.5" style={{ background: "var(--sos-wa-quote)" }}>
                      <span style={{ color: WA_DARK }}>{icon}</span>
                      <span className="flex-1 min-w-0 text-[12.5px] truncate">{att.file_name || m.type}</span>
                      {att.download_available && <button type="button" onClick={() => openAttachment(m)} className="text-[12px] font-semibold" style={{ color: WA_DARK }}>Open</button>}
                    </div>
                  )}
                  {m.text ? <span className="whitespace-pre-wrap break-words"><Linkified text={m.text} /></span> : !att && <span className="italic" style={{ color: "var(--sos-text-3)" }}>[{m.type}]</span>}
                  <span className="float-right ml-2 mt-1.5 translate-y-0.5 inline-flex items-center gap-0.5 text-[10.5px]" style={{ color: "var(--sos-text-3)" }}>
                    {format(d, "HH:mm")}
                    {out && (m.delivery_status === "read" ? <CheckCheck className="w-3.5 h-3.5" style={{ color: "#53BDEB" }} /> : m.delivery_status === "delivered" ? <CheckCheck className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />)}
                  </span>
                </div>
              </div>
            </React.Fragment>
          );
        })}
      </div>
      <div className="px-4 py-2.5 border-t text-[12px] text-center shrink-0" style={{ borderColor: "var(--sos-border)", color: "var(--sos-text-3)", background: "var(--sos-surface)" }}>
        Read-only mirror · reply from WhatsApp on your phone
      </div>
    </div>
  ) : (
    <div className="flex-1 hidden md:grid place-items-center sos-wa-wall">
      <div className="text-center max-w-xs">
        <span className="w-16 h-16 rounded-full grid place-items-center mx-auto mb-3" style={{ background: "rgba(37,211,102,.14)", color: WA_DARK }}><MessageCircle className="w-8 h-8" /></span>
        <p className="text-[15px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Pick a chat</p>
        <p className="text-[12.5px] mt-1" style={{ color: "var(--sos-text-3)" }}>Link it to a client and project, and let AI write the project update.</p>
      </div>
    </div>
  );

  const detailPane = active && panel ? (
    <aside className="hidden xl:flex w-[320px] shrink-0 flex-col border-l overflow-y-auto" style={{ borderColor: "var(--sos-border)" }}>
      <div className="p-4 space-y-4">
        <div className="text-center">
          <div className="flex justify-center"><Avatar chat={active} size={72} /></div>
          <p className="mt-2 text-[16px] font-semibold" style={{ color: "var(--sos-text-1)" }}>{titleOf(active)}</p>
          {active.phone && <p className="text-[12.5px]" style={{ color: "var(--sos-text-3)" }}>+{active.phone}</p>}
        </div>

        <div className="space-y-2">
          <p className="text-[11px] uppercase tracking-wide font-semibold" style={{ color: "var(--sos-text-3)" }}>Linked to {active.link_source && <span className="normal-case tracking-normal font-normal">· {active.link_source === "phone" ? "by phone number" : active.link_source === "ai" ? "by AI" : "by you"}</span>}</p>
          <LinkSelect label="Client" value={active.client_id || ""} options={clients.map((c: any) => ({ id: c.id, label: c.name }))}
            onChange={(v) => updateChat(active.id, { client_id: v || null, project_id: v && projectOf(active.project_id)?.client_id === v ? active.project_id : null, link_source: v ? "manual" : null })} />
          <LinkSelect label="Project" value={active.project_id || ""} options={projects.filter((p: any) => !active.client_id || p.client_id === active.client_id).filter((p: any) => !["lost"].includes(p.status)).map((p: any) => ({ id: p.id, label: `${p.emoji || ""} ${p.code} — ${p.title}` }))}
            onChange={(v) => { const p = projectOf(v); updateChat(active.id, { project_id: v || null, ...(p && !active.client_id ? { client_id: p.client_id } : {}), link_source: "manual" }); }} />
          {active.project_id && <button type="button" onClick={() => openProject(active.project_id!)} className="text-[12.5px] font-semibold inline-flex items-center gap-1" style={{ color: "var(--sos-primary)" }}><FolderKanban className="w-3.5 h-3.5" /> Open project</button>}
        </div>

        <div className="rounded-2xl p-3.5 space-y-2.5" style={{ background: "var(--sos-surface-2)" }}>
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4" style={{ color: "var(--sos-primary)" }} />
            <p className="text-[13px] font-semibold flex-1" style={{ color: "var(--sos-text-1)" }}>Project update</p>
            {active.summarized_at && <span className="text-[10.5px]" style={{ color: "var(--sos-text-3)" }}>{when(active.summarized_at)}</span>}
          </div>
          {active.summary ? (
            <>
              <p className="text-[13.5px] font-semibold leading-snug" style={{ color: "var(--sos-text-1)" }}>{active.summary.headline}</p>
              {active.summary.status_of_work && <p className="text-[12.5px]" style={{ color: "var(--sos-text-2)" }}>{active.summary.status_of_work}</p>}
              {active.summary.waiting_on !== "none" && (
                <span className="inline-block text-[11px] font-semibold px-2 py-0.5 rounded-full" style={active.summary.waiting_on === "studio" ? { background: "rgba(245,158,11,.16)", color: "#B45309" } : { background: "rgba(37,211,102,.15)", color: WA_DARK }}>
                  Waiting on {active.summary.waiting_on === "studio" ? "you" : "the client"}
                </span>
              )}
              {([["Client asked", active.summary.client_requests], ["Decided", active.summary.decisions], ["Next", active.summary.next_steps]] as const).map(([k, list]) => list?.length ? (
                <div key={k}>
                  <p className="text-[10.5px] uppercase tracking-wide font-semibold mb-1" style={{ color: "var(--sos-text-3)" }}>{k}</p>
                  <ul className="space-y-1">{list.map((x, i) => <li key={i} className="text-[12.5px] flex gap-1.5" style={{ color: "var(--sos-text-1)" }}><span style={{ color: WA_DARK }}>•</span>{x}</li>)}</ul>
                </div>
              ) : null)}
            </>
          ) : <p className="text-[12.5px]" style={{ color: "var(--sos-text-3)" }}>No update yet. AI reads the recent messages and writes where the work stands{active.project_id ? ", saved to the project" : ""}.</p>}
          <div className="flex gap-2 pt-1">
            <button type="button" onClick={() => scan("updates", [active.id])} disabled={Boolean(scanning)} className="flex-1 h-9 rounded-full text-[12.5px] font-semibold text-white inline-flex items-center justify-center gap-1.5 disabled:opacity-50" style={{ background: "var(--sos-primary-fill)" }}>
              {scanning === "updates" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}{active.summary ? "Refresh" : "Write update"}
            </button>
            <button type="button" onClick={() => scan("tasks", [active.id])} disabled={Boolean(scanning) || !active.project_id} title={active.project_id ? "Find tasks in this chat" : "Link a project first"} className="flex-1 h-9 rounded-full text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50" style={{ background: "var(--sos-surface)", color: "var(--sos-text-1)" }}>
              {scanning === "tasks" ? <Loader2 className="w-4 h-4 animate-spin" /> : <ListPlus className="w-4 h-4" />}Tasks
            </button>
          </div>
        </div>

        {!active.client_id && !active.is_group && (
          <button type="button" onClick={() => scan("clients", [active.id])} disabled={Boolean(scanning)} className="w-full h-9 rounded-full text-[12.5px] font-semibold border inline-flex items-center justify-center gap-1.5" style={{ borderColor: "var(--sos-border)", color: "var(--sos-text-1)" }}>
            <UserPlus className="w-4 h-4" /> Make this a client (AI)
          </button>
        )}
        <button type="button" onClick={() => { updateChat(active.id, { hidden: !active.hidden }); if (!active.hidden) setActiveId(null); }} className="w-full h-9 rounded-full text-[12.5px] font-medium inline-flex items-center justify-center gap-1.5" style={{ color: "var(--sos-text-3)" }}>
          <EyeOff className="w-4 h-4" /> {active.hidden ? "Show this chat again" : "Hide (personal / not work)"}
        </button>
      </div>
    </aside>
  ) : null;

  return (
    <div className="space-y-4 pb-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-3">
        <Header sub={status?.account ? `+${status.account.phone} · ${counts.all} chats · ${counts.clients} linked to clients` : undefined} />
        <div className="flex items-center gap-2">
          {syncing && <span className="text-[12px] hidden md:inline" style={{ color: "var(--sos-text-3)" }}>{syncing}</span>}
          <button type="button" onClick={() => sync(false)} disabled={Boolean(syncing) || !connected} className="sos-pill-btn h-11 px-4 inline-flex items-center gap-2 border text-[13.5px] font-medium disabled:opacity-60" style={{ borderColor: "var(--sos-border)", color: "var(--sos-text-1)", background: "var(--sos-surface)" }}>
            <RefreshCw className={`w-4 h-4 ${syncing ? "animate-spin" : ""}`} /> Sync
          </button>
          <div className="relative">
            <button type="button" onClick={() => setScanOpen((v) => !v)} disabled={Boolean(scanning)} className="sos-pill-btn h-11 px-4 text-[13.5px] font-semibold text-white inline-flex items-center gap-2 disabled:opacity-70" style={{ background: "var(--sos-primary-fill)" }}>
              {scanning ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />} {scanning ? "Reading chats…" : "AI from chats"} <ChevronDown className="w-4 h-4 opacity-80" />
            </button>
            <AnimatePresence>
              {scanOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setScanOpen(false)} />
                  <motion.div initial={{ opacity: 0, y: -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.98 }} transition={{ duration: 0.16 }}
                    className="absolute right-0 top-[calc(100%+8px)] z-50 w-[300px] rounded-2xl p-1.5 shadow-xl border" style={{ background: "var(--sos-surface)", borderColor: "var(--sos-border)" }}>
                    {SCANS.map((s) => (
                      <button key={s.id} type="button" onClick={() => scan(s.id)} className="w-full text-left flex gap-3 px-3 py-2.5 rounded-xl hover:bg-[var(--sos-surface-2)]">
                        <span className="mt-0.5" style={{ color: "var(--sos-primary)" }}>{s.icon}</span>
                        <span><span className="block text-[13.5px] font-semibold" style={{ color: "var(--sos-text-1)" }}>{s.label}</span><span className="block text-[11.5px]" style={{ color: "var(--sos-text-3)" }}>{s.hint}</span></span>
                      </button>
                    ))}
                  </motion.div>
                </>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>

      {status && !connected && (
        <div className="sos-card p-3 flex items-center gap-3 text-[13px]" style={{ color: "var(--sos-text-2)" }}>
          <span className="flex-1">WhatsApp is disconnected — showing what was synced before.</span>
          <button type="button" onClick={() => setRoute("settings")} className="font-semibold" style={{ color: "var(--sos-primary)" }}>Reconnect</button>
        </div>
      )}

      <div className="sos-card !p-0 overflow-hidden flex" style={{ height: "calc(100dvh - 190px)", minHeight: 480 }}>
        {listPane}
        {threadPane}
        {detailPane}
      </div>

      <AnimatePresence>
        {result && (
          <motion.div className="fixed inset-0 z-[80] grid place-items-center p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <div className="absolute inset-0 bg-black/40" onClick={() => setResult(null)} />
            <motion.div initial={{ y: 16, scale: 0.98 }} animate={{ y: 0, scale: 1 }} exit={{ y: 16, scale: 0.98 }} className="relative w-full max-w-lg rounded-3xl p-5 shadow-2xl max-h-[80vh] overflow-y-auto" style={{ background: "var(--sos-surface)" }}>
              <div className="flex items-start gap-3">
                <span className="w-10 h-10 rounded-2xl grid place-items-center" style={{ background: "var(--sos-violet-soft)", color: "var(--sos-primary)" }}>{SCANS.find((s) => s.id === result.target)?.icon}</span>
                <div className="flex-1">
                  <p className="text-[16px] font-semibold" style={{ color: "var(--sos-text-1)" }}>{SCANS.find((s) => s.id === result.target)?.label}</p>
                  <p className="text-[12.5px]" style={{ color: "var(--sos-text-3)" }}>Read {result.scanned} chats from the last {result.days} days</p>
                </div>
                <button type="button" onClick={() => setResult(null)} className="p-1" aria-label="Close" style={{ color: "var(--sos-text-3)" }}><X className="w-5 h-5" /></button>
              </div>
              {result.message && <p className="mt-4 text-[13px]" style={{ color: "var(--sos-text-2)" }}>{result.message}</p>}
              {result.created.length > 0 && (
                <ul className="mt-4 space-y-1.5">
                  {result.created.map((c, i) => (
                    <li key={i} className="flex gap-2 text-[13px] rounded-xl px-3 py-2" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }}>
                      <Check className="w-4 h-4 shrink-0 mt-0.5" style={{ color: WA_DARK }} />
                      <span className="flex-1">{c.label}</span>
                      {c.kind === "project" && <button type="button" onClick={() => { setResult(null); openProject(c.id); }} className="text-[12px] font-semibold" style={{ color: "var(--sos-primary)" }}>Open</button>}
                      {(c.kind === "link" || c.kind === "update") && <button type="button" onClick={() => { setResult(null); setActiveId(c.id); }} className="text-[12px] font-semibold" style={{ color: "var(--sos-primary)" }}>Chat</button>}
                    </li>
                  ))}
                </ul>
              )}
              {!result.created.length && !result.message && <p className="mt-4 text-[13px]" style={{ color: "var(--sos-text-2)" }}>Nothing new found.</p>}
              {result.skipped.length > 0 && (
                <details className="mt-3">
                  <summary className="text-[12px] cursor-pointer" style={{ color: "var(--sos-text-3)" }}>Skipped {result.skipped.length}</summary>
                  <ul className="mt-1.5 space-y-0.5">{result.skipped.map((s, i) => <li key={i} className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>{s}</li>)}</ul>
                </details>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

const Header: React.FC<{ sub?: string }> = ({ sub }) => (
  <div>
    <h1 className="sos-display text-[32px] md:text-[36px] font-semibold tracking-[-0.02em] inline-flex items-center gap-3" style={{ color: "var(--sos-text-1)" }}>
      WhatsApp <span className="w-2.5 h-2.5 rounded-full" style={{ background: WA_GREEN }} />
    </h1>
    <p className="text-[14px]" style={{ color: "var(--sos-text-2)" }}>{sub || "Client chats, linked to your clients and projects. Read-only — nothing is sent from here."}</p>
  </div>
);

const LinkSelect: React.FC<{ label: string; value: string; options: Array<{ id: string; label: string }>; onChange: (v: string) => void }> = ({ label, value, options, onChange }) => (
  <label className="flex items-center gap-2 rounded-xl px-3 h-10" style={{ background: "var(--sos-surface-2)" }}>
    <span className="text-[11.5px] font-semibold w-14 shrink-0" style={{ color: "var(--sos-text-3)" }}>{label}</span>
    <select value={value} onChange={(e) => onChange(e.target.value)} className="flex-1 min-w-0 bg-transparent text-[13px] outline-none truncate" style={{ color: "var(--sos-text-1)" }}>
      <option value="">— None —</option>
      {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
    </select>
  </label>
);

export default WhatsAppScreen;

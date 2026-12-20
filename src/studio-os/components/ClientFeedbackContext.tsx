import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useAuthUid } from "../prompts/workspaceRestore";
import { readDisplayCache, writeDisplayCache } from "./scopedDisplayCache";
import { useStudioOS } from "../StudioOSContext";
import { useClientPulse, CLIENT_FOCUS_KEY } from "./ClientPulse";
import { fetchClientFeedback, setClientFeedbackRead, setClientFeedbackStatus, setClientFeedbackStatuses, type ClientFeedbackItem, type ClientFeedbackStatus } from "../lib/clientFeedback";

type ProjectCounts = Record<string, { total: number; tabs: Record<string, number> }>;
type Page = Awaited<ReturnType<typeof fetchClientFeedback>>;
type Cursor = Page["nextCursor"];
interface Value {
  entries: ClientFeedbackItem[];
  loading: boolean;
  loadingOlder: boolean;
  hasOlder: boolean;
  error: string | null;
  unreadCount: number;
  unreadByProject: ProjectCounts;
  refresh: () => Promise<void>;
  loadOlder: () => Promise<void>;
  open: (item: ClientFeedbackItem) => void;
  read: (item: ClientFeedbackItem, read: boolean) => Promise<void>;
  status: (item: ClientFeedbackItem, status: ClientFeedbackStatus) => Promise<void>;
  bulkStatus: (items: ClientFeedbackItem[], status: ClientFeedbackStatus) => Promise<void>;
}
const noop = async () => {};
const State = createContext<Value>({entries:[],loading:false,loadingOlder:false,hasOlder:false,error:null,unreadCount:0,unreadByProject:{},refresh:noop,loadOlder:noop,open:()=>{},read:noop,status:noop,bulkStatus:noop});
export const useClientFeedback = (): Value => useContext(State);

export const CLIENT_FEEDBACK_MESSAGE_KEY = "sos_client_feedback_message";
export function ClientFeedbackProvider({children}: {children: React.ReactNode}) {
  const { isOwner, supabaseSyncStatus, route, openProject, setRoute, projects, clients, pushToast } = useStudioOS();
  const { updates } = useClientPulse();
  const uid = useAuthUid();
  const cached = useMemo(() => readDisplayCache<{ count: number; byProject: ProjectCounts }>("feedback-counts", uid, 10 * 60_000), [uid]);
  const [entries, setEntries] = useState<ClientFeedbackItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState<string|null>(null);
  const [cursor, setCursor] = useState<Cursor>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [unreadByProject, setUnreadByProject] = useState<ProjectCounts>({});
  const [metricsUid, setMetricsUid] = useState<string | null>(null);
  const busy = useRef(false);
  const olderBusy = useRef(false);
  const loadedOnce = useRef(false);
  const deepLoaded = useRef(false);
  const topId = useRef<string | undefined>(undefined);
  const request = useRef(0);
  const live = isOwner && Boolean(uid) && supabaseSyncStatus === "synced";
  const applyMetrics = useCallback((page: Page) => {
    setUnreadCount(page.unreadCount);
    setUnreadByProject(page.unreadByProject || {});
    setMetricsUid(uid);
    if (uid) writeDisplayCache("feedback-counts", uid, { count: page.unreadCount, byProject: page.unreadByProject || {} });
  }, [uid]);
  const refresh = useCallback(async () => {
    if (!live || busy.current) return;
    busy.current = true;
    const turn = ++request.current;
    if (!loadedOnce.current) setLoading(true);
    try {
      const page = await fetchClientFeedback({limit:80});
      if (turn !== request.current) return;
      loadedOnce.current = true;
      // Large incoming batches can shift the first page beyond our cursor. Reset
      // rather than leaving a gap between the new first page and old pages.
      const shift = topId.current && !page.items.some(x => x.id === topId.current);
      if (shift) deepLoaded.current = false;
      topId.current = page.items[0]?.id;
      setEntries(previous => {
        const newIds = new Set(page.items.map(x => x.id));
        const edge = page.items.at(-1);
        const old = !shift && edge && page.nextCursor ? previous.filter(x => !newIds.has(x.id) && (x.createdAt < edge.createdAt || (x.createdAt === edge.createdAt && x.id < edge.id))) : [];
        return [...page.items, ...old];
      });
      if (!deepLoaded.current) setCursor(page.nextCursor);
      applyMetrics(page);
      setError(null);
    } catch {
      if (turn === request.current) setError("Client feedback could not load. Try Refresh.");
    } finally {
      busy.current = false;
      if (turn === request.current) setLoading(false);
    }
  }, [live, applyMetrics]);
  const loadOlder = useCallback(async () => {
    if (!live || !cursor || olderBusy.current) return;
    olderBusy.current = true; setLoadingOlder(true);
    try {
      const page = await fetchClientFeedback({limit:80,cursor});
      setEntries(previous => {
        const ids = new Set(previous.map(x => x.id));
        return [...previous,...page.items.filter(x => !ids.has(x.id))];
      });
      deepLoaded.current = true;
      setCursor(page.nextCursor);
      applyMetrics(page);
      setError(null);
    } catch {
      setError("Older feedback could not load. Try again.");
    } finally {
      olderBusy.current = false; setLoadingOlder(false);
    }
  }, [live, cursor, applyMetrics]);
  const newest = updates[0]?.id;
  useEffect(() => {
    if (!live) {
      request.current++;loadedOnce.current=false;deepLoaded.current=false;topId.current=undefined;
      setLoading(false);setEntries([]);setCursor(null);setUnreadCount(0);setUnreadByProject({});setError(null);
      return;
    }
    const check = () => { if (document.visibilityState === "visible") void refresh(); };
    check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") check(); }, 45000);
    return () => {
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
      clearInterval(timer);
    };
  }, [live, refresh]);
  useEffect(() => { if (live && newest) void refresh(); }, [live, newest, refresh]);
  useEffect(() => { if (live && route === "client_feedback") void refresh(); }, [live, route, refresh]);
  const read = useCallback(async (item: ClientFeedbackItem, read: boolean) => {
    if (!live || Boolean(item.readAt) === read) return;
    await setClientFeedbackRead(item.id, read);
    setEntries(previous => previous.map(x => x.id === item.id ? {...x,readAt:read ? new Date().toISOString() : null} : x));
    setUnreadCount(n => Math.max(0,n + (read ? -1 : 1)));
    if (item.projectId && item.target?.tab) {
      const pid = item.projectId, tab = item.target.tab, change = read ? -1 : 1;
      setUnreadByProject(previous => {
        const record = previous[pid] || {total:0,tabs:{}};
        return {...previous,[pid]:{total:Math.max(0,record.total+change),tabs:{...record.tabs,[tab]:Math.max(0,(record.tabs[tab] || 0)+change)}}};
      });
    }
    void refresh();
  }, [live,refresh]);
  const status = useCallback(async (item: ClientFeedbackItem, next: ClientFeedbackStatus) => {
    if (!live) return;
    await setClientFeedbackStatus(item.id,next);
    setEntries(previous => previous.map(x => x.id === item.id ? {...x,status:next} : x));
    void refresh();
  }, [live,refresh]);
  const bulkStatus = useCallback(async (items: ClientFeedbackItem[], next: ClientFeedbackStatus) => {
    if (!live) throw new Error("Studio OS is not connected.");
    const ids = new Set(items.map(item => item.id));
    if (await setClientFeedbackStatuses([...ids], next) !== ids.size) throw new Error("Could not verify the complete selection.");
    setEntries(previous => previous.map(x => ids.has(x.id) ? {...x,status:next} : x));
    void refresh();
  }, [live,refresh]);
  const open = useCallback((item: ClientFeedbackItem) => {
    if (!isOwner || !item.href) return;
    const dest = new URL(item.href, window.location.origin);
    const tab = dest.searchParams.get("tab") || undefined;
    const focus = dest.searchParams.get("focus") || undefined;
    if (item.projectId && projects.some(p => p.id === item.projectId) && dest.pathname === "/studio-os") {
      openProject(item.projectId,{tab,focus});
    } else if (item.clientId && dest.pathname === "/studio-os/clients") {
      try {
        const target = clients.find(c => c.id === item.clientId && !c.directory_archived_at) ||
          clients.find(c => !c.directory_archived_at && c.contacts.some(contact => contact.is_portal_user && contact.client_id === item.clientId));
        sessionStorage.setItem(CLIENT_FOCUS_KEY,target?.id || item.clientId);
        sessionStorage.setItem(CLIENT_FEEDBACK_MESSAGE_KEY,`message:${item.sourceId}`);
      } catch { /* navigation still works without storage */ }
      setRoute("clients");
      window.dispatchEvent(new Event("sos:client-feedback-route"));
    } else {
      pushToast("The original project or conversation is no longer available.", "warn");
      return;
    }
    if (!item.readAt) void read(item,true).catch(() => pushToast("Feedback opened, but the read status could not be saved.", "warn"));
  }, [clients,isOwner,openProject,projects,pushToast,read,setRoute]);
  const value = useMemo(() => ({entries,loading,loadingOlder,hasOlder:Boolean(cursor),error,unreadCount: isOwner ? metricsUid === uid && uid ? unreadCount : cached?.count ?? 0 : 0, unreadByProject: isOwner ? metricsUid === uid && uid ? unreadByProject : cached?.byProject ?? {} : {},refresh,loadOlder,open,read,status,bulkStatus}),
    [isOwner, metricsUid, uid, cached, entries,loading,loadingOlder,cursor,error,unreadCount,unreadByProject,refresh,loadOlder,open,read,status,bulkStatus]);
  return <State.Provider value={value}>{children}</State.Provider>;
}

export function FeedbackBadge({ count, compact = false, label = "new client updates" }: {count?:number;compact?:boolean;label?:string}) {
  if (!count) return null;
  return <span className="shrink-0 inline-flex items-center justify-center min-w-[18px] h-[18px] px-1.5 rounded-full text-[10px] font-bold tabular-nums"
    style={{background:"#B42318",color:"#fff"}} title={`${count} ${label}`} aria-label={`${count} ${label}`}>{count > 99 ? "99+" : count}{!compact && " new"}</span>;
}

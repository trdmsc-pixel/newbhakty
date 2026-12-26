import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useAuthUid } from "../prompts/workspaceRestore";
import { readDisplayCache, writeDisplayCache } from "./scopedDisplayCache";
import { useStudioOS } from "../StudioOSContext";
import { useClientPulse, CLIENT_FOCUS_KEY } from "./ClientPulse";
import { fetchClientFeedback, setClientFeedbackRead, setClientFeedbackStatus, setClientFeedbackStatuses, type ClientFeedbackItem, type ClientFeedbackStatus } from "../lib/clientFeedback";
import { placeFeedback, type FeedbackCatalog, type FeedbackPlace } from "../lib/feedbackPlacement";
import { supabase } from "../../lib/supabase";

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
  /** Opens the exact video, image or stage; with source, the place it was written (chat, stage). */
  open: (item: ClientFeedbackItem, how?: { source?: boolean }) => Promise<void>;
  /** What an item is about: the file or image, and its section. */
  placeOf: (item: ClientFeedbackItem) => FeedbackPlace;
  catalog: FeedbackCatalog;
  /** Signed in as the owner and connected. */
  live: boolean;
  /** The feedback written at this exact moment (a bell update carries the same time). */
  findAt: (createdAt: string, kinds: readonly string[]) => Promise<ClientFeedbackItem | null>;
  read: (item: ClientFeedbackItem, read: boolean) => Promise<void>;
  status: (item: ClientFeedbackItem, status: ClientFeedbackStatus) => Promise<void>;
  bulkStatus: (items: ClientFeedbackItem[], status: ClientFeedbackStatus) => Promise<void>;
}
const noop = async () => {};
const NO_CATALOG: FeedbackCatalog = { files: [], assets: [], stages: [], projects: [] };
const State = createContext<Value>({entries:[],loading:false,loadingOlder:false,hasOlder:false,error:null,unreadCount:0,unreadByProject:{},refresh:noop,loadOlder:noop,open:noop,placeOf:(item)=>placeFeedback(item,NO_CATALOG),catalog:NO_CATALOG,live:false,findAt:async()=>null,read:noop,status:noop,bulkStatus:noop});
export const useClientFeedback = (): Value => useContext(State);

export const CLIENT_FEEDBACK_MESSAGE_KEY = "sos_client_feedback_message";
export function ClientFeedbackProvider({children}: {children: React.ReactNode}) {
  const { isOwner, supabaseSyncStatus, route, openProject, setRoute, projects, clients, gates, pushToast } = useStudioOS();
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
  const [shared, setShared] = useState<Pick<FeedbackCatalog, "files" | "assets"> | null>(null);
  const sharedNow = useRef(shared); sharedNow.current = shared;
  const loadShared = useCallback(async () => {
    if (!live || !supabase) return sharedNow.current;
    const [f, a] = await Promise.all([
      supabase.from("studio_deliverables").select("id, project_id, gate_id, title, url, version, is_final, category, created_at").is("archived_at", null).order("created_at", { ascending: false }).limit(1000),
      supabase.from("studio_assets").select("id, project_id, name, kind, status, current_version_id").eq("portal_visible", true).is("archived_at", null).order("sort").limit(1000),
    ]);
    if (f.error || a.error) return sharedNow.current;
    const ids = (a.data || []).map((x: any) => x.current_version_id).filter(Boolean);
    const urls = new Map<string, string>();
    for (let i = 0; i < ids.length; i += 100) {
      const { data } = await supabase.from("studio_asset_versions").select("id, url").in("id", ids.slice(i, i + 100));
      for (const v of data || []) urls.set((v as any).id, (v as any).url);
    }
    const next = { files: (f.data || []) as FeedbackCatalog["files"], assets: (a.data || []).map((x: any) => ({ id: x.id, project_id: x.project_id, name: x.name, kind: x.kind, status: x.status, url: urls.get(x.current_version_id) || null })) };
    sharedNow.current = next; setShared(next);
    return next;
  }, [live]);
  useEffect(() => { if (!live) { sharedNow.current = null; setShared(null); } else if (route === "client_feedback" || route === "project_detail" || newest) void loadShared().catch(() => null); }, [live, route, newest, loadShared]);
  const catalog = useMemo<FeedbackCatalog>(() => ({ files: shared?.files || [], assets: shared?.assets || [], stages: gates, projects }), [shared, gates, projects]);
  const placeOf = useCallback((item: ClientFeedbackItem) => placeFeedback(item, catalog), [catalog]);
  const findAt = useCallback(async (createdAt: string, kinds: readonly string[]) => {
    const at = Date.parse(createdAt);
    if (!live || !Number.isFinite(at)) return null;
    const pick = (list: readonly ClientFeedbackItem[]) => list.filter(x => kinds.includes(x.kind) && Math.abs(Date.parse(x.createdAt) - at) < 1500)
      .sort((x, y) => Math.abs(Date.parse(x.createdAt) - at) - Math.abs(Date.parse(y.createdAt) - at))[0] || null;
    const loaded = pick(entries);
    if (loaded) return loaded;
    try { return pick((await fetchClientFeedback({ limit: 10, cursor: { createdAt: new Date(at + 1500).toISOString(), id: "upload:ffffffff-ffff-ffff-ffff-ffffffffffff" } })).items); }
    catch { return null; }
  }, [live, entries]);
  const open = useCallback(async (item: ClientFeedbackItem, how: { source?: boolean } = {}) => {
    if (!isOwner) return;
    const seen = () => { if (!item.readAt && !item.id.startsWith("stage-note:")) void read(item,true).catch(() => pushToast("Feedback opened, but the read status could not be saved.", "warn")); };
    if (!how.source) {
      const got = sharedNow.current || await loadShared().catch(() => null);
      const place = placeFeedback(item, { ...catalog, files: got?.files || [], assets: got?.assets || [] });
      if (place.kind === "file" && place.id && place.projectId && projects.some(p => p.id === place.projectId)) {
        const note = item.kind === "review_comment" && item.target?.commentId ? `comment:${item.target.commentId}` : `note:${item.id}`;
        openProject(place.projectId, { tab: "deliverables", focus: `deliverable:${place.id}|${note}` });
        return seen();
      }
    }
    if (!item.href) return;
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
    seen();
  }, [catalog,clients,isOwner,loadShared,openProject,projects,pushToast,read,setRoute]);
  const value = useMemo(() => ({entries,loading,loadingOlder,hasOlder:Boolean(cursor),error,unreadCount: isOwner ? metricsUid === uid && uid ? unreadCount : cached?.count ?? 0 : 0, unreadByProject: isOwner ? metricsUid === uid && uid ? unreadByProject : cached?.byProject ?? {} : {},refresh,loadOlder,open,placeOf,catalog,live,findAt,read,status,bulkStatus}),
    [isOwner, metricsUid, uid, cached, entries,loading,loadingOlder,cursor,error,unreadCount,unreadByProject,refresh,loadOlder,open,placeOf,catalog,live,findAt,read,status,bulkStatus]);
  return <State.Provider value={value}>{children}</State.Provider>;
}

/** Everything clients said about one project: its own records, chat messages about its videos, and older stage notes. */
export function useProjectFeedback(project: { id: string; client_id?: string } | undefined, on: boolean) {
  const { gates, supabaseSyncStatus, isOwner } = useStudioOS();
  const { placeOf, catalog, entries, status, read } = useClientFeedback();
  const [rows, setRows] = useState<ClientFeedbackItem[] | null>(null);
  const [error, setError] = useState(false);
  const pid = project?.id, cid = project?.client_id, stamp = entries[0]?.id;
  const active = on && isOwner && Boolean(pid) && supabaseSyncStatus === "synced";
  const load = useCallback(async () => {
    if (!active) return;
    const all = async (q: Parameters<typeof fetchClientFeedback>[0]) => {
      const out: ClientFeedbackItem[] = [];
      let cursor: Cursor = null;
      for (let i = 0; i < 6; i++) { const page = await fetchClientFeedback({ ...q, limit: 150, cursor }); out.push(...page.items); cursor = page.nextCursor; if (!cursor) break; }
      return out;
    };
    const [own, chat] = await Promise.all([all({ projectId: pid }), cid ? all({ noProject: true, clientId: cid }) : []]);
    return [...own, ...chat];
  }, [active, pid, cid]);
  useEffect(() => {
    let here = true;
    if (!active) { setRows(null); return; }
    load().then((r) => { if (here && r) { setRows(r); setError(false); } }, () => { if (here) setError(true); });
    return () => { here = false; };
  }, [active, load, stamp]);
  useEffect(() => setRows(null), [pid]);
  const items = useMemo(() => {
    if (!rows || !pid) return [];
    const mine = rows.filter((r) => placeOf(r).projectId === pid);
    // Before decisions had their own log, a stage only kept the client's last words.
    const logged = new Set(rows.filter((r) => r.target?.kind === "gate").map((r) => r.target!.id));
    const older = gates.filter((g) => g.project_id === pid && g.client_comment?.trim() && !logged.has(g.id)).map((g): ClientFeedbackItem => ({
      id: `stage-note:${g.id}`, sourceId: g.id, kind: "approval", projectId: pid, projectTitle: null, projectCode: null, clientId: cid || null, clientName: null, authorName: null,
      title: g.name, body: g.client_comment!, createdAt: "", readAt: "seen", status: g.status === "approved" || g.status === "skipped" ? "resolved" : "new", decision: null,
      target: { kind: "gate", id: g.id, versionId: null, commentId: null, timecode: null, episode: g.episode ?? null, assetKind: null, tab: "approvals" },
      href: `/studio-os?project=${pid}&tab=milestones&focus=gate:${g.id}`,
    }));
    return [...mine, ...older].sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
  }, [rows, pid, cid, gates, placeOf]);
  const patch = (ids: ReadonlySet<string>, p: Partial<ClientFeedbackItem>) => setRows((r) => r && r.map((x) => (ids.has(x.id) ? { ...x, ...p } : x)));
  return {
    items, catalog, error, loading: active && !rows && !error,
    setStatus: async (item: ClientFeedbackItem, next: ClientFeedbackStatus) => { await status(item, next); patch(new Set([item.id]), { status: next }); },
    setRead: async (item: ClientFeedbackItem, seen: boolean) => { await read(item, seen); patch(new Set([item.id]), { readAt: seen ? new Date().toISOString() : null }); },
    patch,
  };
}

export function FeedbackBadge({ count, compact = false, label = "new client updates" }: {count?:number;compact?:boolean;label?:string}) {
  if (!count) return null;
  return <span className="shrink-0 inline-flex items-center justify-center min-w-[18px] h-[18px] px-1.5 rounded-full text-[10px] font-bold tabular-nums"
    style={{background:"#B42318",color:"#fff"}} title={`${count} ${label}`} aria-label={`${count} ${label}`}>{count > 99 ? "99+" : count}{!compact && " new"}</span>;
}

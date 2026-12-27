import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight, Bell, Check, ChevronDown, ChevronLeft, ChevronRight, CircleCheck, Clock3, FileVideo, GitPullRequest,
  Image, Inbox, Loader2, MessageSquareText, RefreshCw, Search, Upload, X,
} from "lucide-react";
import { fetchClientFeedback, type ClientFeedbackCursor, type ClientFeedbackItem, type ClientFeedbackProject, type ClientFeedbackStatus } from "../lib/clientFeedback";
import {
  feedbackCounts, feedbackNoProject, feedbackProjectKey, feedbackProjectLabel, feedbackSections, feedbackStatusLabel,
  feedbackServerQuery, feedbackStatuses, feedbackTimecode, filterFeedback, type FeedbackView,
  collectFeedbackMatches, feedbackPage, FEEDBACK_SELECTION_LIMIT, mergeFeedbackSelection,
} from "./clientFeedbackPresentation";
import { FeedbackBoard } from "../components/FeedbackBoard";
import { FeedbackProjects, type FeedbackProjectCard } from "../components/FeedbackProjects";
import type { FeedbackPlace } from "../lib/feedbackPlacement";
import { ThemedSelect } from "../../components/ThemedSelect";
import "./client-feedback.css";

export interface ClientFeedbackScreenProps {
  entries: readonly ClientFeedbackItem[];
  loading?: boolean;
  serverQueryEnabled?: boolean;
  feedRevision?: string;
  projectOptions?: readonly { id: string; title: string; code?: string | null; clientId?: string | null }[];
  clientOptions?: readonly { id: string; name: string }[];
  unreadCount?: number;
  error?: string | null;
  onRefresh?: () => void | Promise<void>;
  hasOlder?: boolean;
  loadingOlder?: boolean;
  onLoadOlder?: () => void | Promise<void>;
  onOpen: (entry: ClientFeedbackItem, how?: { source?: boolean }) => void | Promise<void>;
  /** What each item is about; the panel groups by it. */
  placeOf: (entry: ClientFeedbackItem) => FeedbackPlace;
  onProject?: (id: string) => void;
  onStatusChange: (entry: ClientFeedbackItem, status: ClientFeedbackStatus) => void | Promise<void>;
  onBulkStatusChange?: (items: ClientFeedbackItem[], status: ClientFeedbackStatus) => Promise<void>;
  onReadChange?: (entry: ClientFeedbackItem, read: boolean) => void | Promise<void>;
}

const views: { id: FeedbackView; label: string; icon: typeof Inbox }[] = [
  { id: "all", label: "All feedback", icon: Inbox },
  { id: "action", label: "Needs action", icon: Clock3 },
  { id: "unread", label: "Unread", icon: Bell },
  { id: "resolved", label: "Resolved", icon: CircleCheck },
];
const projectFilterKey = "sos_feedback_project_filter";
function getInitialProjectFilter(): string {
  try { return globalThis.sessionStorage?.getItem(projectFilterKey) ?? ""; }
  catch { return ""; }
}

const PAGE = 40;
const serverPageSize = PAGE * 2;
const noOptions = [];

export function ClientFeedbackScreen({
  entries, loading, serverQueryEnabled = true, feedRevision, projectOptions = noOptions, clientOptions = noOptions,
  unreadCount, error, onRefresh, hasOlder, loadingOlder, onLoadOlder, onOpen, placeOf, onProject, onStatusChange, onReadChange, onBulkStatusChange,
}: ClientFeedbackScreenProps) {
  const [view, setView] = useState<FeedbackView>("all");
  const [query, setQuery] = useState("");
  const [project, setProject] = useState(getInitialProjectFilter);
  useEffect(() => {
    try { globalThis.sessionStorage?.removeItem(projectFilterKey); } catch {}
  }, []);
  const [client, setClient] = useState("");
  const [layout, setLayout] = useState<"projects" | "list">("projects");
  const [summary, setSummary] = useState<ClientFeedbackProject[] | null>(null);
  const [section, setSection] = useState("");
  const [status, setStatus] = useState("");
  const [pageNumber, setPageNumber] = useState(1);
  const resultsAnchor = useRef<HTMLDivElement>(null);
  const [pageDirection, setPageDirection] = useState<"forward"|"back">("forward");
  const [selectionMode, setSelectionMode] = useState(false);
  const [selection, setSelection] = useState<ReadonlyMap<string, ClientFeedbackItem>>(() => new Map());
  const [bulkStatus, setBulkStatus] = useState<ClientFeedbackStatus | "">("");
  const selectionScope = useRef({});
  const pageCheckbox = useRef<HTMLInputElement>(null);
  useEffect(() => () => { selectionScope.current = {}; }, []);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const busyIds = useRef(new Set<string>());
  const [actionError, setActionError] = useState("");
  const [actionNotice, setActionNotice] = useState("");

  const filtersActive = Boolean(query.trim() || project || client || section || status);
  const remote = serverQueryEnabled;
  const term = query.trim();
  const remoteQuery = useMemo(
    () => feedbackServerQuery({ project, client, section, status, view, query: term }, serverPageSize),
    [project, client, section, status, view, term],
  );
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [topFeedRevision, setTopFeedRevision] = useState(feedRevision);
  useEffect(() => {
    if (pageNumber === 1) setTopFeedRevision(feedRevision);
  }, [feedRevision, pageNumber]);
  const remoteKey = useMemo(
    () => remote ? { remoteQuery, feedRevision: topFeedRevision, refreshVersion } : null,
    [remote, remoteQuery, topFeedRevision, refreshVersion],
  );
  const activeRemoteKey = useRef(remoteKey);
  activeRemoteKey.current = remoteKey;
  type RemoteKey = NonNullable<typeof remoteKey>;
  type RemotePage = { key: RemoteKey; items: ClientFeedbackItem[]; cursor: ClientFeedbackCursor | null; error?: string };
  const [remotePage, setRemotePage] = useState<RemotePage | null>(null);
  const [remoteRequestKey, setRemoteRequestKey] = useState<RemoteKey | null>(null);
  const remoteRequest = useRef<RemoteKey | null>(null);

  useEffect(() => {
    if (!remoteKey) { setRemotePage(null); return; }
    let active = true;
    const timer = setTimeout(() => {
      void fetchClientFeedback(remoteQuery).then((page) => {
        if (page.projects?.length) setSummary(page.projects);
        if (active && activeRemoteKey.current === remoteKey) setRemotePage({ key: remoteKey, items: page.items, cursor: page.nextCursor });
      }).catch(() => {
        if (active && activeRemoteKey.current === remoteKey) {
          setRemotePage({ key: remoteKey, items: [], cursor: null, error: "Could not search client feedback. Try Refresh." });
        }
      });
    }, remoteQuery.search ? 280 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [remoteKey, remoteQuery]);

  const currentPage = remoteKey && remotePage?.key === remoteKey ? remotePage : null;
  const displayedLoading = remote ? !currentPage : loading;
  const displayedHasOlder = remote ? Boolean(currentPage?.cursor) : hasOlder;
  const displayedLoadingOlder = remote ? Boolean(remoteRequestKey && remoteRequestKey === remoteKey) : loadingOlder;
  const displayedError = remote ? currentPage?.error : error;
  function refreshAll() {
    if (remote) { setPageNumber(1); setRefreshVersion((v) => v + 1); }
    return onRefresh?.();
  }
  async function loadOlder() {
    if (!remote) return onLoadOlder?.();
    if (!remoteKey || !currentPage?.cursor || remoteRequest.current === remoteKey) return;
    const key = remoteKey;
    remoteRequest.current = key;
    setRemoteRequestKey(key);
    try {
      const page = await fetchClientFeedback({ ...remoteQuery, cursor: currentPage.cursor });
      if (key !== activeRemoteKey.current) return;
      setRemotePage((previous) => {
        if (previous?.key !== key) return previous;
        const seen = new Set(previous.items.map((item) => item.id));
        return { ...previous, items: [...previous.items, ...page.items.filter((item) => !seen.has(item.id))], cursor: page.nextCursor };
      });
    } catch {
      if (key === activeRemoteKey.current) throw new Error("Could not load older feedback.");
    } finally {
      if (remoteRequest.current === key) { remoteRequest.current = null; setRemoteRequestKey(null); }
    }
  }
  function updateRemoteEntries(entryIds: ReadonlySet<string>, patch: Partial<ClientFeedbackItem>) {
    setRemotePage((previous) => !previous || previous.key !== activeRemoteKey.current ? previous : {
      ...previous, items: previous.items.map((item) => entryIds.has(item.id) ? { ...item, ...patch } : item),
    });
  }

  const projects = useMemo(() => {
    const names = new Map(projectOptions.map(({ id, title, code }) => [id, title || code || "Untitled project"]));
    if (serverQueryEnabled) names.set(feedbackNoProject, "No project");
    for (const entry of entries) {
      const id = feedbackProjectKey(entry);
      const label = feedbackProjectLabel(entry);
      const previous = names.get(id);
      if (!previous || entry.projectTitle) names.set(id, label);
    }
    return [...names].sort((a, b) => a[1].localeCompare(b[1]));
  }, [entries, projectOptions, serverQueryEnabled]);
  const clients = useMemo(() => {
    const names = new Map(clientOptions.map(({ id, name }) => [id, name]));
    for (const entry of entries) if (entry.clientId && entry.clientName && !names.has(entry.clientId)) names.set(entry.clientId, entry.clientName);
    return [...names].sort((a, b) => a[1].localeCompare(b[1]));
  }, [entries, clientOptions]);
  const counts = useMemo(() => feedbackCounts(entries), [entries]);
  const named = useMemo(() => {
    const byId = new Map(projectOptions.map((p) => [p.id, p])), names = new Map(clientOptions.map((c) => [c.id, c.name]));
    return (id: string) => { const p = byId.get(id); return p && { title: p.title, code: p.code, client: p.clientId ? names.get(p.clientId) : undefined }; };
  }, [projectOptions, clientOptions]);
  const base = useMemo(
    () => filterFeedback(remote ? currentPage?.items || [] : entries, { view, query: remote ? "" : query, project, client, section, status }),
    [entries, remote, currentPage, view, query, project, client, section, status],
  );
  // A chat message about this project's video carries no project of its own; it still belongs here.
  const filtered = useMemo(() => {
    if (!remote || !project || project === feedbackNoProject || !currentPage) return base;
    const ids = new Set(base.map((x) => x.id));
    const chat = filterFeedback(entries.filter((x) => !x.projectId && !ids.has(x.id) && placeOf(x).projectId === project), { view, query, project: "", client, section, status });
    return chat.length ? filterFeedback([...base, ...chat], { view: "all", query: "", project: "", section: "", status: "" }) : base;
  }, [base, remote, project, currentPage, entries, placeOf, view, query, client, section, status]);
  // The first screen: one card per project. Opening a card, searching or filtering by type shows the feedback itself.
  const cards = useMemo<FeedbackProjectCard[]>(() => {
    const list = summary ?? [...entries.reduce((m, e) => {
      const key = e.projectId || `client:${e.clientId}`, p = m.get(key) || { projectId: e.projectId, clientId: e.clientId, clientName: e.clientName, total: 0, open: 0, unread: 0, lastAt: e.createdAt };
      p.total++; if (e.status !== "resolved") p.open++; if (!e.readAt) p.unread++;
      return m.set(key, p);
    }, new Map<string, ClientFeedbackProject>()).values()];
    return list
      .filter((p) => (!client || p.clientId === client) && (view === "action" ? p.open > 0 : view === "unread" ? p.unread > 0 : view === "resolved" ? p.total > p.open : true))
      .map((p) => {
        const n = p.projectId ? named(p.projectId) : undefined, latest = entries.find((e) => (p.projectId ? e.projectId === p.projectId : !e.projectId && e.clientId === p.clientId) && e.body?.trim());
        return { ...p, key: p.projectId || `client:${p.clientId}`, title: n?.title || latest?.projectTitle || (p.projectId ? "Project" : "General messages"), clientName: n?.client || p.clientName, latest };
      })
      .sort((a, b) => Number(b.unread > 0) - Number(a.unread > 0) || Number(b.open > 0) - Number(a.open > 0) || Date.parse(b.lastAt || "") - Date.parse(a.lastAt || ""));
  }, [summary, entries, client, view, named]);
  const showCards = layout === "projects" && !project && !term && !section && !status && !selectionMode;
  function openCard(p: FeedbackProjectCard) {
    if (!p.projectId) setClient(p.clientId || "");
    setProject(p.projectId || feedbackNoProject); resetFilterContext();
    requestAnimationFrame(() => resultsAnchor.current?.scrollIntoView({ block: "nearest" }));
  }
  const pagination = feedbackPage<ClientFeedbackItem>(filtered, pageNumber, Boolean(displayedHasOlder && (remote || onLoadOlder)), PAGE);
  const selectedOnPage = pagination.items.filter((item) => selection.has(item.id)).length;
  const entirePageSelected = pagination.items.length > 0 && selectedOnPage === pagination.items.length;
  const selectionWorking = busy.has("bulk") || busy.has("select-all");
  useEffect(() => {
    if (pageCheckbox.current) pageCheckbox.current.indeterminate = selectedOnPage > 0 && !entirePageSelected;
  }, [selectedOnPage, entirePageSelected, selectionMode]);
  useEffect(() => {
    if (!displayedLoading && !displayedLoadingOlder && pageNumber > pagination.current) setPageNumber(pagination.current);
  }, [pageNumber, pagination.current, displayedLoading, displayedLoadingOlder]);

  function resetFilterContext() {
    selectionScope.current = {};
    setPageNumber(1); setSelection(new Map()); setBulkStatus("");
    setActionError(""); setActionNotice("");
  }
  function clearFilters() {
    setQuery(""); setProject(""); setClient(""); setSection(""); setStatus(""); resetFilterContext();
  }
  function toggleSelectionMode() {
    if (selectionMode) { selectionScope.current = {}; setSelection(new Map()); setBulkStatus(""); }
    setSelectionMode(!selectionMode);
  }
  function selectItems(items: readonly ClientFeedbackItem[], select: boolean) {
    const updated = mergeFeedbackSelection(selection, items, select);
    if (!updated) { setActionError(`Select up to ${FEEDBACK_SELECTION_LIMIT} items per batch.`); return; }
    setActionError(""); setSelection(updated);
  }
  function navigatePage(page: number) {
    setPageDirection(page < pagination.current ? "back" : "forward");
    setPageNumber(page);
    requestAnimationFrame(() => {
      const el = resultsAnchor.current;
      if (!el) return;
      el.focus({ preventScroll:true });
      el.scrollIntoView({ block:"start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
    });
  }
  function nextPage() {
    if (!pagination.canNext || displayedLoading || displayedLoadingOlder) return;
    const next = pagination.current + 1;
    if (next <= pagination.lastLoaded) { navigatePage(next); return; }
    const scope = selectionScope.current;
    void run("load-more", async () => {
      await loadOlder();
      if (scope === selectionScope.current) navigatePage(next);
    }, "Could not load the next page. Try again.");
  }
  function selectAllMatching() {
    const scope = selectionScope.current;
    void run("select-all", async () => {
      const result = remote
        ? await collectFeedbackMatches<ClientFeedbackItem, ClientFeedbackCursor>(
            async (cursor) => {
              try { return await fetchClientFeedback({ ...remoteQuery, limit: 50, cursor }); }
              catch (error) {
                if (scope !== selectionScope.current) return { items: [], nextCursor: null };
                throw error;
              }
            },
            () => scope === selectionScope.current,
          )
        : filtered.length <= FEEDBACK_SELECTION_LIMIT
          ? { outcome: "complete" as const, items: [...filtered] }
          : { outcome: "limit" as const };
      if (scope !== selectionScope.current || result.outcome === "cancelled") return;
      if (result.outcome === "limit") {
        setActionError(`More than ${FEEDBACK_SELECTION_LIMIT} items match. Narrow your filters or select items by page; your selection is unchanged.`);
        return;
      }
      setSelection(new Map(result.items.map((item) => [item.id, item])));
      setActionNotice(`${result.items.length} matching ${result.items.length === 1 ? "item" : "items"} selected.`);
    }, "Could not select matching feedback. Your previous selection is unchanged.");
  }
  function applyBulkStatus() {
    if (!onBulkStatusChange || !bulkStatus || !selection.size || selectionWorking) return;
    const picked = [...selection.values()];
    const statusToApply = bulkStatus;
    const scope = selectionScope.current;
    void run("bulk", async () => {
      await onBulkStatusChange(picked, statusToApply);
      updateRemoteEntries(new Set(picked.map((item) => item.id)), { status: statusToApply });
      if (scope === selectionScope.current) { setSelection(new Map()); setBulkStatus(""); }
      setActionNotice(`Set ${picked.length} ${picked.length === 1 ? "item" : "items"} to ${feedbackStatusLabel[statusToApply]}.`);
    }, "Bulk status update failed. Your selection is unchanged. Refresh if needed, then try again.");
  }

  async function run(id: string, action: () => void | Promise<void>, fallback: string, done?: string) {
    if (busyIds.current.has(id)) return;
    busyIds.current.add(id); setBusy(new Set(busyIds.current));
    setActionError(""); setActionNotice("");
    try {
      await action();
      if (done) setActionNotice(done);
    } catch {
      setActionError(fallback);
    } finally {
      busyIds.current.delete(id); setBusy(new Set(busyIds.current));
    }
  }

  return (
    <section className="sos-client-feedback" aria-labelledby="sos-client-feedback-title">
      <header className="scf-heading">
        <div>
          <p className="scf-eyebrow"><MessageSquareText size={14} aria-hidden="true" /> Client portal</p>
          <h1 id="sos-client-feedback-title" className="sos-display">Client feedback</h1>
          <p>What clients said, project by project, next to the video or image it is about.</p>
        </div>
        {(onRefresh || remote) && (
          <button type="button" className="scf-button" disabled={displayedLoading || busy.has("refresh")} onClick={() => void run("refresh", refreshAll, "Could not refresh feedback. Try again.")}>
            {(displayedLoading || busy.has("refresh")) ? <Loader2 size={16} className="scf-spin" aria-hidden="true" /> : <RefreshCw size={16} aria-hidden="true" />}
            Refresh
          </button>
        )}
      </header>

      <div className="scf-views" role="group" aria-label="Feedback view">
        {views.map(({ id, label, icon: Icon }) => (
          <button key={id} type="button" className="scf-view" aria-pressed={view === id} onClick={() => { setView(id); setStatus(""); resetFilterContext(); }}>
            <Icon size={16} aria-hidden="true" />
            <span>{label}</span>
            <span className="scf-count">{id === "unread" && unreadCount != null ? unreadCount : counts[id]}{id !== "unread" && hasOlder ? "+" : ""}</span>
          </button>
        ))}
      </div>

      <div className="scf-filters" role="search" aria-label="Search and filter feedback">
        <label className="scf-search">
          <span>Search</span>
          <span className="scf-search-field">
            <Search size={16} aria-hidden="true" />
            <input aria-label="Search feedback" type="text" maxLength={120} value={query} placeholder="Feedback, project, client…" onChange={(event) => { setQuery(event.target.value); resetFilterContext(); }} />
            {query && <button type="button" aria-label="Clear search" onClick={() => { setQuery(""); resetFilterContext(); }}><X size={16} aria-hidden="true" /></button>}
          </span>
        </label>
        <label className="scf-filter-field">
          <span>Project</span>
          <ThemedSelect aria-label="Filter by project" className="scf-select-trigger" value={project} onChange={(e) => { setProject(e.target.value); resetFilterContext(); }}>
            <option value="">All projects</option>
            {project && !projects.some(([id]) => id === project) && <option value={project}>Selected project</option>}
            {projects.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </ThemedSelect>
        </label>
        <label className="scf-filter-field">
          <span>Client</span>
          <ThemedSelect aria-label="Filter by client" className="scf-select-trigger" value={client} onChange={(e) => { setClient(e.target.value); resetFilterContext(); }}>
            <option value="">All clients</option>
            {clients.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </ThemedSelect>
        </label>
        <label className="scf-filter-field">
          <span>Type</span>
          <ThemedSelect aria-label="Filter by type" className="scf-select-trigger" value={section} onChange={(e) => { setSection(e.target.value); resetFilterContext(); }}>
            <option value="">All types</option>
            {Object.entries(feedbackSections).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </ThemedSelect>
        </label>
        <label className="scf-filter-field">
          <span>Status</span>
          <ThemedSelect aria-label="Filter by status" className="scf-select-trigger" value={status} onChange={(e) => { setStatus(e.target.value); resetFilterContext(); }}>
            <option value="">Any status</option>
            {feedbackStatuses.filter((id) => view === "action" ? id !== "resolved" : view === "resolved" ? id === "resolved" : true).map((id) => (
              <option key={id} value={id}>{feedbackStatusLabel[id]}</option>
            ))}
          </ThemedSelect>
        </label>
      </div>

      {(displayedError || actionError) && <p className="scf-error" role="alert">{displayedError || actionError}</p>}
      {actionNotice && <p className="scf-notice" role="status">{actionNotice}</p>}
      {showCards ? (<>
        <div className="scf-results"><span role="status">{cards.length ? `${cards.length} ${cards.length === 1 ? "project" : "projects"} with feedback` : displayedLoading ? "Loading feedback…" : ""}</span><button type="button" className="scf-link" onClick={() => setLayout("list")}>Show as one list</button></div>
        {cards.length > 0 ? <FeedbackProjects cards={cards} onOpen={openCard} />
          : !displayedLoading && !displayedError && <div className="scf-empty"><Inbox size={30} aria-hidden="true" /><h2>{view === "action" ? "Nothing needs attention" : view === "unread" ? "You’re all caught up" : view === "resolved" ? "No resolved feedback yet" : "No client feedback yet"}</h2><p>Projects appear here as soon as a client writes.</p></div>}
      </>) : <>
      {(project || layout === "list") && <button type="button" className="scf-back" onClick={() => { setLayout("projects"); clearFilters(); }}><ChevronLeft size={16} aria-hidden="true" /> All projects</button>}
      <div className="scf-results" ref={resultsAnchor} tabIndex={-1}>
        <span role="status">{displayedLoading && !filtered.length ? (filtersActive ? "Searching all feedback…" : "Loading feedback…") : `${pagination.first ? `${pagination.first}–${pagination.last}` : "0"} of ${filtered.length}${displayedHasOlder ? "+" : ""}`}</span>
        {filtersActive && <button type="button" className="scf-link" onClick={clearFilters}>Clear filters</button>}
        {onBulkStatusChange && !selectionMode && pagination.items.length > 0 && <button type="button" className="scf-button" onClick={toggleSelectionMode}>Select feedback</button>}
      </div>

      {onBulkStatusChange && selectionMode && (
        <div className="scf-selection-bar" aria-label="Bulk feedback status">
          <div className="scf-selection-options">
            <label className="scf-select-check"><input type="checkbox" ref={pageCheckbox} checked={entirePageSelected} disabled={!pagination.items.length || selectionWorking} onChange={(event) => selectItems(pagination.items, event.target.checked)} /> Select this page</label>
            <button type="button" className="scf-link" disabled={!pagination.items.length || selectionWorking || (!remote && Boolean(displayedHasOlder))} onClick={selectAllMatching}>{busy.has("select-all") ? "Finding matching items…" : "Select all matching"}</button>
            <span role="status">{selection.size} selected</span>
            {selection.size > 0 && <button type="button" className="scf-link" disabled={selectionWorking} onClick={() => { setSelection(new Map()); setBulkStatus(""); }}>Clear selection</button>}
          </div>
          <div className="scf-selection-actions">
            <label className="scf-status">
              <span className="scf-sr-only">New status for selected feedback</span>
              <ThemedSelect className="scf-select-trigger" aria-label="New status for selected feedback" value={bulkStatus} disabled={selectionWorking} onChange={(event) => setBulkStatus(event.target.value as ClientFeedbackStatus | "")}>
                <option value="">Choose status</option>
                {feedbackStatuses.map((key) => <option key={key} value={key}>{feedbackStatusLabel[key]}</option>)}
              </ThemedSelect>
            </label>
            <button type="button" className="scf-button" disabled={!bulkStatus || !selection.size || selectionWorking || busy.size > 0} onClick={applyBulkStatus}>{busy.has("bulk") ? "Updating…" : `Apply to ${selection.size}`}</button>
            <button type="button" className="scf-link" disabled={selectionWorking} onClick={toggleSelectionMode}>Done</button>
          </div>
        </div>
      )}
      <div aria-busy={Boolean(displayedLoading)}>
        {filtered.length === 0 && !displayedLoading && !displayedError && (
          <div className="scf-empty">
            <Inbox size={30} aria-hidden="true" />
            <h2>{filtersActive ? "No matching feedback" : displayedHasOlder ? "No matching feedback loaded" : view === "action" ? "Nothing needs attention" : view === "unread" ? "You’re all caught up" : view === "resolved" ? "No resolved feedback yet" : "No client feedback yet"}</h2>
            <p>{filtersActive ? "Try a different search, clear the filters, or load older feedback if available." : displayedHasOlder ? "Load older feedback to check for more." : view === "action" ? "New and unresolved client feedback will appear here." : view === "unread" ? "New unread client feedback will appear here." : view === "resolved" ? "Feedback you mark resolved stays available here." : "Comments, change requests and approvals from the client portal will appear here."}</p>
            {filtersActive ? <button type="button" className="scf-button" onClick={clearFilters}>Clear filters</button> : view !== "all" && counts.all > 0 ? <button type="button" className="scf-button" onClick={() => { setView("all"); resetFilterContext(); }}>View all feedback</button> : null}
          </div>
        )}
        <div className={`scf-page-motion scf-page-motion--${pageDirection}`} key={JSON.stringify([pagination.current,view,project,client,section,status,query])}>
          <FeedbackBoard entries={pagination.items} placeOf={placeOf} project={named} onProject={onProject}
            onOpen={onOpen}
            onStatus={async (entry, next) => { await onStatusChange(entry, next); updateRemoteEntries(new Set([entry.id]), { status: next }); }}
            onRead={onReadChange && (async (entry, read) => { await onReadChange(entry, read); updateRemoteEntries(new Set([entry.id]), { readAt: read ? new Date().toISOString() : null }); })}
            onAllDone={onBulkStatusChange && (async (all) => { await onBulkStatusChange(all, "resolved"); updateRemoteEntries(new Set(all.map((x) => x.id)), { status: "resolved" }); })}
            select={{ on: selectionMode, has: (id) => selection.has(id), toggle: (entry, on) => selectItems([entry], on), disabled: selectionWorking }} />
        </div>
      </div>
      {(pagination.canNext || pagination.current > 1) && (
        <nav className="scf-pagination" aria-label="Feedback pages">
          <button className="scf-button" type="button" disabled={pagination.current <= 1 || displayedLoadingOlder || busy.has("load-more")} onClick={() => navigatePage(pagination.current - 1)}><ChevronLeft size={16} aria-hidden="true" /> Previous</button>
          <span aria-live="polite">Page {pagination.current}{!displayedHasOlder ? ` of ${pagination.lastLoaded}` : ""}</span>
          <button className="scf-button" type="button" disabled={!pagination.canNext || displayedLoading || displayedLoadingOlder || busy.has("load-more")} onClick={nextPage}>{displayedLoadingOlder || busy.has("load-more") ? "Loading…" : "Next"} <ChevronRight size={16} aria-hidden="true" /></button>
        </nav>
      )}
      </>}
    </section>
  );
}

export default ClientFeedbackScreen;

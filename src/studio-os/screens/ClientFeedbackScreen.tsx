import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight, Bell, Check, ChevronDown, CircleCheck, Clock3, FileVideo, GitPullRequest,
  Image, Inbox, Loader2, MessageSquareText, RefreshCw, Search, Upload, X,
} from "lucide-react";
import { fetchClientFeedback, type ClientFeedbackCursor, type ClientFeedbackItem, type ClientFeedbackStatus } from "../lib/clientFeedback";
import {
  feedbackCounts, feedbackNoProject, feedbackProjectKey, feedbackProjectLabel, feedbackSections, feedbackStatusLabel,
  feedbackServerQuery, feedbackStatuses, feedbackTimecode, filterFeedback, type FeedbackView,
} from "./clientFeedbackPresentation";
import "./client-feedback.css";

export interface ClientFeedbackScreenProps {
  entries: readonly ClientFeedbackItem[];
  loading?: boolean;
  serverQueryEnabled?: boolean;
  feedRevision?: string;
  projectOptions?: readonly { id: string; title: string; code?: string | null }[];
  clientOptions?: readonly { id: string; name: string }[];
  unreadCount?: number;
  error?: string | null;
  onRefresh?: () => void | Promise<void>;
  hasOlder?: boolean;
  loadingOlder?: boolean;
  onLoadOlder?: () => void | Promise<void>;
  onOpen: (entry: ClientFeedbackItem) => void | Promise<void>;
  onStatusChange: (entry: ClientFeedbackItem, status: ClientFeedbackStatus) => void | Promise<void>;
  onReadChange?: (entry: ClientFeedbackItem, read: boolean) => void | Promise<void>;
}

const views: { id: FeedbackView; label: string; icon: typeof Inbox }[] = [
  { id: "action", label: "Needs action", icon: Clock3 },
  { id: "unread", label: "Unread", icon: Bell },
  { id: "resolved", label: "Resolved", icon: CircleCheck },
  { id: "all", label: "All feedback", icon: Inbox },
];
const sourceIcons: Record<ClientFeedbackItem["kind"], typeof Inbox> = {
  change_request: GitPullRequest, asset_comment: Image, review_comment: FileVideo,
  approval: CircleCheck, message: MessageSquareText, upload: Upload,
};
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
function FeedbackDate({ value }: { value: string }) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? <time dateTime={value}>{dateFormat.format(date)}</time> : null;
}
const pageSize = 30;
const projectFilterKey = "sos_feedback_project_filter";
function getInitialProjectFilter(): string {
  try { return globalThis.sessionStorage?.getItem(projectFilterKey) ?? ""; }
  catch { return ""; }
}

const serverPageSize = 50;
const noOptions = [];

export function ClientFeedbackScreen({
  entries, loading, serverQueryEnabled = true, feedRevision, projectOptions = noOptions, clientOptions = noOptions,
  unreadCount, error, onRefresh, hasOlder, loadingOlder, onLoadOlder, onOpen, onStatusChange, onReadChange,
}: ClientFeedbackScreenProps) {
  const [view, setView] = useState<FeedbackView>("action");
  const [query, setQuery] = useState("");
  const [project, setProject] = useState(getInitialProjectFilter);
  useEffect(() => {
    try { globalThis.sessionStorage?.removeItem(projectFilterKey); } catch {}
  }, []);
  const [client, setClient] = useState("");
  const [section, setSection] = useState("");
  const [status, setStatus] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const busyIds = useRef(new Set<string>());
  const [actionError, setActionError] = useState("");
  const [actionNotice, setActionNotice] = useState("");

  const filtersActive = Boolean(query.trim() || project || client || section || status);
  const remote = serverQueryEnabled && (filtersActive || view === "unread" || view === "resolved");
  const term = query.trim();
  const remoteQuery = useMemo(
    () => feedbackServerQuery({ project, client, section, status, view, query: term }, serverPageSize),
    [project, client, section, status, view, term],
  );
  const [refreshVersion, setRefreshVersion] = useState(0);
  const remoteKey = useMemo(
    () => remote ? { remoteQuery, feedRevision, refreshVersion } : null,
    [remote, remoteQuery, feedRevision, refreshVersion],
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
    if (remote) setRefreshVersion((v) => v + 1);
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
  function updateRemoteEntry(entryId: string, patch: Partial<ClientFeedbackItem>) {
    setRemotePage((previous) => !previous || previous.key !== activeRemoteKey.current ? previous : {
      ...previous, items: previous.items.map((item) => item.id === entryId ? { ...item, ...patch } : item),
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
  const filtered = useMemo(
    () => filterFeedback(remote ? currentPage?.items || [] : entries, { view, query: remote ? "" : query, project, client, section, status }),
    [entries, remote, currentPage, view, query, project, client, section, status],
  );
  function clearFilters() {
    setQuery(""); setProject(""); setClient(""); setSection(""); setStatus(""); setLimit(pageSize);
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
          <h1 id="sos-client-feedback-title" className="sos-display">Client Feedback</h1>
          <p>Review client comments, changes and approvals across projects. Track what needs attention without changing the original feedback.</p>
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
          <button key={id} type="button" className="scf-view" aria-pressed={view === id} onClick={() => { setView(id); setStatus(""); setLimit(pageSize); }}>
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
            <input aria-label="Search feedback" type="text" maxLength={120} value={query} placeholder="Feedback, project, client…" onChange={(event) => { setQuery(event.target.value); setLimit(pageSize); }} />
            {query && <button type="button" aria-label="Clear search" onClick={() => { setQuery(""); setLimit(pageSize); }}><X size={16} aria-hidden="true" /></button>}
          </span>
        </label>
        <label>
          <span>Project</span>
          <select value={project} onChange={(event) => { setProject(event.target.value); setLimit(pageSize); }}>
            <option value="">All projects</option>
            {project && !projects.some(([id]) => id === project) && <option value={project}>Selected project</option>}
            {projects.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <label>
          <span>Client</span>
          <select value={client} onChange={(event) => { setClient(event.target.value); setLimit(pageSize); }}>
            <option value="">All clients</option>
            {clients.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <label>
          <span>Section</span>
          <select value={section} onChange={(event) => { setSection(event.target.value); setLimit(pageSize); }}>
            <option value="">All sections</option>
            {Object.entries(feedbackSections).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <label>
          <span>Status</span>
          <select value={status} onChange={(event) => { setStatus(event.target.value); setLimit(pageSize); }}>
            <option value="">Any status</option>
            {feedbackStatuses.filter((key) => view === "action" ? key !== "resolved" : view === "resolved" ? key === "resolved" : true).map((key) =>
              <option key={key} value={key}>{feedbackStatusLabel[key]}</option>)}
          </select>
        </label>
      </div>

      {(displayedError || actionError) && <p className="scf-error" role="alert">{displayedError || actionError}</p>}
      <span className="scf-sr-only" role="status">{actionNotice}</span>
      <div className="scf-results">
        <span role="status">{displayedLoading && filtered.length === 0 ? (remote ? "Searching all feedback…" : "Loading feedback…") : `${filtered.length} ${filtered.length === 1 ? "item" : "items"}${displayedHasOlder ? " loaded" : ""} · Newest first`}</span>
        {filtersActive && <button type="button" className="scf-link" onClick={clearFilters}>Clear filters</button>}
      </div>

      <div aria-busy={Boolean(displayedLoading)}>
        {filtered.length === 0 && !displayedLoading && !displayedError && (
          <div className="scf-empty">
            <Inbox size={30} aria-hidden="true" />
            <h2>{filtersActive ? "No matching feedback" : displayedHasOlder ? "No matching feedback loaded" : view === "action" ? "Nothing needs attention" : view === "unread" ? "You’re all caught up" : view === "resolved" ? "No resolved feedback yet" : "No client feedback yet"}</h2>
            <p>{filtersActive ? "Try a different search, clear the filters, or load older feedback if available." : displayedHasOlder ? "Load older feedback to check for more." : view === "action" ? "New and unresolved client feedback will appear here." : view === "unread" ? "New unread client feedback will appear here." : view === "resolved" ? "Feedback you mark resolved stays available here." : "Comments, change requests and approvals from the client portal will appear here."}</p>
            {filtersActive ? <button type="button" className="scf-button" onClick={clearFilters}>Clear filters</button> : view !== "all" && counts.all > 0 ? <button type="button" className="scf-button" onClick={() => { setView("all"); setLimit(pageSize); }}>View all feedback</button> : null}
          </div>
        )}
        <ul className="scf-list">
          {filtered.slice(0, limit).map((entry) => {
            const Icon = sourceIcons[entry.kind];
            const unread = !entry.readAt;
            const saving = busy.has(entry.id);
            const timecode = feedbackTimecode(entry.target?.timecode);
            const source = feedbackSections[entry.kind];
            const openText = entry.target
              ? entry.target.kind === "thread" ? "Open thread" : (entry.target.kind === "asset" || entry.target.kind === "bible") ? "Open asset" : entry.target.kind === "deliverable" ? "Open review" : entry.target.kind === "upload" ? "Open upload" : "Open source"
              : entry.projectId ? "Open project" : null;
            return (
              <li key={entry.id} className="scf-item" data-unread={unread} data-status={entry.status}>
                <span className="scf-source-icon" title={source}><Icon size={18} aria-hidden="true" /></span>
                <div className="scf-content">
                  <div className="scf-meta">
                    <span className="scf-project">{feedbackProjectLabel(entry)}</span>
                    <span>{source}</span>
                    {entry.target?.episode != null && <span>Episode {entry.target.episode}</span>}
                    {timecode && <span className="scf-timecode"><Clock3 size={12} aria-hidden="true" /> {timecode}</span>}
                    {entry.decision === "changes_requested" && <span className="scf-decision">Changes requested</span>}
                    {unread && <span className="scf-unread"><span aria-hidden="true" /> Unread</span>}
                  </div>
                  <h2>{entry.title}</h2>
                  <div className="scf-byline">
                    {entry.authorName && <span>{entry.authorName}</span>}
                    {entry.clientName && entry.clientName !== entry.authorName && <span>{entry.clientName}</span>}
                    <FeedbackDate value={entry.createdAt} />
                  </div>
                  {entry.body && (
                    entry.body.length > 360 || (entry.body.match(/\n/g)?.length ?? 0) > 3 ? (
                      <details className="scf-details">
                        <summary><span className="scf-details-preview">{entry.body}</span><span className="scf-details-toggle"><ChevronDown size={14} aria-hidden="true" /> <span className="scf-show">Full feedback</span><span className="scf-hide">Hide feedback</span></span></summary>
                        <p className="scf-body">{entry.body}</p>
                      </details>
                    ) : <p className="scf-body">{entry.body}</p>
                  )}
                </div>
                <div className="scf-actions">
                  <label className="scf-status" data-status={entry.status}>
                    <span className="scf-sr-only">Status for {entry.title}</span>
                    <select value={entry.status} disabled={saving} onChange={(event) => {
                      const next = event.target.value as ClientFeedbackStatus;
                      if (!feedbackStatuses.includes(next) || entry.status === next) return;
                      void run(entry.id, async () => { await onStatusChange(entry, next); updateRemoteEntry(entry.id, { status: next }); }, "Could not update status. Try again.", `Feedback marked ${feedbackStatusLabel[next].toLocaleLowerCase()}.`);
                    }}>
                      {feedbackStatuses.map((key) => <option key={key} value={key}>{feedbackStatusLabel[key]}</option>)}
                    </select>
                  </label>
                  {openText && entry.href && <button type="button" className="scf-button scf-open" disabled={saving} onClick={() => void run(entry.id, () => onOpen(entry), "Could not open the source. Try again.")}>{openText} <ArrowUpRight size={15} aria-hidden="true" /></button>}
                  {onReadChange && <button type="button" className="scf-link scf-read" disabled={saving} onClick={() => void run(entry.id, async () => { await onReadChange(entry, unread); updateRemoteEntry(entry.id, { readAt: unread ? new Date().toISOString() : null }); }, "Could not update read state. Try again.", unread ? "Feedback marked read." : "Feedback marked unread.")}>{unread ? <Check size={14} aria-hidden="true" /> : <Bell size={14} aria-hidden="true" />}{unread ? "Mark read" : "Mark unread"}</button>}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
      {filtered.length <= limit && displayedHasOlder && (remote || onLoadOlder) && <button className="scf-button scf-more" type="button" disabled={displayedLoading || displayedLoadingOlder || busy.has("load-more")} onClick={() => void run("load-more", loadOlder, "Could not load older feedback. Try again.")}>{(displayedLoadingOlder || busy.has("load-more")) ? "Loading older feedback…" : "Load older feedback"}</button>}
      {filtered.length > limit && <button className="scf-button scf-more" type="button" onClick={() => setLimit((previous) => previous + pageSize)}>Show more ({filtered.length - limit} remaining)</button>}
    </section>
  );
}

export default ClientFeedbackScreen;

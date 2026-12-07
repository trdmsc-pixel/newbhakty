import type { ClientFeedbackItem, ClientFeedbackQuery, ClientFeedbackStatus } from "../lib/clientFeedback";

export const feedbackStatuses: readonly ClientFeedbackStatus[] = ["new", "reviewing", "in_progress", "resolved"];
export const feedbackStatusLabel: Record<ClientFeedbackStatus, string> = {
  new: "New", reviewing: "Reviewing", in_progress: "In progress", resolved: "Resolved",
};
export const feedbackSections: Record<ClientFeedbackItem["kind"], string> = {
  change_request: "Change requests",
  asset_comment: "Asset comments",
  review_comment: "Review comments",
  approval: "Approvals",
  message: "Messages",
  upload: "Uploads",
};
export type FeedbackView = "all" | "action" | "unread" | "resolved";
export type FeedbackFilter = {
  view: FeedbackView;
  query: string;
  project: string;
  client?: string;
  section: string;
  status: string;
};


export const feedbackNoProject = "unassigned";

export function feedbackServerQuery(filter: FeedbackFilter, limit: number): ClientFeedbackQuery {
  return {
    projectId: filter.project && filter.project !== feedbackNoProject ? filter.project : null,
    noProject: filter.project === feedbackNoProject,
    clientId: filter.client || null,
    kind: Object.prototype.hasOwnProperty.call(feedbackSections, filter.section) ? filter.section as ClientFeedbackItem["kind"] : null,
    status: feedbackStatuses.includes(filter.status as ClientFeedbackStatus)
      ? filter.status as ClientFeedbackStatus
      : filter.view === "resolved" ? "resolved" : null,
    unreadOnly: filter.view === "unread",
    excludeResolved: filter.view === "action",
    search: filter.query.trim().slice(0, 120) || null,
    limit,
  };
}

export const feedbackProjectKey = (entry: ClientFeedbackItem) => entry.projectId || feedbackNoProject;
export const feedbackProjectLabel = (entry: ClientFeedbackItem) => entry.projectTitle || entry.projectCode || (entry.projectId ? "Untitled project" : "No project");

export function feedbackCounts(entries: readonly ClientFeedbackItem[]): Record<FeedbackView, number> {
  return entries.reduce((counts, entry) => {
    counts.all += 1;
    counts[entry.status === "resolved" ? "resolved" : "action"] += 1;
    if (!entry.readAt) counts.unread += 1;
    return counts;
  }, { all: 0, action: 0, unread: 0, resolved: 0 });
}

export function filterFeedback(entries: readonly ClientFeedbackItem[], filter: FeedbackFilter): ClientFeedbackItem[] {
  const words = filter.query.trim().toLocaleLowerCase().split(/\s+/u).filter(Boolean);
  return entries
    .filter((entry) => {
      if (filter.view === "action" && entry.status === "resolved") return false;
      if (filter.view === "resolved" && entry.status !== "resolved") return false;
      if (filter.view === "unread" && entry.readAt) return false;
      if (filter.client && entry.clientId !== filter.client) return false;
      if (filter.project && feedbackProjectKey(entry) !== filter.project) return false;
      if (filter.section && entry.kind !== filter.section) return false;
      if (filter.status && entry.status !== filter.status) return false;
      if (!words.length) return true;
      const searchable = [
        entry.title, entry.body, entry.projectTitle, entry.projectCode, entry.clientName, entry.authorName,
        feedbackSections[entry.kind], feedbackStatusLabel[entry.status],
        entry.target?.episode != null ? `episode ${entry.target.episode}` : null,
      ].filter((part): part is string => typeof part === "string").join(" ").toLocaleLowerCase();
      return words.every((word) => searchable.includes(word));
    })
    .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0) || a.id.localeCompare(b.id));
}

export function feedbackTimecode(seconds: number | null | undefined): string | null {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return null;
  const integral = Math.floor(seconds);
  const hrs = Math.floor(integral / 3600);
  const mins = Math.floor((integral % 3600) / 60);
  const secs = String(integral % 60).padStart(2, "0");
  return hrs ? `${hrs}:${String(mins).padStart(2, "0")}:${secs}` : `${mins}:${secs}`;
}

export const FEEDBACK_PAGE_SIZE = 7;
export const FEEDBACK_SELECTION_LIMIT = 250;

export function feedbackPage<T>(items: readonly T[], page: number, hasMore: boolean) {
  const lastLoaded = Math.max(1, Math.ceil(items.length / FEEDBACK_PAGE_SIZE));
  const current = Math.min(Math.max(1, Math.trunc(page) || 1), lastLoaded);
  const start = (current - 1) * FEEDBACK_PAGE_SIZE;
  return {
    items: items.slice(start, start + FEEDBACK_PAGE_SIZE),
    current,
    first: items.length ? start + 1 : 0,
    last: Math.min(start + FEEDBACK_PAGE_SIZE, items.length),
    canNext: current < lastLoaded || hasMore,
    lastLoaded,
  };
}

export function mergeFeedbackSelection<T extends { id: string }>(previous: ReadonlyMap<string, T>, items: readonly T[], select: boolean, limit = FEEDBACK_SELECTION_LIMIT): Map<string, T> | null {
  const updated = new Map(previous);
  for (const item of items) {
    if (select) updated.set(item.id, item);
    else updated.delete(item.id);
  }
  return updated.size <= limit ? updated : null;
}

export async function collectFeedbackMatches<T extends { id:string }, C>(
  fetchPage: (cursor: C | null) => Promise<{items: readonly T[]; nextCursor: C | null}>,
  stillCurrent: () => boolean,
  limit = FEEDBACK_SELECTION_LIMIT,
): Promise<{ outcome: "complete"; items: T[] } | { outcome: "limit" } | { outcome: "cancelled" }> {
  const items = new Map<string, T>();
  let cursor: C | null = null;
  for (let page = 0; page <= limit; page++) {
    if (!stillCurrent()) return { outcome: "cancelled" };
    const result = await fetchPage(cursor);
    if (!stillCurrent()) return { outcome: "cancelled" };
    for (const item of result.items) {
      items.set(item.id, item);
      if (items.size > limit) return { outcome: "limit" };
    }
    cursor = result.nextCursor;
    if (!cursor) return { outcome: "complete", items: [...items.values()] };
  }
  throw new Error("Feedback pagination did not complete.");
}

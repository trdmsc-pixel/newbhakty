export const CLIENT_FEEDBACK_STATUSES = ['new', 'reviewing', 'in_progress', 'resolved'] as const;
export type ClientFeedbackStatus = typeof CLIENT_FEEDBACK_STATUSES[number];
export const CLIENT_FEEDBACK_KINDS = ['change_request', 'asset_comment', 'review_comment', 'approval', 'message', 'upload'] as const;
export type ClientFeedbackKind = typeof CLIENT_FEEDBACK_KINDS[number];
export type ClientFeedbackDecision = 'approved' | 'changes_requested' | 'accepted' | 'rejected';
export type ClientFeedbackTab = 'assets' | 'deliverables' | 'approvals' | 'changes' | 'emails' | 'overview' | 'production';
export interface ClientFeedbackTarget {
  kind: 'asset' | 'deliverable' | 'gate' | 'thread' | 'change_request' | 'bible' | 'upload' | 'shot';
  id: string;
  versionId: string | null;
  commentId: string | null;
  timecode: number | null;
  episode: number | null;
  assetKind: string | null;
  tab: ClientFeedbackTab | null;
}
export interface ClientFeedbackItem {
  id: string;
  sourceId: string;
  kind: ClientFeedbackKind;
  projectId: string | null;
  projectTitle: string | null;
  projectCode: string | null;
  clientId: string | null;
  clientName: string | null;
  authorName: string | null;
  title: string;
  body: string | null;
  createdAt: string;
  readAt: string | null;
  status: ClientFeedbackStatus;
  decision: ClientFeedbackDecision | null;
  target: ClientFeedbackTarget | null;
  href: string | null;
}
export interface ClientFeedbackCursor { createdAt: string; id: string }
/** One project (or one client's messages outside any project) and how much feedback it holds. */
export interface ClientFeedbackProject { projectId: string | null; clientId: string | null; clientName: string | null; total: number; open: number; unread: number; lastAt: string | null }
export interface ClientFeedbackPage {
  /** Every project with feedback; only on a first page. */
  projects: ClientFeedbackProject[];
  items: ClientFeedbackItem[];
  unreadCount: number;
  unreadByProject: Record<string, { total: number; tabs: Record<string, number> }>;
  nextCursor: ClientFeedbackCursor | null;
}
export interface ClientFeedbackQuery {
  /** Zero returns global badges only. Counts always include items outside the current page/filter. */
  limit?: number;
  cursor?: ClientFeedbackCursor | null;
  projectId?: string | null;
  noProject?: boolean;
  clientId?: string | null;
  kind?: ClientFeedbackKind | null;
  status?: ClientFeedbackStatus | null;
  unreadOnly?: boolean;
  excludeResolved?: boolean;
  search?: string | null;
}
const ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const STATUS: readonly string[] = CLIENT_FEEDBACK_STATUSES;
const KIND: readonly string[] = CLIENT_FEEDBACK_KINDS;
const TARGET_KINDS = ['asset', 'deliverable', 'gate', 'thread', 'change_request', 'bible', 'upload', 'shot'];
const TABS = ['assets', 'deliverables', 'approvals', 'changes', 'emails', 'overview', 'production'];
const DECISIONS = ['approved', 'changes_requested', 'accepted', 'rejected'];
const rec = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const str = (value: unknown) => typeof value === 'string' && value.length ? value : null;
const uid = (value: unknown) => typeof value === 'string' && ID.test(value) ? value : null;
const ts = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null;
const num = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null;
const validId = (value: unknown) => typeof value === 'string' && /^(approval|message|asset_comment|review_comment|change_request|upload):[a-f0-9-]{36}$/.test(value);

export function feedbackTargetHref(item: Pick<ClientFeedbackItem,'projectId'|'clientId'|'target'|'kind'|'sourceId'>): string | null {
  const t = item.target;
  if (!item.projectId) {
    if (item.kind !== 'message' || !item.clientId || !ID.test(item.clientId) || !ID.test(item.sourceId)) return null;
    return '/studio-os/clients?' + new URLSearchParams({ feedbackClient: item.clientId, feedbackMessage: item.sourceId });
  }
  if (!ID.test(item.projectId)) return null;
  const query = new URLSearchParams({ project: item.projectId });
  if (!t) {
    if (item.kind !== 'approval' || !ID.test(item.sourceId)) return null;
    query.set('tab', 'overview');
    query.set('focus', 'approval:' + item.sourceId);
  } else {
    if (!ID.test(t.id)) return null;
    const focus = t.commentId && ID.test(t.commentId)
      ? (t.kind === 'thread' ? 'message:' : t.kind === 'asset' || t.kind === 'bible' ? 'asset:' + t.id + '|comment:' : 'comment:') + t.commentId
      : ({ asset: 'asset:', bible: 'asset:', deliverable: 'deliverable:', gate: 'gate:', thread: 'message:', change_request: 'cr:', upload: 'upload:', shot: 'shot:' })[t.kind] + t.id;
    query.set('tab', t.tab === 'approvals' ? 'milestones' : t.tab || 'overview');
    query.set('focus', item.kind === 'approval' && (t.kind === 'asset' || t.kind === 'bible') ? 'asset:' + t.id + '|approval:' + item.sourceId : focus);
    if (t.commentId && t.kind === 'thread') query.set('thread', t.id);
    if (t.commentId && (t.kind === 'asset' || t.kind === 'bible' || t.kind === 'deliverable')) query.set('target', t.id);
    if (t.versionId && ID.test(t.versionId)) query.set('version', t.versionId);
    if (t.episode !== null) query.set('episode', String(t.episode));
    if (t.timecode !== null) query.set('time', String(t.timecode));
  }
  return '/studio-os?' + query;
}

export function normalizeClientFeedback(value: unknown): ClientFeedbackItem | null {
  const r = rec(value);
  const sourceId = uid(r.source_id);
  const createdAt = ts(r.created_at);
  const kind = str(r.kind);
  if (!sourceId || !createdAt || !kind || !KIND.includes(kind) || r.feedback_id !== kind + ':' + sourceId) return null;
  const targetId = uid(r.target_id);
  const targetKind = str(r.target_kind);
  const time = num(r.timecode);
  const episode = num(r.episode);
  const target: ClientFeedbackTarget | null = targetId && targetKind && TARGET_KINDS.includes(targetKind)
    ? { kind: targetKind as ClientFeedbackTarget['kind'], id: targetId, versionId: uid(r.version_id), commentId: uid(r.comment_id),
        timecode: time !== null && time >= 0 ? time : null, episode: episode !== null && Number.isInteger(episode) && episode > 0 && episode < 501 ? episode : null,
        assetKind: str(r.asset_kind), tab: TABS.includes(String(r.tab)) ? r.tab as ClientFeedbackTab : null }
    : null;
  const item: ClientFeedbackItem = {
    id: r.feedback_id, sourceId, kind: kind as ClientFeedbackKind, projectId: uid(r.project_id), projectTitle: str(r.project_title), projectCode: str(r.project_code),
    clientId: uid(r.client_id), clientName: str(r.client_name), authorName: str(r.author_name), title: str(r.title) || 'Client feedback',
    body: str(r.body), createdAt, readAt: ts(r.read_at), status: STATUS.includes(String(r.state)) ? r.state as ClientFeedbackStatus : 'new',
    decision: DECISIONS.includes(String(r.decision)) ? r.decision as ClientFeedbackDecision : null,
    target, href: null,
  };
  item.href = feedbackTargetHref(item);
  return item;
}

const count = (value: unknown) => { const n = num(value); return n !== null && Number.isSafeInteger(n) && n > 0 ? n : 0; };
export function normalizeClientFeedbackPage(value: unknown): ClientFeedbackPage {
  const r = rec(value);
  const cursor = rec(r.nextCursor);
  const createdAt = ts(cursor.createdAt);
  const id = validId(cursor.id) ? cursor.id as string : null;
  const unreadByProject: ClientFeedbackPage['unreadByProject'] = {};
  for (const [projectId, raw] of Object.entries(rec(r.unreadByProject))) {
    if (!ID.test(projectId)) continue;
    const row = rec(raw);
    const tabs: Record<string, number> = {};
    for (const [tab, n] of Object.entries(rec(row.tabs))) if (TABS.includes(tab)) tabs[tab] = count(n);
    unreadByProject[projectId] = { total: count(row.total), tabs };
  }
  const projects = !Array.isArray(r.projects) ? [] : r.projects.map((raw) => { const p = rec(raw); return { projectId: uid(p.project_id), clientId: uid(p.client_id), clientName: str(p.client_name), total: count(p.total), open: count(p.open), unread: count(p.unread), lastAt: ts(p.last_at) }; }).filter((p) => p.total > 0);
  return {
    projects,
    items: Array.isArray(r.items) ? r.items.map(normalizeClientFeedback).filter((v): v is ClientFeedbackItem => v !== null) : [],
    unreadCount: count(r.unreadCount), unreadByProject, nextCursor: id && createdAt ? { id, createdAt } : null,
  };
}

export async function fetchClientFeedback(query: ClientFeedbackQuery = {}): Promise<ClientFeedbackPage> {
  const { supabase } = await import('../../lib/supabase');
  if (!supabase) throw new Error('Studio OS is not connected.');
  const { data, error } = await supabase.rpc('studio_feedback_feed', {
    p_limit: query.limit ?? 80, p_before_at: query.cursor?.createdAt ?? null, p_before_id: query.cursor?.id ?? null,
    p_project: query.projectId ?? null, p_kind: query.kind ?? null, p_status: query.status ?? null,
    p_unread: query.unreadOnly ?? false, p_search: query.search?.trim().slice(0, 120) || null,
    p_no_project: query.noProject ?? false, p_client: query.clientId ?? null, p_exclude_resolved: query.excludeResolved ?? false,
  });
  if (error) throw new Error(error.message);
  return normalizeClientFeedbackPage(data);
}

export async function setClientFeedbackRead(id: string, read: boolean): Promise<void> {
  const { supabase } = await import('../../lib/supabase');
  if (!supabase || !validId(id)) throw new Error('Feedback is unavailable.');
  const { error } = await supabase.rpc('studio_feedback_set_read', { p_feedback: id, p_read: read });
  if (error) throw new Error(error.message);
}

export async function setClientFeedbackStatus(id: string, status: ClientFeedbackStatus): Promise<void> {
  const { supabase } = await import('../../lib/supabase');
  if (!supabase || !validId(id) || !STATUS.includes(status)) throw new Error('Feedback is unavailable.');
  const { error } = await supabase.rpc('studio_feedback_set_status', { p_feedback: id, p_status: status });
  if (error) throw new Error(error.message);
}

/** Apply one workflow value to all selected feedback IDs, or to none. */
export async function setClientFeedbackStatuses(ids: string[], state: ClientFeedbackStatus): Promise<number> {
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 250 || !STATUS.includes(state) || ids.some((id) => !validId(id))) {
    throw new Error('Select between 1 and 250 valid feedback items.');
  }
  const { supabase } = await import('../../lib/supabase');
  if (!supabase) throw new Error('Studio OS is not connected.');
  const unique = [...new Set(ids)];
  const { data, error } = await supabase.rpc('studio_feedback_set_statuses', { p_feedback_ids: unique, p_status: state });
  if (error) throw new Error(error.message);
  if (data !== unique.length) throw new Error('The full feedback selection could not be verified.');
  return data;
}

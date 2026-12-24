/** Cache only the data belonging to the active, authenticated Studio OS account. */
const PREFIX = "sos-ws-prompt-snapshot-v2:";
const MAX_BYTES = 3_500_000;
const MAX_AGE = 24 * 60 * 60_000;
const memory = new Map<string, Snapshot<unknown>>();
type Snapshot<T> = { at: number; rows: T[] };

export function peekWorkspacePromptCache<T>(uid: string | null, now = Date.now()): T[] | null {
  const value = uid ? memory.get(uid) : undefined;
  return value && now >= value.at && now - value.at < MAX_AGE ? value.rows as T[] : null;
}

export function readWorkspacePromptCache<T>(uid: string | null, now = Date.now()): T[] | null {
  if (!uid) return null;
  try {
    const raw = memory.get(uid) || JSON.parse(localStorage.getItem(PREFIX + uid) || "null");
    if (!raw || !Array.isArray(raw.rows) || !Number.isFinite(raw.at) || now < raw.at || now - raw.at >= MAX_AGE) return null;
    memory.set(uid, raw);
    return raw.rows;
  } catch { return null; }
}

/** `saved` is what goes to disk: rows as the server has them, without edits still being saved. */
export function writeWorkspacePromptCache<T>(uid: string, rows: T[], now = Date.now(), saved: T[] = rows) {
  const value = { at: now, rows };
  memory.set(uid, value);
  try {
    const serialized = JSON.stringify({ at: now, rows: saved });
    if (serialized.length <= MAX_BYTES) localStorage.setItem(PREFIX + uid, serialized);
    else localStorage.removeItem(PREFIX + uid);
  } catch { /* Offline/private browsing still has the in-memory snapshot. */ }
}

/**
 * Start the selected project and background work without awaiting either first.
 * A late selected response must not replace a successfully loaded workspace.
 */
export function readWorkspaceInParallel<T>(
  loadAll: () => PromiseLike<T | null>,
  loadSelected: (() => PromiseLike<T | null>) | undefined,
  onAll: (rows: T) => void,
  onSelected: (rows: T) => void,
) {
  let complete = false;
  const selected = loadSelected ? Promise.resolve(loadSelected()).then((rows) => {
    if (rows != null && !complete) onSelected(rows);
  }).catch(() => {}) : Promise.resolve();
  const all = Promise.resolve(loadAll()).then((rows) => {
    if (rows == null) return false;
    complete = true;
    onAll(rows);
    return true;
  }).catch(() => false);
  return Promise.all([all, selected]).then(([ok]) => ok);
}

export type WorkspaceCountSlice = { all: number; image: number; video: number; media: number; done: number; categories: Record<string, Record<string, number>> };
export type WorkspaceCountRollup = { all: WorkspaceCountSlice; episodes: Record<number, WorkspaceCountSlice>; maxEpisode: number; tasks?: number };
type CountablePrompt = { project_id: string; episode?: number | null; kind: "image" | "video"; status: string; results?: unknown[] };

export function workspaceCountRollups<T extends CountablePrompt>(rows: T[], categoryOf: (row: T) => string[], tasks: Record<string, number> | null) {
  const result: Record<string, WorkspaceCountRollup> = Object.create(null);
  const fresh = (): WorkspaceCountSlice => ({ all: 0, image: 0, video: 0, media: 0, done: 0, categories: { all: {}, image: {}, video: {} } });
  const project = (id: string) => result[id] ??= { all: fresh(), episodes: {}, maxEpisode: 0, tasks: tasks == null ? undefined : tasks[id] || 0 };
  if (tasks) for (const id of Object.keys(tasks)) project(id);
  for (const row of rows) {
    const p = project(row.project_id);
    const ep = row.episode || 0;
    p.maxEpisode = Math.max(p.maxEpisode, ep);
    const categories = categoryOf(row);
    for (const scope of [p.all, p.episodes[ep] ??= fresh()]) {
      scope.all++;
      scope[row.kind]++;
      scope.media += row.results?.length || 0;
      if (row.status === "generated" || row.status === "approved") scope.done++;
      for (const category of categories) {
        for (const kind of ["all", row.kind] as const) {
          const counts = scope.categories[kind];
          counts[category] = (counts[category] || 0) + 1;
        }
      }
    }
  }
  return result;
}

const COUNT_PREFIX = "sos-ws-counts-v2:";
export function readWorkspaceCountRollups(uid: string | null): Record<string, WorkspaceCountRollup> | null {
  if (!uid) return null;
  try {
    const value = JSON.parse(localStorage.getItem(COUNT_PREFIX + uid) || "null");
    return value?.counts && typeof value.counts === "object" && Number.isFinite(value.at)
      && Date.now() >= value.at && Date.now() - value.at < MAX_AGE ? value.counts : null;
  } catch { return null; }
}
export function writeWorkspaceCountRollups(uid: string, counts: Record<string, WorkspaceCountRollup>) {
  try { localStorage.setItem(COUNT_PREFIX + uid, JSON.stringify({ at: Date.now(), counts })); }
  catch { /* Full snapshots or live reads still work if storage is denied. */ }
}

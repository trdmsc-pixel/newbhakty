/** Last known data for this tab and account, so a refresh or a return to a screen shows it at once while the server is asked again.
 *  Kept in sessionStorage: it survives a refresh, ends with the tab, and is cleared on sign-out. */
import { readStoredUidSync } from "./workspaceRestore";

const PREFIX = "sos-tab-snap-v1:";
const MAX_BYTES = 700_000;
const KEEP = 8; // per kind, newest first
const memory = new Map<string, unknown>();
const keyOf = (uid: string, kind: string, id: string) => `${PREFIX}${uid}:${kind}:${id}`;

export function readSnapshot<T>(kind: string, id: string | null | undefined, uid = readStoredUidSync()): T | null {
  if (!uid || !id) return null;
  const k = keyOf(uid, kind, id);
  if (memory.has(k)) return memory.get(k) as T;
  try { const v = JSON.parse(sessionStorage.getItem(k) || "null"); if (v != null) memory.set(k, v); return v; } catch { return null; }
}

export function writeSnapshot(kind: string, id: string, value: unknown, uid = readStoredUidSync()) {
  if (!uid) return;
  const k = keyOf(uid, kind, id), indexKey = `${PREFIX}${uid}:${kind}`;
  memory.set(k, value);
  try {
    const text = JSON.stringify(value);
    if (text.length > MAX_BYTES) { sessionStorage.removeItem(k); return; }
    const ids = [id, ...(JSON.parse(sessionStorage.getItem(indexKey) || "[]") as string[]).filter((x) => x !== id)];
    for (const old of ids.splice(KEEP)) sessionStorage.removeItem(keyOf(uid, kind, old));
    sessionStorage.setItem(indexKey, JSON.stringify(ids));
    sessionStorage.setItem(k, text);
  } catch { try { sessionStorage.removeItem(k); } catch { /* storage is off: memory still works */ } }
}

export function clearSnapshots() {
  memory.clear();
  try { for (let i = sessionStorage.length - 1; i >= 0; i--) { const k = sessionStorage.key(i); if (k?.startsWith(PREFIX)) sessionStorage.removeItem(k); } } catch { /* */ }
}

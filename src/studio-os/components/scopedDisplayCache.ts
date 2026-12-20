/** Display-only SWR snapshots: account-scoped, expire locally, never used to authorize a write. */
export function readDisplayCache<T>(bucket: string, uid: string | null, maxAge: number, now = Date.now()): T | undefined {
  if (!uid) return;
  try {
    const cached = JSON.parse(localStorage.getItem(`sos-display-v1:${bucket}:${uid}`) || "null");
    if (cached && Number.isFinite(cached.at) && cached.at <= now && now - cached.at < maxAge) return cached.value;
  } catch { /* storage disabled */ }
}
export function writeDisplayCache<T>(bucket: string, uid: string, value: T, now = Date.now()) {
  try { localStorage.setItem(`sos-display-v1:${bucket}:${uid}`, JSON.stringify({ at: now, value })); }
  catch { /* the in-memory view still works */ }
}

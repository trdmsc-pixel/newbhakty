/** Display a scoped last-known balance while a read-only refresh runs. Never use this cache to approve a charge. */
import { useCallback, useEffect, useState } from "react";
import { studioApi } from "../api";
import { readStoredUidSync, useAuthUid } from "../prompts/workspaceRestore";
import { readDisplayCache, writeDisplayCache } from "./scopedDisplayCache";

export interface McpBalance { balance: number | null; tool: string | null; at: string; error?: string; spent?: number | null; spent_since?: string }
const MAX_AGE = 30 * 60_000;
const cache = new Map<string, Record<string, McpBalance>>();
const listeners = new Set<() => void>();
const inflight = new Map<string, Promise<void>>();
const empty = Object.freeze({}) as Record<string, McpBalance>;

function snapshot(uid: string | null) {
  if (!uid) return empty;
  if (!cache.has(uid)) cache.set(uid, readDisplayCache("credits", uid, MAX_AGE) || {});
  return cache.get(uid)!;
}

async function fetchBalances(uid: string | null, ids: string[], force = false) {
  if (!uid || !ids.length) return;
  const current = snapshot(uid);
  const pending = [...new Set(ids)].filter((id) => force || !current[id] || Date.now() - Date.parse(current[id].at) > 60_000);
  const keyFor = (id: string) => `${uid}:${id}`;
  const waitFor = pending.flatMap((id) => inflight.get(keyFor(id)) || []);
  const newIds = pending.filter((id) => !inflight.has(keyFor(id)));
  for (let i = 0; i < newIds.length; i += 12) {
    const want = newIds.slice(i, i + 12);
    const task = studioApi<{ balances: Record<string, McpBalance> }>("/api/studio-os/mcp-balance", { body: { server_ids: want, fresh: force } })
      .then((response) => {
        if (readStoredUidSync() !== uid) return;
        const next = { ...snapshot(uid) };
        for (const id of want) {
          const value = response.balances?.[id];
          if (!value || (value.error && next[id] && !next[id].error)) continue;
          next[id] = value;
        }
        cache.set(uid, next);
        const safe = Object.fromEntries(Object.entries(next).filter(([, v]) => !v.error && Date.now() - Date.parse(v.at) < MAX_AGE)
          .map(([id, v]) => [id, { balance: v.balance, tool: null, at: v.at, spent: v.spent, spent_since: v.spent_since }]));
        writeDisplayCache("credits", uid, safe);
        listeners.forEach((l) => l());
      })
      .catch(() => { /* a failed revalidation must not erase an existing balance */ })
      .finally(() => want.forEach((id) => inflight.delete(keyFor(id))));
    for (const id of want) inflight.set(keyFor(id), task);
    waitFor.push(task);
  }
  await Promise.all(waitFor);
}

export const refreshBalance = (id: string) => fetchBalances(readStoredUidSync(), [id], true);

export function useMcpBalances(ids: (string | undefined | null)[]) {
  const uid = useAuthUid();
  const list = ids.filter(Boolean) as string[];
  const sig = list.join(",");
  const [, bump] = useState(0);
  useEffect(() => { const l = () => bump((n) => n + 1); listeners.add(l); return () => { listeners.delete(l); }; }, []);
  useEffect(() => {
    if (!uid || !list.length) return;
    void fetchBalances(uid, list);
    const t = setInterval(() => { if (document.visibilityState === "visible") void fetchBalances(uid, list); }, 120_000);
    return () => clearInterval(t);
  }, [uid, sig]); // eslint-disable-line react-hooks/exhaustive-deps
  const refresh = useCallback((id?: string) => fetchBalances(uid, id ? [id] : list, true), [uid, sig]); // eslint-disable-line react-hooks/exhaustive-deps
  return { balances: snapshot(uid), refresh };
}

export const fmtCredits = (n: number) => (n >= 100000 ? `${Math.round(n / 1000)}k` : n.toLocaleString(undefined, { maximumFractionDigits: n < 100 ? 2 : 0 }));

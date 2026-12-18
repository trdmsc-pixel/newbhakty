/** Remaining credits per MCP, read from each MCP's own account/balance tool through Studio OS. Shared across the page. */
import { useCallback, useEffect, useState } from "react";
import { studioApi } from "../api";

export interface McpBalance { balance: number | null; tool: string | null; at: string; error?: string; spent?: number | null; spent_since?: string }
const cache: Record<string, McpBalance> = {};
const listeners = new Set<() => void>();
const inflight = new Map<string, Promise<void>>();

async function fetchBalances(ids: string[], fresh = false) {
  const want = ids.filter((id) => fresh || !cache[id] || Date.now() - new Date(cache[id].at).getTime() > 60_000);
  if (!want.length) return;
  const key = want.sort().join(",") + (fresh ? "!" : "");
  if (!inflight.has(key)) {
    inflight.set(key, studioApi<{ balances: Record<string, McpBalance> }>("/api/studio-os/mcp-balance", { body: { server_ids: want, fresh } })
      .then((r) => { Object.assign(cache, r.balances || {}); listeners.forEach((l) => l()); })
      .catch(() => {})
      .finally(() => inflight.delete(key)));
  }
  await inflight.get(key);
}

/** Call after a generation finishes so every chip re-reads. */
export const refreshBalance = (id: string) => fetchBalances([id], true);

export function useMcpBalances(ids: (string | undefined | null)[]) {
  const list = ids.filter(Boolean) as string[];
  const sig = list.join(",");
  const [, bump] = useState(0);
  useEffect(() => { const l = () => bump((n) => n + 1); listeners.add(l); return () => { listeners.delete(l); }; }, []);
  useEffect(() => {
    if (!list.length) return;
    fetchBalances(list);
    const t = setInterval(() => { if (document.visibilityState === "visible") fetchBalances(list); }, 120_000);
    return () => clearInterval(t);
  }, [sig]); // eslint-disable-line react-hooks/exhaustive-deps
  const refresh = useCallback((id?: string) => fetchBalances(id ? [id] : list, true), [sig]); // eslint-disable-line react-hooks/exhaustive-deps
  return { balances: cache, refresh };
}

export const fmtCredits = (n: number) => (n >= 100000 ? `${Math.round(n / 1000)}k` : n.toLocaleString(undefined, { maximumFractionDigits: n < 100 ? 2 : 0 }));

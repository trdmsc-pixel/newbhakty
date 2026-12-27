/**
 * Browser storage for sign-ins that keeps working when the browser's space for this site is used up (Safari allows
 * very little). Copies that can be loaded again from the server are cleared to make room. Unsaved drafts are never touched.
 */
/** Copies of server data only, the biggest and easiest to load again first. */
const COPIES = ["sos-ws-prompt-snapshot-", "sos-display-v1:", "bhakty_analytics_logs", "bhakty_portfolio_works", "bhakty_pricing_tiers", "bhakty_site_settings"];
const LAST = "tcs_studio_os_phase"; // the offline copy, all versions

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;
const browser = (): Store | null => { try { return window.localStorage; } catch { return null; } };

/** Saves, clearing old copies one kind at a time when there is no room. False: it could not be kept on this device. */
export function keep(key: string, value: string, store: Store | null = browser()): boolean {
  if (!store) return false;
  const put = () => { try { store.setItem(key, value); return true; } catch { return false; } };
  if (put()) return true;
  for (const kind of [...COPIES, LAST]) {
    let cleared = false;
    try {
      const names: string[] = [];
      for (let i = 0; i < store.length; i++) { const k = store.key(i); if (k && k !== key && k.startsWith(kind)) names.push(k); }
      for (const k of names) { store.removeItem(k); cleared = true; }
    } catch { return false; }
    if (cleared && put()) return true;
  }
  return false;
}

/** For the database client: if a sign-in cannot be kept at all, it still lasts until the page is closed. */
export function signInStorage(store: Store | null = browser()) {
  const page = new Map<string, string>();
  return {
    getItem(key: string): string | null { if (page.has(key)) return page.get(key)!; try { return store?.getItem(key) ?? null; } catch { return null; } },
    setItem(key: string, value: string) { if (keep(key, value, store)) page.delete(key); else page.set(key, value); },
    removeItem(key: string) { page.delete(key); try { store?.removeItem(key); } catch { /* blocked */ } },
  };
}

/** Where the database answers: Supabase, or this site itself once the studio's own database is in use (the server says so in the page). */
const own = () => typeof window !== "undefined" && Boolean((window as any).__studioDb);
export const databaseUrl = (supabase: string): string => (own() ? window.location.origin : supabase.trim().replace(/\/+$/, ""));

// A page left open while the database changes must not keep saving to the old one: it reloads when someone comes back to it.
if (typeof window !== "undefined" && import.meta.env?.PROD && /^\/(studio-os|portal|admin|premiere)/.test(window.location.pathname)) {
  let last = Date.now();
  const look = async () => {
    if (document.visibilityState !== "visible" || Date.now() - last < 60_000) return;
    last = Date.now();
    try { const r = await fetch("/api/database", { cache: "no-store" }); if (r.ok && (await r.json()).own !== own()) window.location.reload(); } catch { /* offline: ask again later */ }
  };
  document.addEventListener("visibilitychange", look);
  window.addEventListener("focus", look);
  setInterval(look, 90_000); // a screen that is always open changes over too
}

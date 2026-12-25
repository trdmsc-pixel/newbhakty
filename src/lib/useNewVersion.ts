import { useEffect, useState } from "react";

const running = () =>
  Array.from(document.querySelectorAll<HTMLScriptElement>("script[type=module][src]"))
    .map((s) => new URL(s.src, location.href).pathname)
    .find((p) => /\/assets\/index-[\w-]+\.js$/.test(p)) || "";

/** True once the site has been updated since this tab was opened. Checked on return to the tab and every few minutes. */
export function useNewVersion(everySeconds = 60, on = true) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const current = running();
    if (!current || !on || ready) return; // the local dev server has no built file
    let stopped = false, last = Date.now();
    const check = async (force?: boolean) => {
      if (stopped || document.visibilityState !== "visible" || (!force && Date.now() - last < 15_000)) return;
      last = Date.now();
      try {
        const r = await fetch(`/index.html?v=${last}`, { cache: "no-store" });
        const latest = r.ok ? (await r.text()).match(/\/assets\/index-[\w-]+\.js/)?.[0] : "";
        if (latest && latest !== current && !stopped) setReady(true);
      } catch { /* offline: ask again later */ }
    };
    const back = () => void check();
    const timer = window.setInterval(() => void check(true), everySeconds * 1000);
    document.addEventListener("visibilitychange", back);
    window.addEventListener("focus", back);
    window.addEventListener("online", back);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("focus", back);
      window.removeEventListener("online", back);
    };
  }, [everySeconds, on, ready]);
  return ready;
}

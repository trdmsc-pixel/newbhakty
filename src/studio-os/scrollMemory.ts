/** Back / forward returns to the exact spot you left on each screen. Screens load lazily and fill in after the
 *  route changes, so the browser's own restore runs too early; this waits until the page is tall enough. */
const spots = new Map<string, number>();
let cancel: (() => void) | null = null;

export function trackScroll(): () => void {
  const prev = history.scrollRestoration;
  history.scrollRestoration = "manual";
  const save = () => { if (!cancel) spots.set(location.pathname, window.scrollY); };
  // A plain reload still uses the browser's own restore.
  const leave = () => { history.scrollRestoration = "auto"; };
  const show = () => { history.scrollRestoration = "manual"; };
  window.addEventListener("scroll", save, { passive: true });
  window.addEventListener("pagehide", leave);
  window.addEventListener("pageshow", show);
  return () => {
    cancel?.();
    history.scrollRestoration = prev;
    window.removeEventListener("scroll", save);
    window.removeEventListener("pagehide", leave);
    window.removeEventListener("pageshow", show);
  };
}

/** Call on popstate, once location already points at the screen being returned to. */
export function restoreScroll(maxMs = 2500) {
  cancel?.();
  const y = spots.get(location.pathname) ?? 0;
  const until = performance.now() + maxMs;
  let raf = 0;
  const stop = () => {
    cancelAnimationFrame(raf);
    for (const e of ["touchstart", "wheel", "keydown"]) window.removeEventListener(e, stop);
    cancel = null;
  };
  const tick = () => {
    const room = document.documentElement.scrollHeight - window.innerHeight;
    window.scrollTo({ top: Math.min(y, Math.max(0, room)), behavior: "auto" });
    if (room >= y || performance.now() > until) { stop(); return; }
    raf = requestAnimationFrame(tick);
  };
  // The finger always wins: any input ends the restore.
  for (const e of ["touchstart", "wheel", "keydown"]) window.addEventListener(e, stop, { passive: true });
  cancel = stop;
  // Two frames: let the new screen (or its skeleton) replace the old one first.
  raf = requestAnimationFrame(() => { raf = requestAnimationFrame(tick); });
}

/**
 * Smooth, inertial wheel / trackpad scrolling (Lenis). It runs on requestAnimationFrame,
 * so it follows the display's refresh rate: 120 fps on ProMotion / 120 Hz screens.
 * Phones and tablets keep their native momentum scrolling. Off for reduced-motion users.
 */
import Lenis from "lenis";

let lenis: Lenis | null = null;

export function startSmoothScroll(): () => void {
  if (typeof window === "undefined" || lenis) return () => {};
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return () => {};
  lenis = new Lenis({
    autoRaf: true,
    lerp: 0.085, // frame-rate independent easing
    wheelMultiplier: 1,
    smoothWheel: true,
    syncTouch: false,
    // Lightboxes, menus and anything scrollable inside keep native scrolling.
    prevent: (node: HTMLElement) => !!node.closest?.(".hp-lb, .hp-menu, [data-lenis-prevent]"),
  });
  // Pause while a lightbox is open (useLightbox toggles this class).
  const root = document.documentElement;
  const mo = new MutationObserver(() => (root.classList.contains("hp-lb-open") ? lenis?.stop() : lenis?.start()));
  mo.observe(root, { attributes: true, attributeFilter: ["class"] });
  return () => {
    mo.disconnect();
    lenis?.destroy();
    lenis = null;
  };
}

/** Smooth-scroll to a page position (uses Lenis when active). */
export function scrollToY(y: number) {
  if (lenis) lenis.scrollTo(Math.max(0, y), { duration: 1.15, easing: (t: number) => 1 - Math.pow(1 - t, 4) });
  else window.scrollTo({ top: Math.max(0, y), behavior: "smooth" });
}

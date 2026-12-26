import { useEffect } from "react";

/** Scrolls to the item a deep link points at and lights it up for a moment. */
export function useFocusFlash(focus: string | undefined, ready: boolean) {
  useEffect(() => {
    if (!focus || !ready) return;
    const t = window.setTimeout(() => {
      const el = document.querySelector(`[data-focus="${CSS.escape(focus)}"]`) as HTMLElement | null;
      if (!el) return;
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.add("sos-focus-flash");
      window.setTimeout(() => el.classList.remove("sos-focus-flash"), 2600);
    }, 250);
    return () => window.clearTimeout(t);
  }, [focus, ready]);
}

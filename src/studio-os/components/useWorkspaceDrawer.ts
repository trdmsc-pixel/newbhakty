import { useEffect, useRef, type KeyboardEvent } from "react";

// The backdrop owns outside taps; keyboard focus enters and returns without moving the page.
export function useWorkspaceDrawer(open: boolean) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!open) return;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const frame = requestAnimationFrame(() => {
      const drawer: HTMLElement | null = ref.current;
      if (drawer?.getClientRects().length) (drawer.querySelector<HTMLElement>("[data-workspace-drawer-close]") ?? drawer).focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(frame);
      if (trigger?.isConnected && trigger.getClientRects().length) trigger.focus({ preventScroll: true });
    };
  }, [open]);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Tab" || event.defaultPrevented) return;
    const drawer: HTMLElement | null = ref.current;
    if (!drawer) return;
    const items = Array.from(drawer.querySelectorAll<HTMLElement>("button, input, select, textarea, a[href], [tabindex]"))
      .filter((el) => el.tabIndex >= 0 && !el.matches(":disabled") && el.getClientRects().length > 0);
    const first = items[0];
    const last = items.at(-1);
    if (!first || !last) { event.preventDefault(); drawer.focus(); }
    else if (event.shiftKey && (document.activeElement === first || document.activeElement === drawer)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
  return { ref, onKeyDown };
}

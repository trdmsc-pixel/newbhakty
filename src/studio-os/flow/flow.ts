/** How screens and parts of screens arrive. Everything here moves only opacity, transform and scale, through the browser's own
 *  animation engine, so it runs beside the page's work and at the full rate of the display. Nothing is left behind when it ends. */
/** Tells the back button in the top bar that the place in the history has changed. */
export const placed = () => window.dispatchEvent(new Event("sos-place"));
export type Way = "back" | "on" | null;
let way: Way = null, top = 0;
const CURVE = "cubic-bezier(.22, 1, .36, 1)";
const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches || document.querySelector(".studio-os-root")?.getAttribute("data-sos-fx") === "off";
const place = () => Number((window.history.state as { n?: number } | null)?.n) || 0;
let at = 0;
/** The history knows how far along each screen is, so a step back can be told from a step on. */
export const nextPlace = () => { at = place() + 1; top = at; way = null; return at; };
export const cameBack = (e: PopStateEvent) => { const n = place(); way = (e as PopStateEvent & { hasUAVisualTransition?: boolean }).hasUAVisualTransition ? null : n < at ? "back" : n > at ? "on" : null; at = n; top = Math.max(top, n); };
const room = () => ({ back: place() > 0, on: place() < top });

type Box = { el: HTMLElement; y: number; x: number; h: number };
const boxes = (els: Iterable<Element>): Box[] => {
  const out: Box[] = [], H = window.innerHeight, W = window.innerWidth;
  for (const el of els) { if (!(el instanceof HTMLElement)) continue; const r = el.getBoundingClientRect(); if (r.width > 8 && r.height > 8 && r.top < H && r.bottom > 0 && r.left < W && r.right > 0) out.push({ el, y: r.top, x: r.left, h: r.height }); }
  return out;
};
/** The parts of a screen a person sees as one thing each: cards, rows, headings. Never more than a screenful. */
function parts(root: HTMLElement): HTMLElement[] {
  let now = boxes(root.children);
  for (let i = 0; i < 7 && now.length === 1; i++) { const deeper = boxes(now[0].el.children); if (!deeper.length) break; now = deeper; }
  for (let i = 0; i < 3 && now.length < 14; i++) {
    let split = false;
    now = now.flatMap((b) => { if (b.h < window.innerHeight * 0.34 || b.el.matches("table, form, canvas, video, iframe, [data-whole]")) return [b]; const kids = boxes(b.el.children); if (kids.length < 2) { const only = kids[0] && boxes(kids[0].el.children); if (only && only.length > 1) { split = true; return only; } return [b]; } split = true; return kids; });
    if (!split) break;
  }
  return now.sort((a, b) => Math.round((a.y - b.y) / 24) || a.x - b.x).slice(0, 26).map((b) => b.el);
}
const seen = new WeakSet<Element>();
function arrive(list: HTMLElement[], dx: number, dy: number, gap = 26) {
  const step = Math.min(gap, 380 / Math.max(1, list.length));
  list.forEach((el, i) => {
    seen.add(el);
    if (el.getAnimations().some((a) => a.playState === "running" && a.id === "flow")) return;
    const a = el.animate([{ opacity: 0, transform: `translate3d(${dx}px, ${dy}px, 0)` }, { opacity: 1, transform: "translate3d(0, 0, 0)" }], { duration: dx ? 380 : 340, delay: i * step, easing: CURVE, fill: "backwards" });
    a.id = "flow";
  });
}
/** A whole screen has just been put in: its parts come in one after the other. What loads a moment later follows the same way. */
export function screenIn(root: HTMLElement): () => void {
  const from = way; way = null;
  root.style.transform = root.style.opacity = "";
  const later = window.setTimeout(tuneAll, 650), last = window.setTimeout(tuneAll, 2200), stop = () => { clearTimeout(later); clearTimeout(last); };
  if (still()) return stop;
  const dx = from === "back" ? -44 : from === "on" ? 44 : 0, dy = dx ? 0 : 12;
  arrive(parts(root), dx, dy);
  let due = 0;
  const watch = new MutationObserver((l) => { if (due || !l.some((m) => m.addedNodes.length)) return; due = requestAnimationFrame(() => { due = 0; const fresh = parts(root).filter((el) => !seen.has(el)); if (fresh.length) arrive(fresh, dx, dy, 18); }); });
  watch.observe(root, { childList: true, subtree: true });
  const end = window.setTimeout(() => watch.disconnect(), 1400);
  return () => { stop(); watch.disconnect(); clearTimeout(end); cancelAnimationFrame(due); };
}

/** A list that scrolls up and down inside the page leaves sideways fingers to the app too. */
const UPDOWN = "pan-y pinch-zoom";
const tune = (el: HTMLElement) => {
  const s = getComputedStyle(el);
  if (!/auto|scroll/.test(s.overflowY) || el.matches("textarea")) return;
  const wide = el.scrollWidth > el.clientWidth + 2 && /auto|scroll/.test(s.overflowX);
  if (wide) { if (el.style.touchAction === UPDOWN) el.style.touchAction = ""; } else if (s.touchAction === "auto") el.style.touchAction = UPDOWN;
};
const tuneAll = () => { if (window.matchMedia("(any-pointer: coarse)").matches) document.querySelectorAll<HTMLElement>("#sos-main-content :is(div, section, aside, main, ul, ol, nav, article)").forEach(tune); };

const PRESS = "button, a[href], [role=button], [role=tab], [role=option], [role=switch], summary";
/** Presses answer at once, and what a press brings in arrives softly, anywhere in the app. */
export function startFlow(): () => void {
  at = place(); top = Math.max(top, at);
  const off: (() => void)[] = [], on = <K extends keyof DocumentEventMap>(t: K, f: (e: DocumentEventMap[K]) => void, o: AddEventListenerOptions = { passive: true, capture: true }) => { document.addEventListener(t, f, o); off.push(() => document.removeEventListener(t, f, o)); };
  let held: { el: HTMLElement; a: Animation; x: number; y: number } | null = null;
  const letGo = () => { if (!held) return; const { el, a } = held; held = null; const now = getComputedStyle(el).scale; a.cancel(); el.animate([{ scale: now === "none" ? "1" : now }, { scale: "1" }], { duration: 260, easing: CURVE }); };
  on("pointerdown", (e) => {
    if (e.button || still()) return;
    const el = (e.target as Element | null)?.closest?.<HTMLElement>(PRESS);
    if (!el || !el.closest(".studio-os-root") || el.matches(":disabled, [data-no-press]") || el.closest(".prism-dock-bar, .tu-swipe")) return;
    letGo(); const w = el.offsetWidth, to = w > 420 ? 0.99 : w > 200 ? 0.98 : 0.95;
    held = { el, a: el.animate([{ scale: "1" }, { scale: String(to) }], { duration: 90, easing: "ease-out", fill: "forwards" }), x: e.clientX, y: e.clientY };
  });
  on("pointerup", letGo); on("pointercancel", letGo); on("pointermove", (e) => { if (held && Math.hypot(e.clientX - held.x, e.clientY - held.y) > 10) letGo(); });

  let watch: MutationObserver | null = null, end = 0;
  on("click", (e) => {
    const main = document.getElementById("sos-main-content"), el = (e.target as Element | null)?.closest?.(PRESS);
    if (!main || !el || still()) return;
    watch?.disconnect(); clearTimeout(end);
    watch = new MutationObserver((l) => {
      const big: HTMLElement[] = [];
      for (const m of l) for (const n of m.addedNodes) if (n instanceof HTMLElement && n.isConnected && !seen.has(n) && !n.style.opacity && !n.style.transform && !n.closest(".fixed, [role=dialog], .tu-over")) big.push(n);
      const outer = big.filter((n) => !big.some((o) => o !== n && o.contains(n))), now = boxes(outer).filter((b) => b.h >= 40);
      if (!now.length) return;
      arrive(now.length === 1 && now[0].h > 200 ? (now[0].el.children.length ? parts(now[0].el) : [now[0].el]) : now.sort((a, b) => a.y - b.y || a.x - b.x).slice(0, 26).map((b) => b.el), 0, 8, 20);
    });
    watch.observe(main, { childList: true, subtree: true });
    end = window.setTimeout(() => { watch?.disconnect(); tuneAll(); }, 700);
  });
  off.push(() => { watch?.disconnect(); clearTimeout(end); });

  // A finger pushed sideways across the page goes back or on. The page follows the finger; rows, strips and boards that move sideways themselves keep their own gesture.
  let g: { id: number; x: number; y: number; t: number; go: boolean; by: number; page: HTMLElement } | null = null, swallow = false;
  const free = (el: Element | null, main: Element) => {
    for (let n = el; n && n !== main; n = n.parentElement) {
      if (n.matches("input, textarea, select, canvas, video, iframe, [contenteditable=true], [draggable=true], [role=slider], [data-no-swipe], .fixed, [role=dialog]")) return false;
      const s = getComputedStyle(n);
      if (!/^(auto|manipulation|pan-y( pinch-zoom)?)$/.test(s.touchAction) || n.classList.contains("tu-swipe") || (s.touchAction === "pan-y" && !n.matches(".overflow-y-auto"))) return false;
      if (/auto|scroll/.test(s.overflowX) && n.scrollWidth > n.clientWidth + 2) return false;
    }
    return true;
  };
  on("pointerdown", (e) => {
    swallow = false; g = null;
    const main = document.getElementById("sos-main-content"), t = e.target as Element | null, page = main?.querySelector<HTMLElement>("[data-studio-screen]");
    if (e.pointerType !== "touch" || !e.isPrimary || !main || !page || !t || !main.contains(t) || e.clientX < 24 || e.clientX > window.innerWidth - 24 || !free(t, main)) return;
    g = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, go: false, by: 0, page };
  });
  on("pointermove", (e) => {
    if (!g || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    if (!g.go) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { g = null; return; }
      if (Math.abs(dx) < 14 || Math.abs(dx) < Math.abs(dy) * 1.6 || window.getSelection()?.toString()) return;
      g.go = true; swallow = true; g.page.style.willChange = "transform, opacity"; letGo();
    }
    const r = room(), ok = dx > 0 ? r.back : r.on;
    g.by = dx; const x = ok ? dx * 0.92 : Math.sign(dx) * Math.min(28, Math.abs(dx) * 0.18);
    g.page.style.transform = `translate3d(${x}px, 0, 0)`; g.page.style.opacity = ok ? String(Math.max(0.35, 1 - Math.abs(dx) / window.innerWidth)) : "";
  });
  const done = (e: PointerEvent, ok: boolean) => {
    const s = g; if (!s || e.pointerId !== s.id) return; g = null; if (!s.go) return;
    const r = room(), to = s.by > 0 ? r.back : r.on, fast = Math.abs(s.by) / Math.max(1, e.timeStamp - s.t) > 0.45, p = s.page, was = { transform: p.style.transform, opacity: p.style.opacity || "1" }, clean = () => { p.style.transform = p.style.opacity = p.style.willChange = ""; };
    if (ok && to && Math.abs(s.by) > (fast ? 40 : Math.min(130, window.innerWidth * 0.26))) {
      const out = p.animate([was, { transform: `translate3d(${Math.sign(s.by) * window.innerWidth * 0.55}px, 0, 0)`, opacity: "0" }], { duration: still() ? 1 : 150, easing: "cubic-bezier(.4, 0, 1, 1)", fill: "forwards" });
      out.onfinish = () => { if (s.by > 0) window.history.back(); else window.history.forward(); window.setTimeout(() => { out.cancel(); clean(); }, 260); };
    } else { clean(); p.animate([was, { transform: "translate3d(0, 0, 0)", opacity: "1" }], { duration: 300, easing: CURVE }); }
  };
  on("pointerup", (e) => done(e, true)); on("pointercancel", (e) => done(e, false));
  on("click", (e) => { if (swallow) { swallow = false; e.preventDefault(); e.stopPropagation(); } }, { capture: true });
  return () => off.forEach((f) => f());
}

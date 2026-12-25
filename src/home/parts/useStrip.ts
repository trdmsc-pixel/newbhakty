import { useEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "./Media";

/**
 * An endless strip that drifts by itself and can be held and dragged sideways.
 * The drift is one browser animation, so scrolling the page cannot disturb it. A finger or a pressed mouse button
 * holds it; letting go carries on from the same place, easing back to its usual pace. Swiping up or down scrolls the page.
 * @param seconds how long one set of items takes to pass
 */
export function useStrip(count: number, seconds: number, reverse = false) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const groupRef = useRef<HTMLDivElement | null>(null);
  const [copies, setCopies] = useState(2);

  useEffect(() => {
    const wrap = wrapRef.current, track = trackRef.current, group = groupRef.current;
    if (!wrap || !track || !group || !count || typeof track.animate !== "function" || prefersReducedMotion()) return;
    const length = Math.max(4, seconds) * 1000;
    let anim: Animation | null = null, width = 0;
    // Started far from zero, so dragging backwards never reaches the beginning.
    let time = length * 1000;

    const measure = () => {
      const w = group.getBoundingClientRect().width;
      if (w < 4) return;
      setCopies(Math.min(40, Math.max(2, Math.ceil(wrap.getBoundingClientRect().width / w) + 1)));
      if (Math.abs(w - width) < 0.5) return;
      const paused = anim?.playState === "paused";
      time = Number(anim?.currentTime ?? time);
      width = w;
      const from = "translate3d(0,0,0)", to = `translate3d(${-w}px,0,0)`;
      const next = track.animate([{ transform: reverse ? to : from }, { transform: reverse ? from : to }], { duration: length, iterations: Infinity });
      next.currentTime = time;
      if (paused) next.pause();
      anim?.cancel();
      anim = next;
    };
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(wrap);
    ro?.observe(group);

    /** Moves the strip by a distance in pixels; to the right is positive. */
    const shift = (px: number) => {
      if (anim && width) anim.currentTime = Number(anim.currentTime ?? time) + ((reverse ? px : -px) / width) * length;
    };
    let id: number | null = null, held = false, wait = 0, frame = 0, startX = 0, lastX = 0, lastT = 0, speed = 0;
    const hold = () => {
      held = true;
      cancelAnimationFrame(frame);
      anim?.pause();
      wrap.classList.add("is-held");
    };
    const down = (e: PointerEvent) => {
      if (id !== null || (e.pointerType === "mouse" && e.button !== 0)) return;
      id = e.pointerId;
      startX = lastX = e.clientX;
      lastT = e.timeStamp;
      speed = 0;
      // A short wait, so a swipe that only scrolls the page past the strip does not make it stutter.
      if (e.pointerType === "mouse") hold();
      else wait = window.setTimeout(hold, 90);
    };
    const move = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      if (!held) {
        if (Math.abs(e.clientX - startX) < 4) return;
        clearTimeout(wait);
        hold();
      }
      const dx = e.clientX - lastX, dt = Math.max(1, e.timeStamp - lastT);
      shift(dx);
      speed = speed * 0.6 + (dx / dt) * 0.4;
      lastX = e.clientX;
      lastT = e.timeStamp;
    };
    const release = (e?: Event) => {
      if (id === null || (e instanceof PointerEvent && e.pointerId !== id)) return;
      clearTimeout(wait);
      id = null;
      if (!held) return;
      held = false;
      wrap.classList.remove("is-held");
      const usual = ((reverse ? 1 : -1) * width) / length;
      let v = e?.type === "pointerup" && e.timeStamp - lastT < 80 ? Math.max(-3, Math.min(3, speed)) : 0, before = performance.now();
      const glide = (now: number) => {
        const dt = Math.min(50, Math.max(0, now - before));
        before = now;
        v += (usual - v) * (1 - Math.exp(-dt / 320));
        if (Math.abs(v - usual) < 0.004) return void anim?.play();
        shift(v * dt);
        frame = requestAnimationFrame(glide);
      };
      frame = requestAnimationFrame(glide);
    };
    const away = () => release();
    wrap.addEventListener("pointerdown", down);
    window.addEventListener("pointermove", move, { passive: true });
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    window.addEventListener("blur", away);
    document.addEventListener("visibilitychange", away);
    return () => {
      ro?.disconnect();
      clearTimeout(wait);
      cancelAnimationFrame(frame);
      anim?.cancel();
      wrap.classList.remove("is-held");
      wrap.removeEventListener("pointerdown", down);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
      window.removeEventListener("blur", away);
      document.removeEventListener("visibilitychange", away);
    };
  }, [count, seconds, reverse]);
  return { wrapRef, trackRef, groupRef, copies };
}

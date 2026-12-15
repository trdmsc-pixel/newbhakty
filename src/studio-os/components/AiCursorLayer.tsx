// Live AI presence, phase 3: a labelled ghost cursor per AI client that glides to what it is touching,
// a working shimmer / done flash / failed shake on the target, per-tool touches and an optional follow mode.
// Targets opt in with data-ai-target="type:KEY" (see WorkspaceScreen / WorkspaceDeck).
import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useMotionValue, useSpring } from "motion/react";
import { Check, Loader2, X } from "lucide-react";
import { AI_SOURCES } from "./PromptRevisions";
import { useDeckPrefs } from "./WorkspaceDeck";
import { onAiTransition, openAiTarget, type AiEvent } from "./AiPresence";
import { useAiRemote } from "./AiRemote";

const tone = (c: string) => AI_SOURCES[c] || AI_SOURCES.mcp;
const LINGER = 4200; // ms a cursor stays after its call ends
const EDGE = 18;
const reduced = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const visible = (el: Element) => (el as HTMLElement).getClientRects().length > 0;

/** The element an activity row points at, preferring the exact item and falling back to its area. */
export function findAiTarget(row: Pick<AiEvent, "target_type" | "target_key">): HTMLElement | null {
  if (!row.target_type) return null;
  const esc = (s: string) => (window.CSS?.escape ? CSS.escape(s) : s.replace(/"/g, ""));
  const keys = row.target_key ? [...new Set([row.target_key, row.target_key.toUpperCase(), row.target_key.toLowerCase()])] : [];
  for (const sel of [...keys.map((k) => `${row.target_type}:${k}`), row.target_type]) {
    const hit = [...document.querySelectorAll(`[data-ai-target~="${esc(sel)}"]`)].find(visible);
    if (hit) return hit as HTMLElement;
  }
  return null;
}
const promptCodes = () => new Set([...document.querySelectorAll('[data-ai-target^="prompt:"]')].map((e) => e.getAttribute("data-ai-target")));

function setState(el: HTMLElement | null, state: "working" | "done" | "failed" | null, color?: string) {
  if (!el) return;
  if (color) el.style.setProperty("--ai-ring", color);
  if (state) el.setAttribute("data-ai-state", state); else el.removeAttribute("data-ai-state");
}

function flyChip(from: { x: number; y: number }, to: HTMLElement, color: string) {
  const r = to.getBoundingClientRect();
  const chip = document.createElement("div");
  chip.className = "sos-ai-chip";
  chip.textContent = "+ file";
  chip.style.setProperty("--ai-ring", color);
  chip.style.left = `${from.x}px`; chip.style.top = `${from.y}px`;
  document.body.appendChild(chip);
  const dx = r.left + 24 - from.x, dy = r.top + r.height / 2 - from.y;
  const anim = chip.animate([
    { transform: "translate(0,0) scale(.6)", opacity: 0 },
    { transform: `translate(${dx * 0.45}px, ${dy * 0.45 - 40}px) scale(1.05)`, opacity: 1, offset: 0.45 },
    { transform: `translate(${dx}px, ${dy}px) scale(.7)`, opacity: 0.15 },
  ], { duration: 820, easing: "cubic-bezier(.22,1,.36,1)" });
  anim.onfinish = () => chip.remove();
}

interface Live { row: AiEvent; at: number }

const Cursor: React.FC<{ live: Live; smooth: boolean; glow: boolean; follow: boolean }> = ({ live, smooth, glow, follow }) => {
  const { row } = live;
  const t = tone(row.client);
  const rx = useMotionValue(-80), ry = useMotionValue(-80);
  const spring = { stiffness: 170, damping: 24, mass: 0.7 };
  const sx = useSpring(rx, spring), sy = useSpring(ry, spring);
  const x = smooth ? sx : rx, y = smooth ? sy : ry;
  const [edge, setEdge] = useState<number | null>(null); // arrow angle when the target is off screen
  const el = useRef<HTMLElement | null>(null);
  const followed = useRef<string>("");
  const placed = useRef(false);

  // Track the target every frame (it can scroll, re-render or appear after a project switch).
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const found = findAiTarget(row);
      if (found !== el.current) {
        if (el.current && el.current.getAttribute("data-ai-state") === "working") setState(el.current, null);
        el.current = found;
      }
      const write = row.kind === "write" && glow;
      if (found && write && row.status === "running" && found.getAttribute("data-ai-state") !== "working") setState(found, "working", t.ring);
      let px: number, py: number, angle: number | null = null;
      const W = window.innerWidth, H = window.innerHeight;
      if (found) {
        const r = found.getBoundingClientRect();
        px = r.left + Math.min(r.width * 0.72, Math.max(16, r.width - 28)); py = r.top + Math.min(26, r.height / 2);
        if (r.bottom < 56 || r.top > H - 8 || r.right < 0 || r.left > W) {
          const cx = Math.min(W - EDGE - 30, Math.max(EDGE, px)), cy = Math.min(H - EDGE - 30, Math.max(64, py));
          angle = Math.atan2(py - cy, px - cx) * (180 / Math.PI);
          px = cx; py = cy;
          if (follow && followed.current !== row.id && row.status === "running") {
            followed.current = row.id;
            found.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "center" });
          }
        }
      } else {
        const home = document.querySelector("[data-ai-home]")?.getBoundingClientRect();
        px = home ? home.left + 12 : W - 220; py = home ? home.bottom + 10 : 64;
        if (follow && followed.current !== row.id && row.status === "running" && row.target_type && row.target_type !== "mcp") {
          followed.current = row.id; openAiTarget(row);
        }
      }
      if (!placed.current) { rx.jump(px); ry.jump(py); sx.jump(px); sy.jump(py); placed.current = true; }
      else if (Math.abs(rx.get() - px) > 0.5 || Math.abs(ry.get() - py) > 0.5) { rx.set(px); ry.set(py); }
      setEdge((a) => (a === angle || (a != null && angle != null && Math.abs(a - angle) < 2) ? a : angle));
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [row, glow, follow, smooth, t.ring, rx, ry, sx, sy]);

  // Leave the target clean when this cursor goes away.
  useEffect(() => () => { if (el.current?.getAttribute("data-ai-state") === "working") setState(el.current, null); }, []);

  const Icon = row.status === "running" ? <Loader2 className="w-3 h-3 animate-spin" /> : row.status === "failed" ? <X className="w-3 h-3" /> : <Check className="w-3 h-3" />;
  return (
    <motion.div className="sos-ai-cursor" data-client={row.client} style={{ x, y, "--ai-ring": t.ring } as any}
      initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.7, transition: { duration: 0.35 } }}>
      {edge == null ? (
        <svg width="20" height="22" viewBox="0 0 20 22" aria-hidden className="sos-ai-pointer">
          <path d="M2 1.5 18 10.2l-7.2 1.7L7.4 19.6z" fill={t.ring} stroke="#fff" strokeWidth="1.6" strokeLinejoin="round" />
        </svg>
      ) : (
        <button type="button" className="sos-ai-edge" onClick={() => { openAiTarget(row); el.current?.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "center" }); }}
          aria-label={`Show what ${t.label} is working on`} title={`Show: ${row.summary}`} style={{ rotate: `${edge}deg` }}>
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden><path d="M2 7h9M7.5 3 11.5 7l-4 4" stroke="#fff" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
      )}
      <span className="sos-ai-tag" data-status={row.status} style={{ background: t.ring }}>
        {Icon}<b>{t.label}</b><span className="sos-ai-tag-sum">{row.status === "failed" ? "couldn't finish" : row.summary}</span>
      </span>
    </motion.div>
  );
};

/** Mounted once in the shell (owner only). */
const AiCursorLayer: React.FC = () => {
  useAiRemote(); // AI remote control (studio_ui) runs here, whatever the cursor setting
  const prefs = useDeckPrefs();
  const [live, setLive] = useState<Record<string, Live>>({});
  const before = useRef(new Map<string, Set<string | null>>());
  const p = useRef(prefs); p.current = prefs;

  useEffect(() => {
    document.documentElement.toggleAttribute("data-ai-soft", !prefs.halos);
    return () => document.documentElement.removeAttribute("data-ai-soft");
  }, [prefs.halos]);

  useEffect(() => onAiTransition((row) => {
    const pr = p.current;
    const t = tone(row.client);
    if (row.tool === "add_prompts" && row.status === "running") before.current.set(row.id, promptCodes());
    if (row.status !== "running") {
      const target = findAiTarget(row);
      const write = row.kind === "write";
      if (pr.aiGlow && write) {
        setState(target, row.status === "failed" ? "failed" : "done", t.ring);
        window.setTimeout(() => { if (target?.getAttribute("data-ai-state") !== "working") setState(target, null); }, row.status === "failed" ? 1300 : 1900);
      }
      if (row.status === "done" && write && pr.aiGlow) {
        if (/^(revise_prompt|update_prompt)$/.test(row.tool)) {
          const txt = target?.querySelector("[data-ai-text]") as HTMLElement | null;
          window.setTimeout(() => { txt?.setAttribute("data-ai-sweep", ""); window.setTimeout(() => txt?.removeAttribute("data-ai-sweep"), 1100); }, 350);
        }
        if (/patch_file_into_prompt|set_file_reference/.test(row.tool) && target) {
          const cur = document.querySelector(`.sos-ai-cursor[data-client="${row.client}"]`)?.getBoundingClientRect();
          const tr = target.getBoundingClientRect();
          const from = cur ? { x: cur.left, y: cur.top } : { x: tr.right - 40, y: tr.top + 20 };
          const dest = (target.querySelector("[data-ai-refs]") as HTMLElement) || target;
          if (!reduced() && pr.motion) flyChip(from, dest, t.ring);
        }
        if (row.tool === "add_prompts") {
          const seen = before.current.get(row.id) || new Set();
          before.current.delete(row.id);
          let n = 0; const marked = new Set<Element>();
          const scan = () => {
            document.querySelectorAll('[data-ai-target^="prompt:"]').forEach((e) => {
              if (seen.has(e.getAttribute("data-ai-target")) || marked.has(e)) return;
              marked.add(e); (e as HTMLElement).style.setProperty("--ai-i", String(n++)); (e as HTMLElement).style.setProperty("--ai-ring", t.ring);
              e.setAttribute("data-ai-new", "");
              window.setTimeout(() => e.removeAttribute("data-ai-new"), 1800 + n * 90);
            });
          };
          [250, 900, 1800, 3200].forEach((ms) => window.setTimeout(scan, ms));
        }
      }
    }
    if (!pr.aiCursor) return;
    setLive((m) => ({ ...m, [row.client]: { row, at: Date.now() } }));
  }), []);

  // Retire cursors a few seconds after their call ends (or after 5 min stuck "running").
  useEffect(() => {
    const iv = window.setInterval(() => setLive((m) => {
      const now = Date.now();
      const next: Record<string, Live> = Object.fromEntries(Object.entries(m as Record<string, Live>).filter(([, l]) => (l.row.status === "running" ? now - l.at < 5 * 60e3 : now - l.at < LINGER)));
      return Object.keys(next).length === Object.keys(m).length ? m : next;
    }), 700);
    return () => window.clearInterval(iv);
  }, []);

  if (!prefs.aiCursor) return null;
  const smooth = prefs.motion && !reduced();
  return (
    <div className="sos-ai-layer" aria-live="polite">
      <AnimatePresence>
        {Object.entries(live).map(([client, l]) => <Cursor key={client} live={l} smooth={smooth} glow={prefs.aiGlow} follow={prefs.aiFollow} />)}
      </AnimatePresence>
    </div>
  );
};
export default AiCursorLayer;

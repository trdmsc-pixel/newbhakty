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

/** Point an AI's cursor at an exact element (used by remote clicks): it glides there, then shows a click. */
export type AiAct = "click" | "type" | "select" | "scroll" | "read" | "open";
export function aiPoint(client: string, el: HTMLElement, click = false, label?: string, mode?: AiAct) {
  window.dispatchEvent(new CustomEvent("sos:ai-point", { detail: { client, el, click, label, mode } }));
}
/** What the AI is doing, in words, for the label under its cursor. */
const ACT_WORD: Record<string, string> = {
  get_prompt_context: "Reading", list_prompts: "Looking through prompts", get_script: "Reading the script", get_stage_history: "Checking history",
  list_revision_requests: "Checking fix requests", quote_prompt_generation: "Checking the render", generate_prompt: "Pressing Generate",
  revise_prompt: "Rewriting", propose_prompt_fix: "Proposing a fix", update_prompt: "Editing", patch_file_into_prompt: "Attaching a file", set_file_reference: "Setting a reference",
  remove_prompt_reference: "Removing a reference", add_prompts: "Adding prompts", update_workspace_settings: "Changing settings", studio_ui: "Using Studio OS",
};
const READ_TOOL = /^(get_prompt_context|list_prompts|get_script|get_stage_history|list_revision_requests|quote_prompt_generation)$/;
const btnByText = (root: HTMLElement, re: RegExp) =>
  [...root.querySelectorAll("button")].find((b) => b.getClientRects().length && re.test(((b.getAttribute("aria-label") || "") + " " + b.innerText).trim())) as HTMLElement | undefined;
/** The exact part of the target an AI is using for this tool. */
function pickPart(found: HTMLElement, tool: string): { el: HTMLElement; scan?: boolean } {
  if (/^(generate_prompt|quote_prompt_generation)$/.test(tool)) { const b = btnByText(found, /\b(re)?generate\b/i); if (b) return { el: b }; }
  if (/patch_file_into_prompt|set_file_reference|remove_prompt_reference/.test(tool)) { const r = found.querySelector("[data-ai-refs]") as HTMLElement | null; if (r) return { el: r }; }
  if (tool === "update_prompt") { const m = found.querySelector(".sos-ws-prompt-meta") as HTMLElement | null; if (m) return { el: m }; }
  if (/^(revise_prompt|update_prompt)$/.test(tool) || READ_TOOL.test(tool)) {
    const t = found.querySelector("[data-ai-text]") as HTMLElement | null;
    if (t) return { el: t, scan: true };
  }
  return { el: found };
}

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
  const over = useRef<{ el: HTMLElement; until: number } | null>(null);
  const [clicking, setClicking] = useState(0);
  const [act, setAct] = useState<{ label?: string; mode?: AiAct; at: number } | null>(null);
  const bx = useMotionValue(0), by = useMotionValue(-100), bw = useMotionValue(0);
  const [band, setBand] = useState(false);
  const [flip, setFlip] = useState(false);
  const clicked = useRef("");
  const t0 = useRef(performance.now());

  // Remote clicks: glide to the exact button, then show the press.
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent).detail as { client: string; el: HTMLElement; click?: boolean; label?: string; mode?: AiAct };
      if (d.client !== row.client) return;
      over.current = { el: d.el, until: Date.now() + 2600 };
      if (d.click) setClicking((n) => n + 1);
      if (d.label || d.mode) setAct({ label: (d as any).label, mode: (d as any).mode, at: Date.now() });
    };
    window.addEventListener("sos:ai-point", on);
    return () => window.removeEventListener("sos:ai-point", on);
  }, [row.client]);
  // A generation started from a prompt card: press its Generate button once the call goes through.
  useEffect(() => {
    if (row.tool === "generate_prompt" && row.status === "done" && clicked.current !== row.id) { clicked.current = row.id; setClicking((n) => n + 1); }
  }, [row.id, row.status, row.tool]);

  // Track the target every frame (it can scroll, re-render or appear after a project switch).
  useEffect(() => {
    let raf = 0;
    let bandOn = false;
    let flipRef = false;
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
      // A phone Workspace is a single reading surface. Keep the cursor and its manual jump,
      // but do not pull the whole page to an off-screen AI target in the background.
      const canFollow = follow && !(W < 768 && document.querySelector("[data-ws-phone-page]"));
      const ov = over.current && over.current.until > Date.now() && over.current.el.isConnected ? over.current.el : null;
      if (ov) {
        const r = ov.getBoundingClientRect();
        px = r.left + Math.min(r.width / 2, 40); py = r.top + r.height / 2;
        if (py < 56 || py > H - 8) { const cy = Math.min(H - EDGE - 30, Math.max(64, py)); angle = py < cy ? -90 : 90; py = cy; }
      } else if (found) {
        const part = pickPart(found, row.tool);
        const r = part.el.getBoundingClientRect();
        if (part.scan && row.status === "running") {
          // Reading / rewriting: sweep line by line through the visible part of the text.
          const top = Math.max(r.top, 64), bot = Math.min(r.bottom, H - 24);
          const span = Math.max(0, bot - top - 12);
          const k = ((performance.now() - t0.current) % 3600) / 3600;
          const line = Math.floor(k * Math.max(1, span / 26));
          px = r.left + 24 + ((k * 7) % 1) * Math.min(r.width - 48, 520); py = top + 8 + Math.min(span, line * 26);
          bx.set(r.left + 8); by.set(py - 4); bw.set(Math.max(0, r.width - 16));
          const shown = r.bottom > 72 && r.top < H - 30;
          if (shown !== bandOn) { bandOn = shown; setBand(shown); }
        } else if (part.el !== found) {
          px = r.left + Math.min(r.width / 2, 48); py = r.top + Math.min(r.height / 2, 22);
        } else {
          px = r.left + Math.min(r.width * 0.72, Math.max(16, r.width - 28)); py = r.top + Math.min(26, r.height / 2);
        }
        if (r.bottom < 56 || r.top > H - 8 || r.right < 0 || r.left > W) {
          const cx = Math.min(W - EDGE - 30, Math.max(EDGE, px)), cy = Math.min(H - EDGE - 30, Math.max(64, py));
          angle = Math.atan2(py - cy, px - cx) * (180 / Math.PI);
          px = cx; py = cy;
          if (canFollow && followed.current !== row.id && row.status === "running") {
            followed.current = row.id;
            found.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "center" });
          }
        }
      } else {
        const home = document.querySelector("[data-ai-home]")?.getBoundingClientRect();
        px = home ? home.left + 12 : W - 220; py = home ? home.bottom + 10 : 64;
        if (canFollow && followed.current !== row.id && row.status === "running" && row.target_type && row.target_type !== "mcp") {
          followed.current = row.id; openAiTarget(row);
        }
      }
      if (bandOn && !(found && row.status === "running" && !ov && pickPart(found, row.tool).scan)) { bandOn = false; setBand(false); }
      const f = px > W - 250; if (f !== flipRef) { flipRef = f; setFlip(f); }
      if (!placed.current) { rx.jump(px); ry.jump(py); sx.jump(px); sy.jump(py); placed.current = true; }
      else if (Math.abs(rx.get() - px) > 0.5 || Math.abs(ry.get() - py) > 0.5) { rx.set(px); ry.set(py); }
      setEdge((a) => (a === angle || (a != null && angle != null && Math.abs(a - angle) < 2) ? a : angle));
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [row, glow, follow, smooth, t.ring, rx, ry, sx, sy, bx, by, bw]);
  useEffect(() => { if (!act) return; const id = window.setTimeout(() => setAct(null), 2400); return () => window.clearTimeout(id); }, [act]);

  // Leave the target clean when this cursor goes away.
  useEffect(() => () => { if (el.current?.getAttribute("data-ai-state") === "working") setState(el.current, null); }, []);

  const mode: AiAct | undefined = act?.mode || (row.status === "running" ? (READ_TOOL.test(row.tool) ? "read" : /revise_prompt|update_prompt/.test(row.tool) ? "type" : undefined) : undefined);
  const doing = act?.label || (row.status === "running" ? ACT_WORD[row.tool] : undefined);
  const idle = row.status === "running" && !el.current && !over.current;
  const Icon = row.status === "running" ? <Loader2 className="w-3 h-3 animate-spin" /> : row.status === "failed" ? <X className="w-3 h-3" /> : <Check className="w-3 h-3" />;
  return (
    <>
    {band && <motion.div className="sos-ai-readband" aria-hidden style={{ x: bx, y: by, width: bw, "--ai-ring": t.ring } as any} />}
    <motion.div className="sos-ai-cursor" data-client={row.client} data-mode={mode || ""} data-idle={idle ? "" : undefined} data-flip={flip ? "" : undefined} style={{ x, y, "--ai-ring": t.ring } as any}
      initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.7, transition: { duration: 0.35 } }}>
      {edge == null ? (
        <>{clicking > 0 && <span key={clicking} className="sos-ai-click" aria-hidden />}
        <motion.svg key={`p${clicking}`} animate={clicking ? { scale: [1, 0.78, 1] } : undefined} transition={{ duration: 0.32 }} width="20" height="22" viewBox="0 0 20 22" aria-hidden className="sos-ai-pointer">
          <path d="M2 1.5 18 10.2l-7.2 1.7L7.4 19.6z" fill={t.ring} stroke="#fff" strokeWidth="1.6" strokeLinejoin="round" />
        </motion.svg></>
      ) : (
        <button type="button" className="sos-ai-edge" onClick={() => { openAiTarget(row); el.current?.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "center" }); }}
          aria-label={`Show what ${t.label} is working on`} title={`Show: ${row.summary}`} style={{ rotate: `${edge}deg` }}>
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden><path d="M2 7h9M7.5 3 11.5 7l-4 4" stroke="#fff" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
      )}
      <span className="sos-ai-stack">
        <span className="sos-ai-tag" data-status={row.status} style={{ background: t.ring }}>
          {Icon}<b>{t.label}</b><span className="sos-ai-tag-sum">{row.status === "failed" ? "couldn't finish" : row.summary}</span>
        </span>
        <AnimatePresence mode="popLayout">
          {doing && row.status === "running" && (
            <motion.span key={doing} className="sos-ai-doing" initial={{ opacity: 0, y: -4, scale: 0.94 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 4, scale: 0.94 }} transition={{ duration: 0.2 }}>
              {mode === "type" ? <span className="sos-ai-keys" aria-hidden><i /><i /><i /></span>
                : mode === "scroll" ? <span className="sos-ai-wheel" aria-hidden><i /></span>
                : mode === "read" ? <span className="sos-ai-eye" aria-hidden /> 
                : mode === "select" ? <span className="sos-ai-caret" aria-hidden>▾</span>
                : <span className="sos-ai-dot" aria-hidden />}
              {doing}
            </motion.span>
          )}
        </AnimatePresence>
      </span>
    </motion.div>
    </>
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
    // Reading or rewriting a prompt: open its full text, like a person would.
    if (row.status === "running" && pr.aiCursor && (READ_TOOL.test(row.tool) || /^(revise_prompt|update_prompt)$/.test(row.tool))) {
      window.setTimeout(() => {
        const target = findAiTarget(row);
        const more = target && btnByText(target, /^show all$/i);
        const mr = more?.getBoundingClientRect();
        if (more && mr && mr.top > 60 && mr.bottom < window.innerHeight - 10) { aiPoint(row.client, more, true); window.setTimeout(() => more.isConnected && more.click(), 520); }
      }, 700);
    }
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

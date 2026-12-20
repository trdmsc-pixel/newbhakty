import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, Clock, CornerDownLeft, FileText, FolderKanban, Search, Sparkles, Users } from "lucide-react";
import { useStudioOS } from "../StudioOSContext";
import { supabase } from "../../lib/supabase";
import type { StudioRoute } from "../types";

export type PaletteNav = { id: StudioRoute; label: string; icon: React.ReactNode };
export type PaletteAction = { id: string; label: string; hint?: string; icon: React.ReactNode; keys?: string; run: () => void };
type Item = { id: string; group: string; label: string; sub?: string; icon: React.ReactNode; keys?: string; run: () => void };

const RECENT_KEY = "sos-palette-recent";
const readRecent = (): string[] => { try { return JSON.parse(localStorage.getItem(RECENT_KEY) || "[]"); } catch { return []; } };
const pushRecent = (id: string) => { try { localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...readRecent().filter((x) => x !== id)].slice(0, 6))); } catch { /* private mode */ } };

/** Rank: exact/prefix beats word-start beats substring beats in-order letters. 0 = no match. */
export function paletteScore(q: string, text: string): number {
  if (!q) return 1;
  const t = text.toLowerCase(), s = q.toLowerCase().trim();
  if (!s) return 1;
  if (t === s) return 100;
  if (t.startsWith(s)) return 80;
  if (new RegExp(`(^|[\\s·/—-])${s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(t)) return 60;
  if (t.includes(s)) return 40;
  let i = 0;
  for (const ch of t) if (ch === s[i]) i++;
  return i === s.length ? 10 : 0;
}

/** ⌘K / Ctrl+K: jump to any screen, project, client or prompt, or run an action. */
export const CommandPalette: React.FC<{ nav: PaletteNav[]; actions: PaletteAction[] }> = ({ nav, actions }) => {
  const { projects, clients, openProject, setRoute, isOwner } = useStudioOS();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const [prompts, setPrompts] = useState<{ id: string; code: string; title: string; project_id: string }[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLElement | null>(null);
  const [host, setHost] = useState<HTMLElement | null>(null);

  useEffect(() => { setHost(document.querySelector(".studio-os-root") as HTMLElement | null); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "k") { e.preventDefault(); e.stopPropagation(); setOpen((v) => !v); }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("sos:palette-open", onOpen);
    return () => { window.removeEventListener("keydown", onKey, true); window.removeEventListener("sos:palette-open", onOpen); };
  }, []);
  useEffect(() => {
    if (open) {
      back.current = document.activeElement as HTMLElement | null;
      setQ(""); setActive(0);
      requestAnimationFrame(() => input.current?.focus());
    } else back.current?.focus?.();
  }, [open]);

  // Prompts are not in the shared store: look them up by code or title as you type.
  useEffect(() => {
    if (!open || !supabase || q.trim().length < 2) { setPrompts([]); return; }
    const s = q.trim().replace(/[%,()]/g, "");
    const t = setTimeout(async () => {
      const { data } = await supabase!.from("studio_prompts").select("id,code,title,project_id").is("archived_at", null)
        .or(`code.ilike.%${s}%,title.ilike.%${s}%`).limit(8);
      setPrompts((data as any[]) || []);
    }, 160);
    return () => clearTimeout(t);
  }, [q, open]);

  const close = () => setOpen(false);
  const items = useMemo<Item[]>(() => {
    const all: Item[] = [
      ...actions.map((a) => ({ id: "a:" + a.id, group: "Actions", label: a.label, sub: a.hint, icon: a.icon, keys: a.keys, run: a.run })),
      ...nav.map((n) => ({ id: "r:" + n.id, group: "Go to", label: n.label, icon: n.icon, run: () => setRoute(n.id) })),
      ...projects.filter((p) => !(p as any).archived_at).map((p) => ({ id: "p:" + p.id, group: "Projects", label: `${p.code} · ${p.title}`, sub: clients.find((c) => c.id === p.client_id)?.name, icon: <FolderKanban className="w-4 h-4" />, run: () => openProject(p.id) })),
      ...(isOwner ? clients.filter((c) => !c.directory_archived_at && !c.is_demo).map((c) => ({ id: "c:" + c.id, group: "Clients", label: c.name, sub: c.organisation && c.organisation !== c.name ? c.organisation : undefined, icon: <Users className="w-4 h-4" />, run: () => setRoute("clients") })) : []),
      ...prompts.map((p) => ({ id: "w:" + p.id, group: "Prompts", label: `${p.code} · ${p.title || "Untitled"}`, sub: projects.find((x) => x.id === p.project_id)?.title, icon: <Sparkles className="w-4 h-4" />, run: () => {
        try { localStorage.setItem("sos-ws-pending-focus", String(p.code).toUpperCase()); } catch { /* */ }
        setRoute("workspace");
        setTimeout(() => window.dispatchEvent(new Event("sos:pending-focus")), 60);
      } })),
    ];
    if (!q.trim()) {
      const recent = readRecent().map((id) => all.find((x) => x.id === id)).filter(Boolean).map((x) => ({ ...x!, group: "Recent", icon: <Clock className="w-4 h-4" /> }));
      return [...recent, ...all.filter((x) => x.group === "Actions" || x.group === "Go to")];
    }
    return all.map((x) => ({ x, s: Math.max(paletteScore(q, x.label), paletteScore(q, x.sub || "") * 0.6) + (x.group === "Prompts" ? 15 : 0) }))
      .filter((r) => r.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 40)
      .map((r) => r.x);
  }, [q, actions, nav, projects, clients, prompts, isOwner]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { setActive((i) => Math.min(i, Math.max(0, items.length - 1))); }, [items.length]);
  useEffect(() => { list.current?.querySelector<HTMLElement>(`[data-idx="${active}"]`)?.scrollIntoView({ block: "nearest" }); }, [active]);

  const choose = (it?: Item) => { if (!it) return; pushRecent(it.id); close(); it.run(); };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => (i + 1) % Math.max(1, items.length)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => (i - 1 + items.length) % Math.max(1, items.length)); }
    else if (e.key === "Enter") { e.preventDefault(); choose(items[active]); }
    else if (e.key === "Escape") { e.preventDefault(); close(); }
    else if (e.key === "Tab") e.preventDefault(); // focus stays in the palette
  };

  if (!host) return null;
  let lastGroup = "";
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[90] flex items-start justify-center px-3 pt-[12vh]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.14 }}
          style={{ background: "rgba(8,8,14,.42)" }} onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
          <motion.div role="dialog" aria-modal="true" aria-label="Command palette" onKeyDown={onKeyDown}
            initial={{ opacity: 0, y: -8, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.98 }} transition={{ duration: 0.16, ease: [0.2, 0.8, 0.2, 1] }}
            className="w-full max-w-[620px] rounded-[20px] overflow-hidden" style={{ background: "var(--sos-surface)", border: "1px solid var(--sos-border)", boxShadow: "0 24px 64px rgba(0,0,0,.35)" }}>
            <div className="flex items-center gap-2.5 px-4 h-14" style={{ borderBottom: "1px solid var(--sos-border)" }}>
              <Search className="w-[18px] h-[18px] shrink-0" style={{ color: "var(--sos-text-3)" }} />
              <input ref={input} autoFocus value={q} onChange={(e) => { setQ(e.target.value); setActive(0); }} placeholder="Jump to a screen, project, client or prompt…"
                role="combobox" aria-expanded="true" aria-controls="sos-palette-list" aria-activedescendant={items[active] ? `sos-pal-${active}` : undefined} aria-autocomplete="list"
                className="flex-1 min-w-0 bg-transparent outline-none text-[15px]" style={{ color: "var(--sos-text-1)" }} />
              <kbd className="text-[11px] px-1.5 py-0.5 rounded-md" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-3)" }}>Esc</kbd>
            </div>
            <div ref={list} id="sos-palette-list" role="listbox" aria-label="Results" className="max-h-[min(60vh,440px)] overflow-y-auto p-2 overscroll-contain">
              {items.length === 0 && (
                <p className="px-3 py-8 text-center text-[13.5px]" style={{ color: "var(--sos-text-2)" }}>
                  Nothing matches “{q}”. Try a project code like <b>JOS</b> or a prompt code like <b>JOS-P3</b>.
                </p>
              )}
              {items.map((it, i) => {
                const head = it.group !== lastGroup ? it.group : null;
                lastGroup = it.group;
                return (
                  <React.Fragment key={it.id + i}>
                    {head && <p className="px-3 pt-2.5 pb-1 text-[11px] font-bold uppercase tracking-[0.08em]" style={{ color: "var(--sos-text-3)" }}>{head}</p>}
                    <div id={`sos-pal-${i}`} data-idx={i} role="option" aria-selected={i === active} onMouseMove={() => i !== active && setActive(i)} onClick={() => choose(it)}
                      className="flex items-center gap-3 px-3 min-h-[44px] rounded-[12px] cursor-pointer"
                      style={i === active ? { background: "var(--sos-violet-soft)", color: "var(--sos-text-1)" } : { color: "var(--sos-text-1)" }}>
                      <span className="w-5 flex justify-center shrink-0" style={{ color: i === active ? "var(--sos-primary)" : "var(--sos-text-3)" }}>{it.icon || <FileText className="w-4 h-4" />}</span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-[14px] font-medium truncate">{it.label}</span>
                        {it.sub && <span className="block text-[12px] truncate" style={{ color: "var(--sos-text-2)" }}>{it.sub}</span>}
                      </span>
                      {it.keys && <kbd className="text-[11px] px-1.5 py-0.5 rounded-md shrink-0" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-3)" }}>{it.keys}</kbd>}
                      {i === active && (it.group === "Go to" || it.group === "Projects" || it.group === "Prompts" ? <ArrowRight className="w-4 h-4 shrink-0" style={{ color: "var(--sos-primary)" }} /> : <CornerDownLeft className="w-4 h-4 shrink-0" style={{ color: "var(--sos-primary)" }} />)}
                    </div>
                  </React.Fragment>
                );
              })}
            </div>
            <div className="hidden sm:flex items-center gap-4 px-4 h-10 text-[11.5px]" style={{ borderTop: "1px solid var(--sos-border)", color: "var(--sos-text-3)" }}>
              <span>↑↓ to move</span><span>↵ to open</span><span>N new task · / search · G then T/P Today/Projects</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    host,
  );
};

/**
 * Top-bar search: the pill grows and glows on focus, and a live dropdown shows matching screens,
 * projects, tasks and clients as you type. ↑ ↓ to move, Enter to open, Esc to close.
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, CornerDownLeft, FolderKanban, ListTodo, Plus, Search, Users, X } from "lucide-react";
import { useStudioOS } from "../StudioOSContext";
import type { StudioRoute } from "../types";

type Screen = { id: StudioRoute; label: string; icon: React.ReactNode; group: string };
type Hit = { key: string; kind: "Screens" | "Projects" | "Tasks" | "Clients" | "Actions"; title: string; sub?: string; icon: React.ReactNode; go: () => void };

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");
/** Word-start matches rank above anywhere-matches; all query words must appear. */
function score(text: string, q: string) {
  const t = norm(text);
  const words = norm(q).split(/\s+/).filter(Boolean);
  let s = 0;
  for (const w of words) {
    const i = t.indexOf(w);
    if (i < 0) return 0;
    s += i === 0 ? 6 : /[\s\-·_/(]/.test(t[i - 1]) ? 4 : 1;
  }
  return s;
}
function rank<T>(rows: T[], text: (r: T) => string, q: string, n: number): T[] {
  return rows.map((r) => ({ r, s: score(text(r), q) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, n).map((x) => x.r);
}
const Mark: React.FC<{ text: string; q: string }> = ({ text, q }) => {
  const w = norm(q).split(/\s+/).filter(Boolean)[0];
  const i = w ? norm(text).indexOf(w) : -1;
  if (i < 0) return <>{text}</>;
  return <>{text.slice(0, i)}<mark className="sos-search-mark">{text.slice(i, i + w.length)}</mark>{text.slice(i + w.length)}</>;
};

export const GlobalSearch: React.FC<{ screens: Screen[]; inputRef: React.RefObject<HTMLInputElement> }> = ({ screens, inputRef }) => {
  const { projects, tasks, clients, setRoute, openProject, searchQuery, setSearchQuery, openQuickAdd } = useStudioOS();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);
  const q = searchQuery.trim();
  const [box, setBox] = useState<{ left: number; top: number; width: number } | null>(null);

  const hits = useMemo<Hit[]>(() => {
    const clientName = (id?: string | null) => clients.find((c) => c.id === id)?.name || "";
    const close = () => { setOpen(false); inputRef.current?.blur(); };
    if (!q) {
      return [
        ...screens.slice(0, 6).map((s) => ({ key: "s:" + s.id, kind: "Screens" as const, title: s.label, sub: s.group, icon: s.icon, go: () => { setRoute(s.id); close(); } })),
        ...projects.filter((p) => p.status === "active").slice(0, 4).map((p) => ({ key: "p:" + p.id, kind: "Projects" as const, title: p.title, sub: `${p.code} · ${clientName(p.client_id)}`, icon: <FolderKanban className="w-4 h-4" />, go: () => { openProject(p.id); close(); } })),
      ];
    }
    return [
      ...rank<Screen>(screens, (s) => `${s.label} ${s.group}`, q, 4).map((s) => ({ key: "s:" + s.id, kind: "Screens" as const, title: s.label, sub: s.group, icon: s.icon, go: () => { setRoute(s.id); setSearchQuery(""); close(); } })),
      ...rank<(typeof projects)[number]>(projects, (p) => `${p.code} ${p.title} ${clientName(p.client_id)}`, q, 5).map((p) => ({ key: "p:" + p.id, kind: "Projects" as const, title: p.title, sub: `${p.code} · ${clientName(p.client_id) || p.status}`, icon: <FolderKanban className="w-4 h-4" />, go: () => { openProject(p.id); setSearchQuery(""); close(); } })),
      ...rank<(typeof tasks)[number]>(tasks.filter((t) => t.status !== "done"), (t) => `${t.key || ""} ${t.title}`, q, 6).map((t) => ({ key: "t:" + t.id, kind: "Tasks" as const, title: t.title, sub: `${t.key || ""}${t.project_id ? " · " + (projects.find((p) => p.id === t.project_id)?.code || "") : ""}`, icon: <ListTodo className="w-4 h-4" />, go: () => { if (t.project_id) openProject(t.project_id, { tab: "tasks" }); else setRoute("table"); setSearchQuery(""); close(); } })),
      ...rank<(typeof clients)[number]>(clients, (c) => `${c.name} ${c.organisation || ""}`, q, 4).map((c) => ({ key: "c:" + c.id, kind: "Clients" as const, title: c.name, sub: c.organisation || "Client", icon: <Users className="w-4 h-4" />, go: () => { setRoute("clients"); setSearchQuery(""); close(); } })),
      { key: "a:all", kind: "Actions" as const, title: `See all tasks matching “${q}”`, icon: <ArrowRight className="w-4 h-4" />, go: () => { setRoute("table"); close(); } },
      { key: "a:add", kind: "Actions" as const, title: `Quick-add task “${q}”`, icon: <Plus className="w-4 h-4" />, go: () => { openQuickAdd(q); setSearchQuery(""); close(); } },
    ];
  }, [q, screens, projects, tasks, clients, setRoute, openProject, setSearchQuery, openQuickAdd, inputRef]);

  useEffect(() => { setActive(0); }, [q]);
  // Position the dropdown under the pill (portal keeps it above sticky bars); full width on phones.
  useEffect(() => {
    if (!open) return;
    const place = () => {
      const r = wrap.current?.getBoundingClientRect();
      if (!r) return;
      const phone = window.innerWidth < 768;
      const width = phone ? window.innerWidth - 16 : Math.max(r.width, 440);
      setBox({ left: phone ? 8 : Math.min(r.left, window.innerWidth - width - 12), top: r.bottom + 8, width });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (wrap.current?.contains(t) || document.getElementById("sos-search-pop")?.contains(t)) return;
      setOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [open]);

  const groups = useMemo(() => {
    const out: { kind: Hit["kind"]; items: (Hit & { i: number })[] }[] = [];
    hits.forEach((h, i) => { let g = out.find((x) => x.kind === h.kind); if (!g) out.push((g = { kind: h.kind, items: [] })); g.items.push({ ...h, i }); });
    return out;
  }, [hits]);
  const root = (wrap.current?.closest(".studio-os-root") as HTMLElement | null) || document.body;

  return (
    <motion.div ref={wrap} className={`sos-search ${open ? "is-open" : ""} relative flex items-center gap-2 px-4 h-10 rounded-full flex-1 min-w-0`}
      animate={{ maxWidth: open ? 640 : 448 }} transition={{ type: "spring", stiffness: 420, damping: 34 }}>
      <motion.span animate={open ? { scale: 1.12, rotate: -8 } : { scale: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 500, damping: 20 }} className="shrink-0 grid place-items-center">
        <Search className="w-4 h-4" style={{ color: open ? "var(--sos-primary)" : "var(--sos-text-3)" }} />
      </motion.span>
      <input
        ref={inputRef}
        value={searchQuery}
        onChange={(e) => { setSearchQuery(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive((a) => Math.min(hits.length - 1, a + 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
          else if (e.key === "Enter") { e.preventDefault(); hits[active]?.go(); }
          else if (e.key === "Escape") { setOpen(false); (e.target as HTMLInputElement).blur(); }
        }}
        placeholder="Search projects, tasks, clients…"
        className="w-full min-w-0 bg-transparent outline-none text-[13px]"
        style={{ color: "var(--sos-text-1)" }}
        aria-label="Search Studio OS" role="combobox" aria-expanded={open} aria-controls="sos-search-pop" aria-autocomplete="list"
        enterKeyHint="search"
      />
      {searchQuery ? (
        <button type="button" onClick={() => { setSearchQuery(""); inputRef.current?.focus(); }} className="shrink-0 w-6 h-6 rounded-full grid place-items-center" style={{ background: "var(--sos-surface)", color: "var(--sos-text-3)" }} aria-label="Clear search"><X className="w-3.5 h-3.5" /></button>
      ) : (
        <kbd className="hidden sm:inline-block px-1.5 py-0.5 text-[10px] font-semibold rounded" style={{ background: "var(--sos-surface)", color: "var(--sos-text-3)" }}>/</kbd>
      )}
      {createPortal(
        <AnimatePresence>
          {open && box && (
            <motion.div id="sos-search-pop" role="listbox" className="sos-pop-panel sos-search-pop fixed z-[90] rounded-[22px] overflow-hidden"
              style={{ left: box.left, top: box.top, width: box.width, transformOrigin: "top left" }}
              initial={{ opacity: 0, y: -8, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.98 }}
              transition={{ type: "spring", stiffness: 520, damping: 34 }}>
              <div className="max-h-[min(62vh,520px)] overflow-y-auto p-2 sos-scroll-thin">
                {!q && <p className="px-3 pt-1.5 pb-1 text-[11.5px]" style={{ color: "var(--sos-text-3)" }}>Type to search everything in Studio OS</p>}
                {q && hits.length <= 2 && <p className="px-3 py-3 text-[13px]" style={{ color: "var(--sos-text-2)" }}>Nothing matches “{q}” yet.</p>}
                {groups.map((g, gi) => (
                  <div key={g.kind} className={gi ? "mt-1.5" : ""}>
                    <p className="px-3 pt-2 pb-1 text-[10.5px] font-bold uppercase tracking-[0.12em]" style={{ color: "var(--sos-text-3)" }}>{g.kind}</p>
                    {g.items.map((h) => {
                      const on = h.i === active;
                      return (
                        <motion.button key={h.key} type="button" role="option" aria-selected={on} onMouseEnter={() => setActive(h.i)} onClick={h.go}
                          initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.18, delay: Math.min(h.i, 10) * 0.018 }}
                          className="relative w-full flex items-center gap-3 px-3 py-2 rounded-[14px] text-left">
                          {on && <motion.span layoutId="sos-search-active" className="absolute inset-0 rounded-[14px]" style={{ background: "color-mix(in srgb, var(--sos-primary-fill) 13%, var(--sos-surface-2))" }} transition={{ type: "spring", stiffness: 600, damping: 40 }} />}
                          <span className="relative w-8 h-8 rounded-xl grid place-items-center shrink-0" style={{ background: on ? "var(--sos-primary-fill)" : "var(--sos-surface-2)", color: on ? "var(--sos-on-primary, #fff)" : "var(--sos-text-2)" }}>{h.icon}</span>
                          <span className="relative min-w-0 flex-1">
                            <span className="block text-[13.5px] font-semibold truncate" style={{ color: "var(--sos-text-1)" }}><Mark text={h.title} q={q} /></span>
                            {h.sub && <span className="block text-[11.5px] truncate" style={{ color: "var(--sos-text-3)" }}><Mark text={h.sub} q={q} /></span>}
                          </span>
                          {on && <CornerDownLeft className="relative w-3.5 h-3.5 shrink-0" style={{ color: "var(--sos-text-3)" }} />}
                        </motion.button>
                      );
                    })}
                  </div>
                ))}
              </div>
              <div className="hidden md:flex items-center gap-3 px-4 py-2 border-t text-[11px]" style={{ borderColor: "var(--sos-border)", color: "var(--sos-text-3)" }}>
                <span>↑ ↓ move</span><span>Enter open</span><span>Esc close</span><span className="ml-auto">N quick-add</span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>,
        root,
      )}
    </motion.div>
  );
};

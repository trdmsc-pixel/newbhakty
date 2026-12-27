import React, { useEffect, useRef } from "react";
import { Menu, Search, X } from "lucide-react";
import { ActivePill } from "../motion";
import { PillBar, useTouch } from "../touch/touch";

type Item = { id: string; label: string; icon: React.ReactNode; badge?: number | string; mark?: React.ReactNode; dot?: string; active?: boolean; run: () => void };

export function PrismDock({ open, setOpen, shortcuts, groups, search, dot, top }: {
  open: boolean; setOpen: (open: boolean) => void; shortcuts: Item[];
  groups: { group: string; items: Item[] }[]; search: () => void; dot?: string;
  /** Shown on the dock, above its buttons. */
  top?: React.ReactNode;
}) {
  const toggle = useRef<HTMLButtonElement>(null);
  const touch = useTouch();
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    (body.current?.querySelector<HTMLButtonElement>('button[aria-current="page"]') ?? body.current?.querySelector<HTMLButtonElement>("button"))?.focus({ preventScroll: true });
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); close(true); }
    }
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [open]);
  function close(restore: boolean) {
    setOpen(false);
    if (restore) {
      toggle.current?.focus({ preventScroll: true });
      requestAnimationFrame(() => {
        const control = toggle.current;
        if (control?.getAttribute("aria-expanded") === "false") control.focus({ preventScroll: true });
      });
    }
  }
  function run(item: Item) { close(true); item.run(); }
  return <div className="prism-dock-layer" data-sos-lock={open ? "" : undefined}>
    {open && <button className="prism-dock-scrim" type="button" tabIndex={-1} aria-label="Close menu" onClick={() => close(true)} />}
    <nav className="prism-dock" aria-label="Studio navigation" data-expanded={open}>
      <div className="prism-dock-reveal">
        <div className="prism-dock-clip" aria-hidden={!open} inert={!open}>
          <div ref={body} id="prism-navigation" className="prism-dock-menu">
            {groups.map(({ group, items }) => <section key={group} aria-label={group}>
              <h2>{group}</h2>
              {items.map(item => <button key={item.id} type="button" aria-current={item.active ? "page" : undefined} onClick={() => run(item)}>{item.icon}<span>{item.label}</span>{!!item.badge && <small>{item.badge}</small>}{item.mark}</button>)}
            </section>)}
          </div>
        </div>
      </div>
      {top}
      <PillBar on={touch} active={shortcuts.findIndex((i) => i.active)} pick={(n) => (shortcuts[n] ? run(shortcuts[n]) : setOpen(true))}>
        {shortcuts.map(item => <button key={item.id} type="button" aria-label={item.dot ? `${item.label}, ${item.dot.toLowerCase()}` : item.label} aria-current={item.active ? "page" : undefined} onClick={() => run(item)}>
          {item.active && !touch && <ActivePill layoutId="studio-prism-mobile-indicator" className="prism-dock-indicator" />}
          <span>{item.icon}{item.label}</span>
          {item.dot && <i className="prism-dock-dot" role="img" aria-label={item.dot} />}
        </button>)}
        <button type="button" ref={toggle} className="prism-dock-menu-toggle" onClick={() => open ? close(true) : setOpen(true)} aria-expanded={open} aria-controls="prism-navigation" aria-label={open ? "Close menu" : dot ? "Menu, new items" : "Menu"}><span>{open ? <X /> : <Menu />}{open ? "Close" : "Menu"}</span>{dot && !open && <i className="prism-dock-dot" aria-hidden />}</button>
      </PillBar>
    </nav>
    <button className="prism-dock-search" type="button" onClick={() => { close(false); search(); }} aria-label="Search"><Search /></button>
  </div>;
}

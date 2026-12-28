import React, { useState } from "react";
import { Clapperboard, Layers, Shapes, Film, Hash, SlidersHorizontal, X } from "lucide-react";
import { ThemedSelect } from "./ThemedSelect";
import { Sheet, useTouch } from "../touch/touch";

export type FilterOption = { value: string; label: string; count?: number | null };
export type FilterMenu = {
  id: "episode" | "view" | "category" | "type" | "tag";
  name: string;
  value: string;
  /** The value that means "not filtered". Anything else lights the menu up. */
  rest?: string;
  options: FilterOption[];
  onChange: (v: string) => void;
  searchable?: boolean;
};

const ICON = { episode: Clapperboard, view: Layers, category: Shapes, type: Film, tag: Hash };

/** Every Workspace filter in one slim row: name on top, current choice below, the full list one tap away. */
export const WorkspaceFilters: React.FC<{ menus: FilterMenu[]; ready: boolean; onClear?: () => void; one?: boolean }> = (p) => (useTouch() ? <TouchFilters {...p} /> : <Slim {...p} />);

/** Touch layout: what you are looking at in two or three large buttons; every choice is laid out in one sheet. */
/** `one`: a single button that says what is shown, for the row it shares with the shot tools on a phone. */
const TouchFilters: React.FC<{ menus: FilterMenu[]; ready: boolean; onClear?: () => void; one?: boolean }> = ({ menus, ready, onClear, one }) => {
  const [open, setOpen] = useState(false);
  const main = menus.filter((m) => m.id === "episode" || m.id === "view"), more = menus.filter((m) => !main.includes(m)), set = more.filter((m) => m.value !== m.rest);
  const name = (m: FilterMenu) => (m.options.find((o) => o.value === m.value) || m.options[0])?.label;
  return (
    <div className="tu-filters" role="group" aria-label="Workspace filters" data-one={one || undefined} data-no-swipe data-zone="filter">
      {one ? <button type="button" className="tu-btn" aria-haspopup="dialog" aria-label={`Showing ${[...main, ...set].map(name).join(", ")}. Change`} onClick={() => setOpen(true)}><SlidersHorizontal aria-hidden /><span>{([...main, ...set].filter((m) => m.id !== "view" || m.value !== "prompts").map(name).join(", ")) || "Prompts"}</span></button> : <>
      {main.map((m) => { const Icon = ICON[m.id]; return <button key={m.id} type="button" className="tu-btn" aria-haspopup="dialog" onClick={() => setOpen(true)}><Icon aria-hidden /><span>{name(m)}</span></button>; })}
      <button type="button" className="tu-btn" aria-haspopup="dialog" aria-pressed={set.length > 0} onClick={() => setOpen(true)}><SlidersHorizontal aria-hidden /><span>{set.length ? set.map(name).join(", ") : "Filters"}</span></button></>}
      <Sheet open={open} title="Show" onClose={() => setOpen(false)}>
        {menus.map((m) => (
          <fieldset key={m.id} className="tu-field"><legend>{m.name}</legend>
            <div role="radiogroup" aria-label={m.name}>{m.options.map((o) => <button key={o.value} type="button" role="radio" aria-checked={o.value === m.value} onClick={() => m.onChange(o.value)}>{o.label}{ready && o.count != null && <small>{o.count}</small>}</button>)}</div>
          </fieldset>
        ))}
        <div className="tu-foot">{onClear && <button type="button" className="tu-btn" onClick={onClear}>Clear</button>}<button type="button" className="tu-btn" data-main onClick={() => setOpen(false)}>Show</button></div>
      </Sheet>
    </div>
  );
};

const Slim: React.FC<{ menus: FilterMenu[]; ready: boolean; onClear?: () => void }> = ({ menus, ready, onClear }) => (
  <div className="sos-ws-filters-wrap">
  <div className="sos-card sos-ws-filters" role="group" aria-label="Workspace filters" data-no-swipe data-zone="filter">
    {menus.map((m) => {
      const Icon = ICON[m.id];
      const on = m.rest !== undefined && m.value !== m.rest;
      const cur = m.options.find((o) => o.value === m.value) || m.options[0];
      return (
        <ThemedSelect key={m.id} value={m.value} onChange={(e) => m.onChange(e.target.value)} aria-label={m.name} searchable={m.searchable}
          searchPlaceholder={`Find ${m.name.toLowerCase()}…`} className={`sos-ws-filter is-${m.id}${on ? " is-on" : ""}`} menuClassName="is-filter"
          display={() => (
            <span className="sos-ws-filter-in">
              <span className="sos-ws-filter-ico" aria-hidden><Icon /></span>
              <span className="sos-ws-filter-txt">
                <span className="sos-ws-filter-name">{m.name}
                  {cur?.count != null && (ready ? <b className="sos-tabular">{cur.count}</b> : <b aria-hidden><i className="sos-skel-inline" style={{ ["--w" as any]: "2ch" }} /></b>)}
                </span>
                <span className="sos-ws-filter-val truncate">{cur?.label}</span>
              </span>
            </span>
          )}>
          {m.options.map((o) => <option key={o.value} value={o.value} data-search={o.label}>{`${o.label}${ready && o.count != null ? ` · ${o.count}` : ""}`}</option>)}
        </ThemedSelect>
      );
    })}
    {onClear && <button type="button" onClick={onClear} className="sos-ws-filter-clear" aria-label="Clear filters" title="Clear filters"><X className="w-4 h-4" /><span>Clear</span></button>}
  </div>
  </div>
);

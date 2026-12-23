import React from "react";
import { Clapperboard, Layers, Shapes, Film, Hash, X } from "lucide-react";
import { ThemedSelect } from "./ThemedSelect";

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
export const WorkspaceFilters: React.FC<{ menus: FilterMenu[]; ready: boolean; onClear?: () => void }> = ({ menus, ready, onClear }) => (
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

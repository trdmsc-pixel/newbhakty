import { createContext } from "react";

export const DraftContext = createContext<{
  dirty: Set<string>;
  reset: (key:string) => void;
}>({dirty:new Set(), reset:()=>{}});

// Keep search targets (including lead IDs) out of browser history.
export const SearchTarget = createContext<{ type:string; id:string } | null>(null);
export function readFaq(raw:string) {
  try {
    const rows = JSON.parse(raw);
    return Array.isArray(rows) ? rows.map(row => ({q:String(row?.q || ""),a:String(row?.a || "")})) : [];
  } catch { return []; }
}

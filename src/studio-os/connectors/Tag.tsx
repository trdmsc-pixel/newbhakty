import React, { useEffect, useState } from "react";
import { studioApi } from "../api";
import { Tile } from "./parts";
import "./tag.css";

const AT = /(^|\s)@([\p{L}\p{N} .]{0,24})$/u;
/** Type @ to say which connected service a question is for. Returns the list to draw and the keys it takes. */
export function useTag(text: string, set: (t: string) => void, focus: () => void) {
  const [names, setNames] = useState<string[] | null>(null), [at, setAt] = useState(0), [shut, setShut] = useState("");
  const m = AT.exec(text), typed = m ? m[2].toLowerCase() : null, open = m !== null && shut !== text;
  useEffect(() => { if (open && names === null) { setNames([]); studioApi<{ connectors: { name: string; enabled: boolean; signed_in: boolean; ai_tools: string[] }[] }>("/api/studio-os/connectors").then((r) => setNames(r.connectors.filter((c) => c.enabled && c.signed_in && c.ai_tools.length).map((c) => c.name)), () => setNames(null)); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setAt(0), [typed]);
  const hits = open ? (names || []).filter((n) => n.toLowerCase().startsWith(typed!)).slice(0, 6) : [];
  const pick = (n: string) => { const next = text.replace(AT, `$1@${n} `); set(next); setShut(next); focus(); };
  const key = (e: React.KeyboardEvent) => {
    if (!hits.length) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") setAt((i) => (i + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length);
    else if (e.key === "Enter" || e.key === "Tab") pick(hits[at] || hits[0]);
    else if (e.key === "Escape") setShut(text); else return false;
    e.preventDefault(); e.stopPropagation(); return true;
  };
  const list = !open || (!hits.length && (typed || !names)) ? null : (
    <div className="tag-list" role="listbox" aria-label="Connected services">
      {hits.map((n, i) => <button key={n} type="button" role="option" aria-selected={i === at} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(n)}><Tile name={n} />{n}</button>)}
      {!hits.length && <p>No service is open to AIs yet. Connect one in Settings, Connectors</p>}
    </div>);
  return { key, list };
}

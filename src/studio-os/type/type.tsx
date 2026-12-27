import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, RotateCcw, Search } from "lucide-react";
import type { ThemeId } from "../aura";
import "./type.css";

/** Fonts and text weights, kept for each workspace on this device. A missing value leaves the workspace's own choice alone. */
export type Font = { name: string; /** the weights Google Fonts has, as its address wants them */ w: string };
export const WEIGHTS = ["lighter", "auto", "bolder"] as const;
export const SIZES = ["s", "auto", "l"] as const;
export const SUBSIZES = ["xs", "s", "auto", "l", "xl"] as const;
export type SubSize = (typeof SUBSIZES)[number];
export type Weight = (typeof WEIGHTS)[number];
export type Size = (typeof SIZES)[number];
export type TypeLook = { text?: Font; title?: Font; head?: Weight; sub?: Weight; body?: Weight; size?: Size; subsize?: SubSize };
export type TypeLooks = Partial<Record<ThemeId, TypeLook>>;

const KEY = "tcs_studio_os_type", CSS = "https://fonts.googleapis.com/css2?family=";
const GROUPS = ["Sans", "Serif", "Display", "Handwriting", "Mono"] as const;
const FALLBACK = "system-ui, -apple-system, \"Segoe UI\", sans-serif";

const font = (v: unknown): Font | undefined => {
  const f = v as Font | undefined;
  return f && typeof f.name === "string" && /^[\w .'-]{1,60}$/.test(f.name) && /^[\d.;]{0,40}$/.test(String(f.w ?? "")) ? { name: f.name, w: String(f.w ?? "") } : undefined;
};
const one = <T extends string>(v: unknown, from: readonly T[]): T | undefined => (from.includes(v as T) && v !== "auto" ? (v as T) : undefined);
/** Only what is known and safe to put into a style is read back from storage. */
export function readLooks(raw: string | null): TypeLooks {
  try {
    const all = JSON.parse(raw || "{}"), out: Record<string, TypeLook> = {};
    if (!all || typeof all !== "object") return {};
    for (const [id, v] of Object.entries(all as Record<string, Record<string, unknown>>)) {
      if (!v || typeof v !== "object") continue;
      out[id] = JSON.parse(JSON.stringify({ text: font(v.text), title: font(v.title), head: one(v.head, WEIGHTS), sub: one(v.sub, WEIGHTS), body: one(v.body, WEIGHTS), size: one(v.size, SIZES), subsize: one(v.subsize, SUBSIZES) }));
    }
    return out as TypeLooks;
  } catch { return {}; }
}

const addSheet = (href: string) => {
  if ([...document.querySelectorAll<HTMLLinkElement>("link[data-sos-type]")].some((l) => l.href === href)) return;
  const link = Object.assign(document.createElement("link"), { rel: "stylesheet", href });
  link.dataset.sosType = "";
  document.head.appendChild(link);
};
const family = (f: Font) => encodeURIComponent(f.name).replace(/%20/g, "+") + (f.w ? `:wght@${f.w}` : "");

export function useTypeLooks(theme: ThemeId) {
  const [looks, setLooks] = useState<TypeLooks>(() => { try { return readLooks(localStorage.getItem(KEY)); } catch { return {}; } });
  const look = looks[theme];
  useEffect(() => { for (const f of [look?.text, look?.title]) if (f) addSheet(`${CSS}${family(f)}&display=swap`); }, [look?.text?.name, look?.title?.name]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = (next: TypeLooks) => { setLooks(next); try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode */ } };
  const attrs = {
    "data-type-text": look?.text ? "" : undefined, "data-type-title": look?.title || look?.text ? "" : undefined,
    "data-type-head": look?.head, "data-type-sub": look?.sub, "data-type-body": look?.body, "data-type-size": look?.size, "data-type-subsize": look?.subsize,
  };
  const vars = {
    ...(look?.text && { "--type-text": `"${look.text.name}", ${FALLBACK}` }),
    ...((look?.title || look?.text) && { "--type-title": `"${(look.title || look.text)!.name}", ${FALLBACK}` }),
  } as React.CSSProperties;
  return { looks, save, attrs, vars };
}

type Row = readonly [string, number, string];
let list: Promise<Row[]> | null = null;
const loadList = () => (list ||= import("./fonts.json").then((m) => m.default as unknown as Row[]).catch((e) => { list = null; throw e; }));

/** One line of the list, written in its own typeface. Only the letters of its name are fetched, and only once it is on screen. */
const FontRow: React.FC<{ row: Row; on: boolean; pick: () => void }> = ({ row, on, pick }) => {
  const at = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const el = at.current;
    if (!el) return;
    const seen = new IntersectionObserver((e) => {
      if (!e.some((x) => x.isIntersecting)) return;
      seen.disconnect();
      addSheet(`${CSS}${encodeURIComponent(row[0]).replace(/%20/g, "+")}&text=${encodeURIComponent([...new Set(row[0])].join(""))}&display=swap`);
    });
    seen.observe(el);
    return () => seen.disconnect();
  }, [row]);
  return <button ref={at} type="button" role="option" aria-selected={on} className="ty-row" data-own-font style={{ fontFamily: `"${row[0]}", ${FALLBACK}` }} onClick={pick}><span>{row[0]}</span>{on && <Check aria-hidden />}</button>;
};

/** A button with the font in use; pressing it opens every Google font, with a search and the five kinds. */
export const FontPicker: React.FC<{ label: string; value?: Font; own: string; pick: (f?: Font) => void }> = ({ label, value, own, pick }) => {
  const [open, setOpen] = useState(false), [all, setAll] = useState<Row[] | null>(null), [failed, setFailed] = useState(false);
  const [q, setQ] = useState(""), [group, setGroup] = useState<number | null>(null), [n, setN] = useState(40);
  useEffect(() => { if (open && !all) { setFailed(false); loadList().then(setAll, () => setFailed(true)); } }, [open, all]);
  const found = useMemo(() => {
    const k = q.trim().toLowerCase().replace(/^product( sans)?$/, "google sans"); // Product Sans is Google's own; Google Sans is its public version
    return (all || []).filter((r) => (group === null || r[1] === group) && r[0].toLowerCase().includes(k));
  }, [all, q, group]);
  useEffect(() => setN(40), [q, group]);
  return (
    <div className="ty">
      <div className="ty-top">
        <button type="button" className="ty-now" aria-expanded={open} aria-label={`${label}: ${value?.name || own}`} onClick={() => setOpen(!open)}><span>{value?.name || own}</span><ChevronDown aria-hidden /></button>
        {value && <button type="button" className="ty-reset" aria-label={`${label}: use the workspace's own font`} title="Use the workspace's own font" onClick={() => pick(undefined)}><RotateCcw aria-hidden /></button>}
      </div>
      {open && (
        <div className="ty-box">
          <label className="ty-find"><Search aria-hidden /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search all fonts" aria-label="Search all fonts" /></label>
          <div className="ty-kinds" role="group" aria-label="Kind of font">{["All", ...GROUPS].map((g, i) => <button key={g} type="button" aria-pressed={group === (i ? i - 1 : null)} onClick={() => setGroup(i ? i - 1 : null)}>{g}</button>)}</div>
          <div className="ty-list" role="listbox" aria-label={label} onScroll={(e) => { const b = e.currentTarget; if (b.scrollHeight - b.scrollTop - b.clientHeight < 300 && n < found.length) setN(n + 40); }}>
            {found.slice(0, n).map((r) => <FontRow key={r[0]} row={r} on={value?.name === r[0]} pick={() => pick({ name: r[0], w: r[2] })} />)}
            {!found.length && <p>{failed ? "The list did not load. Close this and open it again" : all ? "No font with that name" : "Loading"}</p>}
          </div>
          <small>{all ? `${found.length.toLocaleString("en-IN")} fonts from Google Fonts` : " "}</small>
        </div>
      )}
    </div>
  );
};

import React from "react";
import { Reorder, useDragControls } from "motion/react";
import { ChevronDown, ChevronLeft, ChevronRight, GripVertical, Plus, RotateCcw, X } from "lucide-react";
import { Tabs } from "./Tabs";
import { Select } from "./Select";
import { Toggle } from "./Toggle";

// ── choices

const PIC: Record<string, React.ReactNode> = {
  fullbleed: <><rect className="b" x="2" y="2" width="56" height="34" rx="3" /><path d="M7 25h22M7 30h14" /></>,
  fullbleed_center: <><rect className="b" x="2" y="2" width="56" height="34" rx="3" /><path d="M14 17h32M19 23h22" /></>,
  framed: <><rect className="b" x="8" y="3" width="44" height="22" rx="5" /><path d="M8 30h26M8 34h16" /></>,
  cinema: <><rect className="b" x="2" y="8" width="56" height="18" /><path d="M7 32h26" /></>,
  "bottom-left": <><rect className="b" x="2" y="2" width="56" height="34" rx="3" /><path d="M7 26h22M7 31h14" /></>,
  "bottom-center": <><rect className="b" x="2" y="2" width="56" height="34" rx="3" /><path d="M18 26h24M23 31h14" /></>,
  center: <><rect className="b" x="2" y="2" width="56" height="34" rx="3" /><path d="M18 16h24M23 22h14" /></>,
  inside: <><rect className="b" x="2" y="2" width="56" height="34" rx="3" /><rect className="f" x="8" y="26" width="14" height="5" rx="2.5" /></>,
  below: <><rect className="b" x="2" y="2" width="56" height="22" rx="3" /><rect className="f" x="8" y="29" width="14" height="5" rx="2.5" /></>,
  "header.split": <><circle className="f" cx="8" cy="19" r="4" /><path d="M24 19h5M33 19h5" /><rect className="f" x="43" y="16" width="13" height="6" rx="3" /></>,
  "header.center": <><path d="M4 19h5M12 19h5" /><circle className="f" cx="30" cy="19" r="4" /><rect className="f" x="43" y="16" width="13" height="6" rx="3" /></>,
  "header.minimal": <><circle className="f" cx="8" cy="19" r="4" /><rect className="f" x="32" y="16" width="13" height="6" rx="3" /><path d="M49 17h7M49 21h7" /></>,
  horizontal: <><circle className="r" cx="15" cy="19" r="7" /><path d="M28 19h26" /></>,
  mark: <circle className="r" cx="30" cy="19" r="9" />,
  text: <path d="M12 19h36" />,
  stacked: <><circle className="r" cx="30" cy="13" r="7" /><path d="M15 29h30" /></>,
  aura: <><circle className="s" cx="18" cy="14" r="12" /><circle className="s" cx="42" cy="25" r="12" /></>,
  grid: <path className="t" d="M12 2v34M24 2v34M36 2v34M48 2v34M2 11h56M2 20h56M2 29h56" />,
  dots: <path className="d" d="M10 9h42M10 19h42M10 29h42" />,
  lines: <path className="t" d="M2 6h56M2 12h56M2 18h56M2 24h56M2 30h56" />,
  "aura-grid": <><circle className="s" cx="20" cy="15" r="13" /><path className="t" d="M12 2v34M24 2v34M36 2v34M48 2v34M2 11h56M2 20h56M2 29h56" /></>,
  none: <rect className="b" x="2" y="2" width="56" height="34" rx="3" />,
  bento: <><rect className="b" x="2" y="2" width="33" height="22" rx="2" /><rect className="b" x="38" y="2" width="20" height="10" rx="2" /><rect className="b" x="38" y="14" width="20" height="10" rx="2" /><rect className="b" x="2" y="27" width="17" height="9" rx="2" /><rect className="b" x="22" y="27" width="36" height="9" rx="2" /></>,
  editorial: <><rect className="b" x="2" y="2" width="30" height="34" rx="2" /><path d="M37 14h20M37 20h14" /></>,
  showcase: <><rect className="b" x="2" y="2" width="56" height="23" rx="2" /><path className="n" d="M3 32h12M18 32h12M33 32h12M48 32h9" /></>,
  masonry: <><rect className="b" x="2" y="2" width="17" height="20" rx="2" /><rect className="b" x="2" y="25" width="17" height="11" rx="2" /><rect className="b" x="22" y="2" width="17" height="11" rx="2" /><rect className="b" x="22" y="16" width="17" height="20" rx="2" /><rect className="b" x="42" y="2" width="16" height="15" rx="2" /><rect className="b" x="42" y="20" width="16" height="16" rx="2" /></>,
  "gallery.fullbleed": <><rect className="b" x="2" y="2" width="56" height="10" /><rect className="b" x="2" y="14" width="56" height="10" /><rect className="b" x="2" y="26" width="56" height="10" /></>,
  filmstrip: <><rect className="b" x="2" y="8" width="12" height="22" /><rect className="b" x="17" y="8" width="12" height="22" /><rect className="b" x="32" y="8" width="12" height="22" /><rect className="b" x="47" y="8" width="12" height="22" /></>,
  stream: <><rect className="b" x="19" y="1" width="22" height="16" rx="2" /><rect className="b" x="19" y="20" width="22" height="16" rx="2" /></>,
  carousel: <><rect className="b" x="14" y="5" width="32" height="25" rx="2" /><path d="M7 14l-4 4 4 4M53 14l4 4-4 4" /></>,
  rail: <><rect className="b" x="2" y="8" width="22" height="22" rx="2" /><rect className="b" x="27" y="8" width="22" height="22" rx="2" /><path className="b" d="M52 8h6v22h-6z" /></>,
};
const SCOPE: Record<string, string> = { hp_header_layout: "header.", hp_work_layout: "gallery." };
const PICTURED = new Set(["hp_hero_layout", "hp_hero_text_pos", "hp_hero_cta_pos", "hp_header_layout", "hp_logo_arrangement", "hp_bg_style", "hp_work_layout"]);
const NAMES: Record<string, string> = {
  "hp_hero_layout.fullbleed": "Full screen", "hp_hero_layout.fullbleed_center": "Big centred", "hp_hero_layout.framed": "Rounded frame", "hp_hero_layout.cinema": "Cinema strip",
  "hp_hero_cta_pos.inside": "On the picture", "hp_hero_cta_pos.below": "Below it",
  "hp_header_layout.split": "Menu right", "hp_header_layout.center": "Logo centre", "hp_header_layout.minimal": "Menu icon",
  "hp_logo_arrangement.horizontal": "Mark + name", "hp_logo_arrangement.mark": "Mark", "hp_logo_arrangement.text": "Name", "hp_logo_arrangement.stacked": "Stacked",
  "hp_bg_style.grid": "Grid", "hp_bg_style.dots": "Dots", "hp_bg_style.lines": "Lines", "hp_bg_style.aura": "Colour glow", "hp_bg_style.aura-grid": "Glow + grid",
  "hp_work_layout.bento": "Mixed grid", "hp_work_layout.editorial": "Editorial", "hp_work_layout.showcase": "Showcase", "hp_work_layout.fullbleed": "Full width", "hp_work_layout.stream": "Feed", "hp_work_layout.carousel": "Slider", "hp_work_layout.rail": "Side scroll",
  "hp_logo_mode.svg": "Built-in", "hp_logo_mode.image": "My file", "hp_logo_render.smooth": "Smooth", "hp_logo_render.crisp": "Crisp",
  "hp_accent_mode.spectral": "Rainbow", "hp_accent_mode.solid": "One colour",
  "hp_header_mode.smart": "Smart", "hp_header_mode.sticky": "Always there", "hp_header_mode.static": "Scrolls away", "hp_header_mode.transparent": "See-through",
  "hp_hero_ab.off": "Off", "hp_hero_ab.split": "Half see it", "hp_hero_ab.b": "Everyone",
  "hp_hero_ratio_desktop.screen": "Full", "hp_hero_ratio_desktop.2.39": "2.39:1", "hp_hero_ratio_desktop.2.2": "2.2:1", "hp_hero_ratio_desktop.1.78": "16:9",
  "hp_proof_brands_mode.names": "Names", "hp_proof_brands_mode.logos": "Logos", "hp_proof_size.sm": "Small", "hp_proof_size.lg": "Large", "hp_proof_size.xl": "Extra large",
  "hp_proof_style.duo": "Duo", "hp_proof_style.spotlight": "Spotlight", "hp_proof_style.outline": "Soft",
  "hp_founder_style.cutout": "Cut-out",
  "hp_form_currency.auto": "Automatic", "hp_form_currency.INR": "₹ first", "hp_form_currency.USD": "$ first",
  "hp_reel_titles.html": "Added on top", "hp_reel_titles.burned": "Already in the video",
  "hp_consent_mode.all": "Ask everyone", "hp_consent_mode.eu": "Only EU / UK", "hp_consent_mode.off": "No banner",
};

type Option = { value: string; label: string };
/** Pictures for layouts, tabs for a few short choices, a menu for the rest. */
export const Choice: React.FC<{ id: string; label: string; value: string; options: readonly Option[]; onChange: (v: string) => void }> = ({ id, label, value, options, onChange }) => {
  const name = (o: Option) => NAMES[`${id}.${o.value}`] || o.label.split(/\s[—(·]/)[0].trim();
  const note = options.find((o) => o.value === value)?.label || "";
  if (PICTURED.has(id)) return (
    <div className="a-pics" role="group" aria-label={label}>
      {options.map((o) => (
        <button type="button" key={o.value} aria-pressed={value === o.value} title={o.label} onClick={() => onChange(o.value)}>
          <svg viewBox="0 0 60 38" aria-hidden>{PIC[(SCOPE[id] || "") + o.value] || PIC[o.value]}</svg>
          <span>{name(o)}</span>
        </button>
      ))}
    </div>
  );
  const names = options.map(name);
  if (options.length <= 4 && names.every((n) => n.length <= 20) && names.join("").length <= 44) return <>
    <Tabs className="a-tabs-fill" label={label} value={value} onChange={onChange} options={options.map((o, i) => ({ id: o.value, label: names[i] }))} />
    {note.length > name({ value, label: note }).length + 12 && <p className="a-hint">{note.replace(/^[^—]{1,24}—\s*/, "").replace(/^./, (c) => c.toUpperCase())}</p>}
  </>;
  return <Select ariaLabel={label} value={value} onChange={onChange} options={options as Option[]} compact />;
};

// ── numbers

export const NumberControl: React.FC<{ id: string; label: string; value: string; def: string; min?: number; max?: number; step?: number; unit?: string; onChange: (v: string) => void }> = ({ id, label, value, def, min = 0, max = 100, step = 1, unit, onChange }) => {
  const n = parseFloat(value) || 0;
  const [typed, setTyped] = React.useState<string | null>(null);
  const done = () => {
    if (typed !== null && typed.trim() !== "" && Number.isFinite(+typed)) onChange(String(Math.min(max, Math.max(min, +typed))));
    setTyped(null);
  };
  return (
    <div className="a-num">
      <input type="range" aria-label={label} min={min} max={max} step={step} value={n} onChange={(e) => onChange(e.target.value)} style={{ ["--at" as any]: `${((n - min) / (max - min || 1)) * 100}%` }} />
      <span className="a-num-box"><input id={id} inputMode="decimal" aria-label={`${label}, exact value`} value={typed ?? value} onFocus={(e) => e.target.select()} onChange={(e) => setTyped(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === "Enter") done(); }} />{unit && <i>{unit}</i>}</span>
      <button type="button" className="a-num-reset" disabled={value === def} title={`Back to ${def}${unit || ""}`} aria-label={`Back to the standard ${def}${unit || ""}`} onClick={() => onChange(def)}><RotateCcw size={13} aria-hidden /></button>
    </div>
  );
};

// ── colours

export const ColorControl: React.FC<{ id: string; label: string; value: string; onChange: (v: string) => void }> = ({ id, label, value, onChange }) => (
  <div className="a-color">
    <span style={{ background: value || "transparent" }}><input type="color" aria-label={`Pick ${label}`} value={/^#[0-9a-f]{6}$/i.test(value) ? value : "#000000"} onChange={(e) => onChange(e.target.value.toUpperCase())} /></span>
    <input id={id} aria-label={label} spellCheck={false} value={value} onChange={(e) => onChange(e.target.value)} />
  </div>
);

// ── short lists

/** Type and press Enter. Paste many at once. Click a word to change it. */
export const Chips: React.FC<{ label: string; value: string[]; onChange: (v: string[]) => void }> = ({ label, value, onChange }) => {
  const [text, setText] = React.useState("");
  const [drag, setDrag] = React.useState<number | null>(null);
  const add = (raw: string) => {
    const items = raw.split(/\n|\t|,(?!\d)/).map((x) => x.trim()).filter((x) => x && !value.includes(x));
    if (items.length) onChange([...value, ...new Set(items)]);
    setText("");
  };
  const move = (from: number, to: number) => {
    if (to < 0 || to >= value.length || from === to) return;
    const next = [...value]; next.splice(to, 0, ...next.splice(from, 1)); onChange(next);
  };
  return (
    <div className="a-chips" role="group" aria-label={label}>
      {value.map((v, i) => (
        <span key={i} className="a-chip" onMouseDown={(e) => { if ((e.target as Element).closest("button")) e.preventDefault(); }} data-drag={drag === i || undefined}
          onDragOver={(e) => { if (drag !== null) { e.preventDefault(); if (drag !== i) { move(drag, i); setDrag(i); } } }} onDrop={(e) => { e.preventDefault(); setDrag(null); }}>
          <i className="a-chip-grip" draggable onDragStart={(e) => { setDrag(i); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", v); }} onDragEnd={() => setDrag(null)} title="Drag to move"><GripVertical size={12} aria-hidden /></i>
          <input value={v} size={Math.max(3, v.length)} aria-label={`${label} ${i + 1}`} onChange={(e) => onChange(value.map((x, j) => (j === i ? e.target.value : x)))}
            onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Backspace" && !v) { e.preventDefault(); onChange(value.filter((_, j) => j !== i)); } }} />
          <b><button type="button" aria-label={`Move ${v} earlier`} disabled={i === 0} onClick={() => move(i, i - 1)}><ChevronLeft size={13} /></button><button type="button" aria-label={`Move ${v} later`} disabled={i === value.length - 1} onClick={() => move(i, i + 1)}><ChevronRight size={13} /></button></b>
          <button type="button" aria-label={`Remove ${v}`} onClick={() => onChange(value.filter((_, j) => j !== i))}><X size={13} /></button>
        </span>
      ))}
      <span className="a-chip-new"><input value={text} placeholder={value.length ? "Add another…" : "Type and press Enter"} aria-label={`Add to ${label}`} onChange={(e) => setText(e.target.value)}
        onPaste={(e) => { const t = e.clipboardData.getData("text"); if (/[\n\t]|,(?!\d)/.test(t)) { e.preventDefault(); add(text + t); } }}
        onBlur={() => add(text)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(text); } }} />
        <button type="button" aria-label="Add" disabled={!text.trim()} onMouseDown={(e) => e.preventDefault()} onClick={() => add(text)}><Plus size={14} /></button></span>
    </div>
  );
};

// ── long lists: drag by the handle, on touch too

const DragRow: React.FC<{ id: string; className?: string; onDone: () => void; children: (handle: React.ReactNode) => React.ReactNode }> = ({ id, className, onDone, children }) => {
  const controls = useDragControls();
  return (
    <Reorder.Item as="div" value={id} dragListener={false} dragControls={controls} onDragEnd={onDone} className={className} layout="position"
      whileDrag={{ scale: 1.015, zIndex: 5, boxShadow: "0 18px 34px -14px rgb(0 0 0 / .6)" }}>
      {children(<span className="a-grip" title="Drag to move" onPointerDown={(e: any) => { e.preventDefault(); controls.start(e); }}><GripVertical size={15} aria-hidden /></span>)}
    </Reorder.Item>
  );
};
/** `order` is where each row used to be, sent once when the drag ends. */
export const DragList: React.FC<{ count: number; className?: string; rowClass?: (i: number) => string; onOrder: (order: number[]) => void; row: (i: number, handle: React.ReactNode) => React.ReactNode }> = ({ count, className, rowClass, onOrder, row }) => {
  const [ids, setIds] = React.useState<string[] | null>(null);
  const base = Array.from({ length: count }, (_, i) => String(i));
  const list = ids && ids.length === count ? ids : base;
  const done = () => {
    if (ids && ids.some((x, i) => x !== base[i])) onOrder(ids.map(Number));
    setIds(null);
  };
  return (
    <Reorder.Group as="div" axis="y" values={list} onReorder={setIds} className={className}>
      {list.map((id) => <DragRow key={id} id={id} className={rowClass?.(+id)} onDone={done}>{(h) => row(+id, h)}</DragRow>)}
    </Reorder.Group>
  );
};

// ── a card of related settings

export const SettingsCard: React.FC<{ title: string; startOpen: boolean; force?: boolean; changed?: number; brief?: string; on?: { value: boolean; set: (v: boolean) => void; id: string }; empty?: boolean; children?: React.ReactNode }> = ({ title, startOpen, force, changed, brief, on, empty, children }) => {
  const [open, setOpen] = React.useState(startOpen);
  React.useEffect(() => { if (force) setOpen(true); }, [force]);
  const live = !on || on.value;
  const shown = open && live && !empty;
  return (
    <section className="a-card" data-open={shown || undefined} data-off={!live || undefined}>
      <header id={on && `hp-field-${on.id}`}>
        <button type="button" aria-expanded={shown} disabled={!live || empty} onClick={() => setOpen((o) => !o)}>
          <ChevronDown size={16} aria-hidden /><strong>{title}</strong>
          {!!changed && <i className="a-dirty" title="Unpublished change" />}
          {!shown && <small>{live ? brief : "Hidden"}</small>}
        </button>
        {on && <Toggle ariaLabel={`Show ${title}`} checked={on.value} onChange={(v) => { on.set(v); if (v) setOpen(true); }} />}
      </header>
      {shown && <div className="a-card-body a-reveal">{children}</div>}
    </section>
  );
};

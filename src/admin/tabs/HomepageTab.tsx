import { DraftContext } from "../editorContext";
import { FaqEditor } from "./FaqEditor";
import React, { useMemo, useState } from "react";
import { Field } from "../ui/Field";
import { TextInput, TextArea } from "../ui/TextInput";
import { MediaField } from "../ui/MediaField";
import { LinkField } from "../ui/LinkField";
import { Slide, Tabs } from "../ui/Tabs";
import { SafeArea } from "../ui/SafeArea";
import { Chips, Choice, ColorControl, DragList, NumberControl, SettingsCard } from "../ui/smart";
import { CARDS, HOME_SCHEMA, SHOWN_WHEN, cardOf, check, contrast } from "../ui/smartRules";
import { Select } from "../ui/Select";
import { Toggle } from "../ui/Toggle";
import { askConfirm } from "../../components/ConfirmDialog";
import { SiteDraftPreview } from "../ui/SiteDraftPreview";
import "./homepage-editor.css";
import { IconButton } from "../ui/IconButton";
import { Undo, Redo, ArrowUp, ArrowDown, Trash2, Plus, RotateCcw, Copy, Search, ChevronDown, ChevronRight, Ellipsis, Eye, EyeOff, Type, Clapperboard, Palette, ListChecks } from "lucide-react";
import { PAGE_SECTIONS, ADMIN_GROUPS, ADVANCED_KEYS, groupOf, type AdminGroup, type HField, type ItemField } from "../../home/schema";
import type { MediaAsset, NavigationMenuItem } from "../../context/SiteDataContext";

/**
 * Website settings editor (one sidebar item = one group).
 * Generated from src/home/schema.ts. Uses the admin's shared draft:
 * changes are local until "Publish changes".
 */
export interface HomepageTabProps {
  group: AdminGroup | "pages";
  navigationItems?: NavigationMenuItem[];
  focusFieldKey?: string;
  initialSection?: "design" | "text" | "media";
  /** Shown above another tab's own content (Selected Work, Brands, Testimonials, Menu & footer). */
  embedded?: boolean;
  editSettings: Record<string, string>;
  onSettingChange: (key: string, val: string) => void;
  onSave: () => Promise<void>;
  isSaving: boolean;
  hasUnsaved: boolean;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onOpenGroup?: (tab: string) => void;
}

/** Read/write any setting (used by the section-order list's on/off switches). */
const SettingsContext = React.createContext<{ get: (k: string) => string; set: (k: string, v: string) => void }>({ get: () => "", set: () => {} });

const parseJson = <T,>(v: string, fallback: T): T => {
  try {
    const x = JSON.parse(v);
    return (x ?? fallback) as T;
  } catch {
    return fallback;
  }
};

const move = <T,>(arr: T[], from: number, to: number) => {
  const next = [...arr];
  const [x] = next.splice(from, 1);
  next.splice(to, 0, x);
  return next;
};

const iconBtn = "w-8 h-8 rounded-full flex items-center justify-center text-[var(--a-text-2)] hover:bg-[var(--a-surface-3)] disabled:opacity-30 cursor-pointer";

const RowBtns: React.FC<{ i: number; n: number; move: (from: number, to: number) => void; remove?: () => void; duplicate?: () => void }> = ({ i, n, move: mv, remove, duplicate }) => (
  <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
    <button type="button" aria-label="Move up" disabled={i === 0} onClick={() => mv(i, i - 1)} className={iconBtn}>
      <ArrowUp className="w-4 h-4" />
    </button>
    <button type="button" aria-label="Move down" disabled={i === n - 1} onClick={() => mv(i, i + 1)} className={iconBtn}>
      <ArrowDown className="w-4 h-4" />
    </button>
    {(duplicate || remove) && <details className="admin-editor-overflow">
      <summary aria-label="Row actions"><Ellipsis size={16} aria-hidden /></summary>
      <div>
        {duplicate && <button type="button" onClick={(e) => { e.currentTarget.closest("details")?.removeAttribute("open"); duplicate(); }}><Copy size={14} /> Duplicate</button>}
        {remove && <button type="button" className="admin-editor-danger" onClick={async (e) => {
          e.currentTarget.closest("details")?.removeAttribute("open");
          if (await askConfirm("Remove this item from the draft? You can undo it before publishing.")) remove();
        }}><Trash2 size={14} /> Remove</button>}
      </div>
    </details>}
  </div>
);

// ───────────────────────────────────────────── one place, one file

type Kind = "image" | "video";
/** The Image / Video box: `get` and `set` read and write either page settings or one row of a list. */
const MediaSlot: React.FC<{ slot: { video: string; image: string; clear?: string[] }; mode: string; fixed?: boolean; get: (k: string) => string; set: (patch: Record<string, string>) => void }> = ({ slot, mode, fixed, get, set }) => {
  const saved = get(mode) as Kind | "";
  const kind: Kind = saved || (get(slot.video) || !get(slot.image) ? "video" : "image");
  return (
    <MediaField
      type={kind}
      value={get(slot[kind])}
      switcher={fixed ? undefined : { value: kind, onChange: (k) => set({ [mode]: k }) }}
      onChange={(url, k) => {
        const to = fixed || !url ? kind : k;
        set({ [slot[to]]: url, ...(to !== saved && !fixed ? { [mode]: to } : {}), ...(to === "video" ? Object.fromEntries((slot.clear || []).filter((c) => get(c)).map((c) => [c, ""])) : {}) });
      }}
    />
  );
};

const FONTS = ["Archivo", "Bebas Neue", "Bricolage Grotesque", "Cormorant Garamond", "DM Sans", "DM Serif Display", "Figtree", "Fraunces", "Google Sans", "Inter", "Inter Tight", "Lexend", "Libre Baskerville", "Manrope", "Marcellus", "Montserrat", "Oswald", "Outfit", "Playfair Display", "Plus Jakarta Sans", "Poppins", "Rajdhani", "Raleway", "Sora", "Space Grotesk", "Syne", "Unbounded", "Urbanist", "Work Sans"];
const isLink = (key: string) => /^(?:link|url)$|_target$|^hp_nav_portal_url$/.test(key);

// ───────────────────────────────────────────── lists

const SectionRow: React.FC<{ id: string; label: string; i: number; n: number; handle: React.ReactNode; onMove: (a: number, b: number) => void }> = ({ id, label, i, n, handle, onMove }) => {
  const st = React.useContext(SettingsContext);
  const {dirty}=React.useContext(DraftContext);
  const on = (st.get(`hp_show_${id}`) || "true") === "true";
  return (
    <div id={"hp-field-hp_show_"+id} className="a-row" data-off={!on || undefined}>
      {handle}
      <span className="text-admin-body text-[var(--a-text)] flex-1 min-w-0 truncate">
        {label}
      </span>
      {dirty.has("hp_show_"+id) && <i className="a-dirty" title="Unpublished change"/>}
      <Toggle ariaLabel={"Show "+label} checked={on} onChange={(c) => st.set(`hp_show_${id}`, String(c))} />
      <RowBtns i={i} n={n} move={onMove} />
    </div>
  );
};

const ListEditor: React.FC<{ value: string[]; onChange: (v: string[]) => void; label?: string; fixed?: { id: string; label: string }[] }> = ({ value, onChange, label, fixed }) => {
  if (fixed) {
    const ids = [...value.filter((id) => fixed.some((f) => f.id === id)), ...fixed.map((f) => f.id).filter((id) => !value.includes(id))];
    return (
      <DragList className="a-rows" count={ids.length} onOrder={(o) => onChange(o.map((x) => ids[x]))}
        row={(i, handle) => <SectionRow id={ids[i]} label={fixed.find((f) => f.id === ids[i])?.label || ids[i]} i={i} n={ids.length} handle={handle} onMove={(a, b) => onChange(move(ids, a, b))} />} />
    );
  }
  return <Chips label={label || "List"} value={value} onChange={onChange} />;
};

const ItemsEditor: React.FC<{ value: Record<string, string>[]; item: ItemField[]; onChange: (v: Record<string, string>[]) => void }> = ({ value, item, onChange }) => {
  const [open, setOpen] = useState<number | null>(null);
  const set = (i: number, k: string, v: string) => onChange(value.map((row, j) => (j === i ? { ...row, [k]: v } : row)));
  const blank = Object.fromEntries(item.map((f) => [f.key, f.options?.[0]?.value || ""]));
  const summary = (row: Record<string, string>) => {
    const main = (row[item[0]?.key] || "").trim();
    const second = item[1] ? (row[item[1].key] || "").trim() : "";
    return { main: main || "Untitled", second };
  };
  return (
    <div className="a-rows">
      <DragList count={value.length} rowClass={(i) => open === i ? "is-open" : ""} onOrder={(o) => { if (open !== null) setOpen(o.indexOf(open)); onChange(o.map((x) => value[x])); }} row={(i, handle) => {
        const row = value[i];
        const isOpen = open === i;
        const s = summary(row);
        return (
          <>
            <div className="a-row">
              {handle}
              <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : i)} className="flex items-center flex-1 min-w-0 gap-2 min-h-9 text-left">
              {isOpen ? <ChevronDown className="w-4 h-4 text-[var(--a-text-3)] shrink-0" /> : <ChevronRight className="w-4 h-4 text-[var(--a-text-3)] shrink-0" />}
              <span className="min-w-0 flex-1 truncate text-admin-body text-[var(--a-text)]">
                {s.main.slice(0, 80)}
                {s.second && <span className="text-[var(--a-text-3)]"> · {s.second.slice(0, 60)}</span>}
              </span>
              </button>
              <RowBtns i={i} n={value.length} move={(a, b) => { onChange(move(value, a, b)); setOpen(null); }} remove={() => { onChange(value.filter((_, j) => j !== i)); setOpen(null); }} duplicate={() => onChange([...value.slice(0, i + 1), { ...row }, ...value.slice(i + 1)])} />
            </div>
            {isOpen && (
              <div className={`a-reveal grid gap-3 px-4 pb-4 pt-1 ${item.length > 1 && item.every((f) => f.type !== "textarea" && f.type !== "media") ? "md:grid-cols-2" : ""}`}>
                {item.filter((f) => !f.showIf || f.showIf.is.includes(row[f.showIf.key] || "")).map((f) => (
                  <Field key={f.key} label={f.label}>
                    {f.type === "textarea" ? (
                      <TextArea value={row[f.key] || ""} onChange={(e) => set(i, f.key, e.target.value)} rows={3} />
                    ) : f.type === "select" ? (
                      <Select value={row[f.key] || ""} onChange={(v) => set(i, f.key, v)} options={f.options || []} compact />
                    ) : f.type === "media" ? (
                      f.slot ? <MediaSlot slot={f.slot} mode={f.key} get={(k) => row[k] || ""} set={(patch) => onChange(value.map((r, j) => (j === i ? { ...r, ...patch } : r)))} />
                        : <MediaField value={row[f.key] || ""} onChange={(v) => set(i, f.key, v)} type={f.media || "auto"} />
                    ) : f.type === "toggle" ? (
                      <Toggle checked={row[f.key] === "true"} onChange={(c) => set(i, f.key, String(c))} />
                    ) : isLink(f.key) ? (
                      <LinkField label={f.label} value={row[f.key] || ""} onChange={(v) => set(i, f.key, v)} />
                    ) : (
                      <TextInput value={row[f.key] || ""} placeholder={f.placeholder} onChange={(e) => set(i, f.key, e.target.value)} className="!h-11" />
                    )}
                  </Field>
                ))}
              </div>
            )}
          </>
        );
      }} />
      <button type="button" onClick={() => { onChange([...value, { ...blank }]); setOpen(value.length); }} className="a-row-add">
        <Plus className="w-3.5 h-3.5" /> Add
      </button>
    </div>
  );
};

// ───────────────────────────────────────────── one field

const isEmpty = (f: HField, v: string) => !v.trim() || v === "[]" || (f.key === "hp_numbers" && parseJson<{ value: string }[]>(v, []).some((x) => !x.value));

const FieldEditor: React.FC<{ f: HField; value: string; set: (v: string) => void }> = ({ f, value, set }) => {
  const draft = React.useContext(DraftContext);
  const st = React.useContext(SettingsContext);
  const keys = f.slot ? [f.key, f.slot.video, f.slot.image, ...(f.slot.clear || [])] : [f.key];
  const changed = keys.some((k) => draft.dirty.has(k));
  const label = (
    <span className="inline-flex flex-wrap items-center gap-2">
      {f.label}
      {f.todo && isEmpty(f, value) && <span className="w-1.5 h-1.5 rounded-full bg-[var(--a-warning)]" title="Needs your input" />}
      {changed && <i className="a-dirty" title="Unpublished change"/>}
    </span>
  );
  let control: React.ReactNode;
  switch (f.type) {
    case "textarea":
      control = <TextArea id={`hp-input-${f.key}`} value={value} onChange={(e) => set(e.target.value)} rows={f.key === "hp_statement" ? 2 : 3} />;
      break;
    case "toggle":
      control = <Toggle ariaLabel={f.label} checked={value === "true"} onChange={(c) => set(String(c))} label={value === "true" ? "On" : "Off"} />;
      break;
    case "color":
      control = <ColorControl id={`hp-input-${f.key}`} label={f.label} value={value} onChange={set} />;
      break;
    case "number":
      control = <NumberControl id={`hp-input-${f.key}`} label={f.label} value={value} def={f.def} min={f.min} max={f.max} step={f.step} unit={f.unit} onChange={set} />;
      break;
    case "select":
      control = <Choice id={f.key} label={f.label} value={value} onChange={set} options={f.options || []} />;
      break;
    case "media":
      control = f.slot
        ? <MediaSlot slot={f.slot} mode={f.slot.mode || f.key} fixed={!!f.slot.mode} get={st.get} set={(patch) => Object.entries(patch).forEach(([k, v]) => st.set(k, v))} />
        : <MediaField value={value} onChange={set} type={f.media || "auto"} />;
      break;
    case "list":
      control = <ListEditor label={f.label} value={parseJson<string[]>(value, [])} onChange={(v) => set(JSON.stringify(v))} fixed={f.key === "hp_section_order" ? PAGE_SECTIONS.map((s) => ({ id: s.id, label: s.label })) : undefined} />;
      break;
    case "items":
      control = f.key==="hp_faq" ? <FaqEditor value={value} set={set}/> : <ItemsEditor value={parseJson<Record<string, string>[]>(value, [])} item={f.item || []} onChange={(v) => set(JSON.stringify(v))} />;
      break;
    default:
      control = isLink(f.key) ? <LinkField id={`hp-input-${f.key}`} label={f.label} value={value} onChange={set} />
        : /^hp_font_/.test(f.key) ? <><TextInput id={`hp-input-${f.key}`} list="admin-fonts" value={value} placeholder="Same as the main font" onChange={(e) => set(e.target.value)} className="!h-10" /><datalist id="admin-fonts">{FONTS.map((x) => <option key={x} value={x} />)}</datalist></>
        : <TextInput id={`hp-input-${f.key}`} value={value} onChange={(e) => set(e.target.value)} className="!h-10" />;
  }
  const surface = st.get("hp_color_surface");
  const problem = check(f.key, value) || ((f.key === "hp_color_text" || f.key === "hp_color_muted") && contrast(value, surface) < (f.key === "hp_color_text" ? 4.5 : 3) ? "Hard to read on this background. Pick a lighter or darker colour." : "");
  if (f.type === "toggle") return (
    <div className="a-switch-row" id={`hp-field-${f.key}`}>
      <span onClick={() => set(value === "true" ? "false" : "true")}>{label}{f.help && <small>{f.help}</small>}</span>
      <Toggle ariaLabel={f.label} checked={value === "true"} onChange={(c) => set(String(c))} />
    </div>
  );
  const wide = ["textarea", "list", "items"].includes(f.type) || /eyebrow$|_title$|spectrum$|_err_|_q_|^hp_company_line$|_error$|_privacy$|subject$/.test(f.key) || (f.type === "select" && (f.options || []).length > 2);
  return (
    <div className={wide ? "md:col-span-2" : f.type === "media" ? "a-field-media" : f.type === "color" ? "a-field-color" : ""} id={`hp-field-${f.key}`}>
      <Field htmlFor={["text", "textarea", "color", "number"].includes(f.type) ? `hp-input-${f.key}` : undefined} label={label as any} help={f.help} error={problem || undefined} ai={
        (f.type==="text"||f.type==="textarea") && !/(?:url|href|link|target|phone|email|font|color|script|pixel|analytics|copyright|slug|code|legal|privacy)/i.test(f.key)
          ? {field:f.label,value,onApply:set,context:f.help||undefined,
             mode:/seo|_v_(?:brand|epic)_(?:title|desc)/i.test(f.key)?(/title/i.test(f.key)?"seo_title":"seo_description"):
               /alt/i.test(f.key)?"alt":/CTA|button/i.test(f.label)?"cta":/faq/i.test(f.key)?"faq":/form|autoreply/i.test(f.key)?"form":undefined}
          :undefined
      }>
        {control}
      </Field>
      {changed && (
        <button type="button" onClick={() => keys.filter((k) => draft.dirty.has(k)).forEach((k) => draft.reset(k))} className="mt-1 inline-flex items-center gap-1 text-[0.75rem] text-[var(--a-text-3)] hover:text-[var(--a-text)] cursor-pointer">
          <RotateCcw className="w-3 h-3" /> Reset
        </button>
      )}
    </div>
  );
};

// Homepage launch edits stay in the first view. Secondary hero copy and tuning
// remain available in More options and can still be opened by global search.
/** One line that says what a folded card holds. */
const brief = (fields: HField[], val: (f: HField) => string) => fields.map((f) => {
  const v = val(f);
  if (f.type === "toggle") return v === "true" ? f.label : "";
  if (f.type === "select") return f.options?.find((o) => o.value === v)?.label.split(/\s[—(·]/)[0] || "";
  if (f.type === "list" || f.type === "items") { const n = parseJson<unknown[]>(v, []).length; return n ? `${n} ${n === 1 ? "item" : "items"}` : ""; }
  if (f.type === "number") return `${v}${f.unit || ""}`;
  return f.type === "media" || f.type === "color" ? "" : v;
}).filter(Boolean).slice(0, 3).join(", ").slice(0, 90);

// ───────────────────────────────────────────── panel for one schema section

const SectionPanel: React.FC<{ title: string; summary: string; fields: HField[]; val: (f: HField) => string; set: (k: string, v: string) => void; focusKey?: string }> = ({ title, summary, fields, val, set, focusKey }) => {
  const st = React.useContext(SettingsContext);
  const { dirty } = React.useContext(DraftContext);
  // A search or a click in the preview can open a setting that is resting right now.
  const [asked, setAsked] = useState("");
  React.useEffect(() => { if (focusKey) setAsked(focusKey); }, [focusKey]);
  const shown = fields.filter((f) => !f.key.startsWith("hp_show_") && !CARDS.some((c) => c.on === f.key && c.keys.length) && (f.key === asked || dirty.has(f.key) || !SHOWN_WHEN[f.key] || SHOWN_WHEN[f.key](st.get)));
  const draw = (list: HField[]) => list.map((f) => <FieldEditor key={f.key} f={f} value={val(f)} set={(v) => set(f.key, v)} />);
  /** Short texts sit two in a row even in a narrow panel. */
  const grid = (list: HField[]) => "a-fields" + (list.filter((f) => f.type === "text").length > 1 && !list.some((f) => ["number", "toggle", "media"].includes(f.type)) ? " a-fields-pair" : "");
  const inCard = (f: HField) => cardOf(f.key) >= 0;
  const loose = shown.filter((f) => !inCard(f) && !ADVANCED_KEYS.has(f.key));
  const rest = shown.filter((f) => !inCard(f) && ADVANCED_KEYS.has(f.key));
  const cards = CARDS.map((c) => ({ ...c, fields: c.keys.map((k) => shown.find((f) => f.key === k)).filter(Boolean) as HField[] })).filter((c) => c.fields.length || fields.some((f) => f.key === c.on));
  const holds = (list: HField[], key?: string) => !!key && list.some((f) => f.key === key);
  const single = cards.length === 1 && !loose.length && !rest.length && !cards[0].on;
  return (
    <div className="admin-editor-panel">
      <div className="a-panel-title">
        <h3>{title}</h3>
        {summary && <p>{summary}</p>}
      </div>
      {!!loose.length && <div className={grid(loose)}>{draw(loose)}</div>}
      {single ? <div className={grid(cards[0].fields)}>{draw(cards[0].fields)}</div> : cards.map((c, i) => (
        <SettingsCard key={c.title} title={c.title} startOpen={!c.fold || i === 0} force={holds(c.fields, asked)} changed={c.fields.filter((f) => dirty.has(f.key)).length + (c.on && dirty.has(c.on) ? 1 : 0)}
          brief={brief(c.fields, val)} empty={!c.fields.length} on={c.on ? { id: c.on, value: st.get(c.on) === "true", set: (v) => set(c.on!, String(v)) } : undefined}>
          <div className={grid(c.fields)}>{draw(c.fields)}</div>
        </SettingsCard>
      ))}
      {!!rest.length && <SettingsCard title="More options" startOpen={false} force={holds(rest, asked)} changed={rest.filter((f) => dirty.has(f.key)).length} brief={brief(rest, val)}><div className="a-fields">{draw(rest)}</div></SettingsCard>}
    </div>
  );
};

// ───────────────────────────────────────────── launch checklist (all groups)

export function launchTodos(editSettings: Record<string, string>) {
  const val = (f: HField) => (editSettings[f.key] === undefined || editSettings[f.key] === null ? f.def : String(editSettings[f.key]));
  const all = HOME_SCHEMA.flatMap((s) => s.fields);
  // A place that shows an image needs no video.
  const slotFilled = (f: HField) => { const box = f.slotOf && all.find((x) => x.key === f.slotOf); if (!box || !box.slot) return false; const image = all.find((x) => x.key === box.slot!.image); return !!image && !!val(image); };
  const total = all.filter((f) => f.todo);
  const open = HOME_SCHEMA.flatMap((s) => s.fields.filter((f) => f.todo && isEmpty(f, val(f)) && !slotFilled(f)).map((f) => ({ s, f, g: groupOf(s.id, f) })));
  return { total: total.length, open };
}

const LaunchStrip: React.FC<{ editSettings: Record<string, string>; onJump: (tab: string, key: string) => void }> = ({ editSettings, onJump }) => {
  const [open, setOpen] = useState(false);
  const { total, open: todo } = launchTodos(editSettings);
  if (!todo.length) return null;
  const done = total - todo.length;
  return (
    <div className="a-launch" onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="a-launch-chip" title="Things the website still needs from you">
        <ListChecks size={15} aria-hidden /> {todo.length} to fill
        <i style={{ ["--done" as any]: `${Math.round((done / Math.max(1, total)) * 100)}%` }} aria-hidden />
      </button>
      {open && (
        <div className="a-launch-list a-reveal">
          {todo.map(({ f, g }) => {
            const grp = ADMIN_GROUPS.find((x) => x.id === g)!;
            return (
              <button key={f.key} type="button" onClick={() => { setOpen(false); onJump(grp.tab, f.key); }} className="flex items-baseline gap-2 py-1.5 text-left text-admin-meta text-[var(--a-text-2)] hover:text-[var(--a-text)] cursor-pointer border-b border-[var(--a-line)]/60">
                <span className="text-[var(--a-text-3)] shrink-0 w-28 truncate">{grp.label}</span>
                <span className="truncate">{f.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

// ───────────────────────────────────────────── the tab

type PageMode = "design" | "text" | "media";
type FormMode = "fields" | "messages" | "preview";
const PAGE_MODES: { id: PageMode; label: string; icon: React.ReactNode }[] = [{ id: "text", label: "Text", icon: <Type size={15} aria-hidden /> }, { id: "media", label: "Media", icon: <Clapperboard size={15} aria-hidden /> }, { id: "design", label: "Design", icon: <Palette size={15} aria-hidden /> }];
const FORM_MODES: { id: FormMode; label: string }[] = [{ id: "fields", label: "Fields" }, { id: "messages", label: "Messages" }, { id: "preview", label: "Preview & test" }];
const FORM_MESSAGES = new Set(["form_labels", "form_after", "form_reply", "form_contact"]);
const matches = (s: typeof HOME_SCHEMA[number], f: HField, query: string) =>
  `${f.label} ${f.key} ${f.help || ""} ${s.title}`.toLowerCase().includes(query);

export const HomepageTab: React.FC<HomepageTabProps> = ({ group, embedded, editSettings, onSettingChange, hasUnsaved, onUndo, onRedo, canUndo, canRedo, onOpenGroup, navigationItems, initialSection, focusFieldKey }) => {
  const {dirty} = React.useContext(DraftContext);
  const unified = group === "pages";
  const meta = unified ? { id: "pages", tab: "pages", label: "Pages", hint: "Homepage editor" } : ADMIN_GROUPS.find((g) => g.id === group)!;
  const val = (f: HField) => editSettings[f.key] == null ? f.def : String(editSettings[f.key]);
  const [q, setQ] = useState("");
  const [active, setActive] = useState<string>(unified ? "hero" : group==="form" ? "form" : "");
  const [mode, setMode] = useState<PageMode>(initialSection ?? "text");

  const [formMode, setFormMode] = useState<FormMode>("fields");
  const [collapsed, setCollapsed] = useState(Boolean(embedded));
  const [focusKey, setFocusKey] = useState<string>();
  const isForm = group === "form";

  const supports = (id: string, f: HField) => {
    // Files belong to their media box; old spare copies show only while they still hold something.
    if (f.slotOf || (f.older && !val(f))) return false;
    const fieldGroup = groupOf(id, f);
    return unified ? fieldGroup === "text" || fieldGroup === "design" || fieldGroup === "media" : fieldGroup === group;
  };
  const sections = HOME_SCHEMA.map(s=>({
    ...s, fields:s.fields.filter(f=>supports(s.id,f) && (!isForm || (formMode==="messages")===FORM_MESSAGES.has(s.id))),
  })).filter(s=>s.fields.length);
  const current = sections.find(s=>s.id===active) || sections[0];
  const modes = PAGE_MODES.filter(m=>current?.fields.some(f=>groupOf(current.id,f)===m.id));
  const currentMode = modes.find(m=>m.id===mode)?.id || modes[0]?.id;
  const visible = current?.fields.filter(f=>!unified || groupOf(current.id,f)===currentMode) ?? [];
  const tone = unified ? currentMode==="text" ? "content":currentMode : group==="form"?"leads":group==="ads"?"seo":"content";
  const query = q.trim().toLowerCase();
  const hits = query ? HOME_SCHEMA.flatMap((s) => s.fields.filter((f) => supports(s.id, f) && matches(s, f, query)).map((f) => ({ section: s, field: f }))) : [];
  const choose = (wanted: string) => {
    const key = HOME_SCHEMA.flatMap((s) => s.fields).find((f) => f.key === wanted)?.slotOf || wanted;
    const section = HOME_SCHEMA.find((s) => s.fields.some((f) => f.key === key && supports(s.id, f)));
    const field = section?.fields.find((f) => f.key === key);
    if (!section || !field) return false;
    const target = groupOf(section.id, field);
    if (unified && (target === "text" || target === "media" || target === "design")) setMode(target);

    if (target === "form") setFormMode(FORM_MESSAGES.has(section.id) ? "messages" : "fields");
    setActive(section.id);
    setCollapsed(false);
    setQ("");
    setFocusKey(key);
    return true;
  };

  // Used by global search, the launch checklist and legacy deep links.
  React.useEffect(() => {
    if (focusFieldKey && choose(focusFieldKey)) return;
    try {
      const key = sessionStorage.getItem("tcs_admin_jump");
      if (key && choose(key)) sessionStorage.removeItem("tcs_admin_jump");
    } catch { /* storage is optional */ }
  }, [group, initialSection, focusFieldKey]);
  React.useEffect(() => {
    if (!focusKey) return;
    const timer = window.setTimeout(() => {
      const el = document.getElementById(`hp-field-${focusKey}`);
      el?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "center" });
      (document.getElementById(`hp-input-${focusKey}`) ?? el?.querySelector<HTMLElement>("input,textarea,select") ?? el?.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true });
      setFocusKey(undefined);
    }, 100);
    return () => window.clearTimeout(timer);
  }, [focusKey]);
  const jump = (tab: string, key: string) => {
    if (choose(key)) return;
    try { sessionStorage.setItem("tcs_admin_jump", key); } catch { /* storage is optional */ }
    onOpenGroup?.(tab);
  };

  /** A click in the preview opens the setting behind it. */
  const pickFromPreview = (el: Element) => {
    const say = (v: string) => v.replace(/\s+/g, " ").trim().toLowerCase();
    const near = [...(current ? [current] : []), ...sections];
    const find = (test: (f: HField, v: string) => boolean) => near.flatMap((x) => x.fields).find((f) => supports(x0(f), f) && test(f, say(val(f))));
    const x0 = (f: HField) => HOME_SCHEMA.find((x) => x.fields.includes(f) || x.fields.some((y) => y.key === f.key))!.id;
    if (!el.closest("video,img,picture")) for (let node: Element | null = el, up = 0; node && up < 3; node = node.parentElement, up++) {
      const text = say(node.textContent || "");
      if (!text || text.length > 600) break;
      const hit = find((f, v) => ["text", "textarea"].includes(f.type) && v === text)
        || find((f, v) => ["list", "items"].includes(f.type) && text.length > 2 && v.includes(JSON.stringify(text).slice(1, -1)))
        || find((f, v) => ["text", "textarea"].includes(f.type) && v.length > 3 && text.includes(v));
      if (hit) return void choose(hit.key);
    }
    const media = current?.fields.find((f) => f.type === "media");
    if (media) choose(media.key);
  };

  const selectSection = (id: string) => { setActive(id); setMode("text"); setFocusKey(undefined); };
  const commands = (
    <div className="admin-editor-head-actions">
      <IconButton label="Undo draft edit" shortcut="⌘Z" disabled={!canUndo} onClick={onUndo}><Undo size={16} /></IconButton>
      <IconButton label="Redo draft edit" shortcut="⌘⇧Z" disabled={!canRedo} onClick={onRedo}><Redo size={16} /></IconButton>
      <a href="/" target="_blank" rel="noopener noreferrer">View live</a>
    </div>
  );
  const selectedForm = isForm && formMode === "preview";
  const showPreview = !embedded && (unified || (isForm && !selectedForm && window.matchMedia("(min-width: 1160px)").matches) || group === "design" || group === "text" || group === "media" || group === "faq");
  const selectModes = isForm
    ? <Tabs className="admin-editor-mode" label="Lead form view" options={FORM_MODES} value={formMode} onChange={(id: FormMode) => { setFormMode(id); setActive(id === "fields" ? "form" : ""); setQ(""); }} />
    : <Tabs look="folder" label="Pages editor view" options={modes} value={currentMode} onChange={setMode} />;

  const body = (
      <SettingsContext.Provider value={{ get: (k) => editSettings[k] ?? HOME_SCHEMA.flatMap((x) => x.fields).find((f) => f.key === k)?.def ?? "", set: onSettingChange }}>
        <div className="admin-editor-stack a-editor-body" data-tone={tone}>
          <div className="admin-editor-controls">
            {isForm && selectModes}
            {!selectedForm && <TextInput icon={<Search size={16} />} aria-label="Find a page setting" placeholder={unified ? "Find a page setting…" : `Find in ${meta.label.toLowerCase()}…`} value={q} onChange={(e) => setQ(e.target.value)} clearable onClear={() => setQ("")} className="!h-9" />}
            {unified && <LaunchStrip editSettings={editSettings} onJump={jump} />}
            {!embedded && commands}
          </div>
          {showPreview && !query && <SafeArea name="The preview" resetKey={(current?.id || "")+JSON.stringify(editSettings).length}><SiteDraftPreview onPick={pickFromPreview} initialOpen={window.matchMedia("(min-width: 1160px)").matches} settings={editSettings} target={group === "faq" ? "faq" : isForm ? "form" : "page"} section={current?.id} navigation={navigationItems} title={isForm ? "Try the form" : "Preview"} /></SafeArea>}
          {selectedForm ? <SiteDraftPreview key="form-preview" target="form" settings={editSettings} initialOpen title="Preview & test lead form" /> : query ? <section className="admin-editor-panel" aria-label="Matching settings">
            <p className="admin-editor-muted" role="status">{hits.length} matching setting{hits.length === 1 ? "" : "s"}{hits.length > 20 ? " · showing first 20" : ""}</p>
            {hits.slice(0, 20).map(({ section, field }) => <button type="button" className="admin-editor-result" key={field.key} onClick={() => choose(field.key)}><span>{field.label}</span><span>{section.title}</span><ChevronRight size={15} aria-hidden /></button>)}
            {!hits.length && <p className="admin-editor-muted">Try a shorter or different search.</p>}
          </section> : <div className={sections.length > 1 ? "admin-editor-split" : "admin-editor-stack"}>
            {(sections.length > 1) && <nav className="admin-editor-rail" aria-label={`${meta.label} settings sections`}>
              <label className="admin-editor-picker admin-editor-section-mobile">Section
                <select value={current?.id ?? ""} onChange={(event) => selectSection(event.target.value)}>
                  {sections.map((section) => <option key={section.id} value={section.id}>{section.title}</option>)}
                </select>
              </label>
              <div className="admin-editor-section-desktop">
                {sections.map((section) => {
                  const show = HOME_SCHEMA.some((x) => x.fields.some((f) => f.key === `hp_show_${section.id}`)) ? `hp_show_${section.id}` : "";
                  const on = !show || (editSettings[show] ?? "true") === "true";
                  return <div key={section.id} className="a-section-row" data-off={!on || undefined}>
                    <button type="button" aria-current={current?.id === section.id ? "true" : undefined} onClick={() => selectSection(section.id)} data-tone={section.fields.every(f=>groupOf(section.id,f)==="design")?"design":tone}><span>{section.title.split(/[—(]/)[0].trim()}</span>{section.fields.some(f=>dirty.has(f.key)) && <i className="a-dirty" title="Unpublished change"/>}<ChevronRight size={14} aria-hidden /></button>
                    {show && <button type="button" className="a-section-eye" aria-pressed={on} title={on ? "Shown on the website" : "Hidden from the website"} aria-label={`${on ? "Hide" : "Show"} ${section.title}`} onClick={() => onSettingChange(show, String(!on))}>{on ? <Eye size={15} aria-hidden /> : <EyeOff size={15} aria-hidden />}</button>}
                  </div>;
                })}
              </div>
            </nav>}
            <div className="admin-editor-stack min-w-0 a-editor-detail">
              {unified && modes.length>1 && selectModes}
              {current && <SafeArea name="This section" resetKey={current.id+currentMode}><Slide id={current.id+currentMode} order={sections.indexOf(current) * 10 + modes.findIndex((m) => m.id === currentMode)} className="a-editor-slide"><SectionPanel key={current.id+currentMode} title={current.title} summary={current.summary} fields={visible} val={val} set={onSettingChange} focusKey={focusKey} /></Slide></SafeArea>}
              {current?.id==="form_routing" && <button type="button" className="a-publish-secondary" onClick={()=>jump("footer","contact_email")}>Studio email · {editSettings.contact_email || "studio@thechantingstudio.in"}</button>}
              {current?.id==="form_reply" && <details className="admin-editor-panel"><summary>Preview auto-reply with sample values</summary>
                <h3>{editSettings.hp_autoreply_subject || HOME_SCHEMA.flatMap(s=>s.fields).find(f=>f.key==="hp_autoreply_subject")?.def}</h3>
                <p className="whitespace-pre-wrap">{val(current.fields.find(f=>f.key==="hp_autoreply_body")!).replaceAll("{first_name}","Sam").replaceAll("{project_type}","Brand film").replaceAll("{reply_promise}",editSettings.hp_reply_promise||"")}</p>
              </details>}
              {group === "faq" && <p className="admin-editor-muted">Google can show these questions in search too.</p>}
            </div>
          </div>}
        </div>
      </SettingsContext.Provider>
  );

  if (embedded) return (
    <section className="admin-editor-panel a-embedded-panel">
      <button type="button" className="admin-editor-embedded" aria-expanded={!collapsed} onClick={() => setCollapsed((v) => !v)}>
        {collapsed ? <ChevronRight size={16} aria-hidden /> : <ChevronDown size={16} aria-hidden />}
        <span>{({ footer: "Footer, columns and legal links", ads: "Landing pages, tracking and cookies" } as Record<string, string>)[group] || "Layout, headings and movement"}</span>
      </button>
      {!collapsed && body}
    </section>
  );

  return (
    <div className="admin-editor-stack a-editor-layout">
      {body}
    </div>
  );
};

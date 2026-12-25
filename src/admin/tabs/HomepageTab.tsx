import { DraftContext } from "../editorContext";
import { FaqEditor } from "./FaqEditor";
import React, { useMemo, useState } from "react";
import { Field } from "../ui/Field";
import { TextInput, TextArea } from "../ui/TextInput";
import { MediaField } from "../ui/MediaField";
import { Select } from "../ui/Select";
import { Toggle } from "../ui/Toggle";
import { askConfirm } from "../../components/ConfirmDialog";
import { SiteDraftPreview } from "../ui/SiteDraftPreview";
import "./homepage-editor.css";
import { IconButton } from "../ui/IconButton";
import { Undo, Redo, ArrowUp, ArrowDown, Trash2, Plus, RotateCcw, Copy, Search, ChevronDown, ChevronRight, Ellipsis } from "lucide-react";
import { HOME_SCHEMA, PAGE_SECTIONS, ADMIN_GROUPS, ADVANCED_KEYS, groupOf, type AdminGroup, type HField, type ItemField } from "../../home/schema";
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
  mediaAssets?: MediaAsset[];
  workVideos?: { title: string; url: string; poster?: string }[];
  onOpenGroup?: (tab: string) => void;
}

type Opt = { value: string; label: string; meta?: string; previewUrl?: string };
const MediaOptionsContext = React.createContext<Opt[]>([]);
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

// ───────────────────────────────────────────── media + library picker

const MediaWithLibrary: React.FC<{ value: string; onChange: (v: string) => void; kind: "image" | "video" | "auto" }> = ({ value, onChange, kind }) => {
  const all = React.useContext(MediaOptionsContext);
  const opts = all.filter((o) => kind !== "image" && o.meta === "work");
  return (
    <div className="space-y-2">
      <MediaField value={value} onChange={onChange} type={kind} placeholder={kind === "video" ? "Paste a /api/media/… link or upload a video" : "Paste an image link or upload"} />
      {opts.length > 0 && (
        <Select
          value={opts.some((o) => o.value === value) ? value : ""}
          onChange={(v) => v && onChange(v)}
          options={[{ value: "", label: "Choose an existing Work video" }, ...opts.map((o) => ({ ...o, meta: "Project video" }))]}
          compact
        />
      )}
    </div>
  );
};

// ───────────────────────────────────────────── lists

const SectionRow: React.FC<{ id: string; label: string; i: number; n: number; onMove: (a: number, b: number) => void }> = ({ id, label, i, n, onMove }) => {
  const st = React.useContext(SettingsContext);
  const {dirty}=React.useContext(DraftContext);
  const on = (st.get(`hp_show_${id}`) || "true") === "true";
  return (
    <div id={"hp-field-hp_show_"+id} className={`flex items-center justify-between gap-3 px-4 py-1.5 bg-[var(--a-surface-1)] ${on ? "" : "opacity-60"}`}>
      <span className="text-admin-body text-[var(--a-text)] flex-1 min-w-0 truncate">
        <span className="font-mono text-[var(--a-text-3)] mr-3">{String(i + 1).padStart(2, "0")}</span>
        {label}
      </span>
      {dirty.has("hp_show_"+id) && <i className="a-dirty" title="Unpublished change"/>}
      <Toggle ariaLabel={"Show "+label} checked={on} onChange={(c) => st.set(`hp_show_${id}`, String(c))} />
      <RowBtns i={i} n={n} move={onMove} />
    </div>
  );
};

const ListEditor: React.FC<{ value: string[]; onChange: (v: string[]) => void; fixed?: { id: string; label: string }[] }> = ({ value, onChange, fixed }) => {
  if (fixed) {
    const ids = [...value.filter((id) => fixed.some((f) => f.id === id)), ...fixed.map((f) => f.id).filter((id) => !value.includes(id))];
    return (
      <div className="rounded-2xl border border-[var(--a-line)] divide-y divide-[var(--a-line)] overflow-hidden">
        {ids.map((id, i) => (
          <SectionRow key={id} id={id} label={fixed.find((f) => f.id === id)?.label || id} i={i} n={ids.length} onMove={(a, b) => onChange(move(ids, a, b))} />
        ))}
      </div>
    );
  }
  // Simple lists: one chip-input row per item, compact.
  return (
    <div className="space-y-1.5">
      {value.map((v, i) => (
        <div key={i} className="flex items-center gap-2">
          <TextInput value={v} onChange={(e) => onChange(value.map((x, j) => (j === i ? e.target.value : x)))} className="!h-11" />
          <RowBtns i={i} n={value.length} move={(a, b) => onChange(move(value, a, b))} remove={() => onChange(value.filter((_, j) => j !== i))} />
        </div>
      ))}
      <button type="button" onClick={() => onChange([...value, ""])} className="inline-flex items-center gap-1.5 text-admin-meta text-[var(--a-accent)] hover:underline cursor-pointer pt-1">
        <Plus className="w-3.5 h-3.5" /> Add
      </button>
    </div>
  );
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
    <div className="rounded-2xl border border-[var(--a-line)] divide-y divide-[var(--a-line)]">
      {value.map((row, i) => {
        const isOpen = open === i;
        const s = summary(row);
        return (
          <div key={i} className={isOpen ? "bg-[var(--a-surface-2)]" : "bg-[var(--a-surface-1)]"}>
            <div className="flex items-center gap-1 px-3 py-1 hover:bg-[var(--a-surface-2)]">
              <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : i)} className="flex items-center flex-1 min-w-0 gap-2 min-h-9 text-left">
              {isOpen ? <ChevronDown className="w-4 h-4 text-[var(--a-text-3)] shrink-0" /> : <ChevronRight className="w-4 h-4 text-[var(--a-text-3)] shrink-0" />}
              <span className="font-mono text-[0.75rem] text-[var(--a-text-3)] shrink-0">{String(i + 1).padStart(2, "0")}</span>
              <span className="min-w-0 flex-1 truncate text-admin-body text-[var(--a-text)]">
                {s.main.slice(0, 80)}
                {s.second && <span className="text-[var(--a-text-3)]"> · {s.second.slice(0, 60)}</span>}
              </span>
              </button>
              <RowBtns i={i} n={value.length} move={(a, b) => { onChange(move(value, a, b)); setOpen(null); }} remove={() => { onChange(value.filter((_, j) => j !== i)); setOpen(null); }} duplicate={() => onChange([...value.slice(0, i + 1), { ...row }, ...value.slice(i + 1)])} />
            </div>
            {isOpen && (
              <div className={`grid gap-3 px-4 pb-4 pt-1 ${item.length > 1 && item.every((f) => f.type !== "textarea" && f.type !== "media") ? "md:grid-cols-2" : ""}`}>
                {item.map((f) => (
                  <Field key={f.key} label={f.label}>
                    {f.type === "textarea" ? (
                      <TextArea value={row[f.key] || ""} onChange={(e) => set(i, f.key, e.target.value)} rows={3} />
                    ) : f.type === "select" ? (
                      <Select value={row[f.key] || ""} onChange={(v) => set(i, f.key, v)} options={f.options || []} compact />
                    ) : f.type === "media" ? (
                      <MediaWithLibrary value={row[f.key] || ""} onChange={(v) => set(i, f.key, v)} kind="auto" />
                    ) : f.type === "toggle" ? (
                      <Toggle checked={row[f.key] === "true"} onChange={(c) => set(i, f.key, String(c))} />
                    ) : (
                      <TextInput value={row[f.key] || ""} placeholder={f.placeholder} onChange={(e) => set(i, f.key, e.target.value)} className="!h-11" />
                    )}
                  </Field>
                ))}
              </div>
            )}
          </div>
        );
      })}
      <button type="button" onClick={() => { onChange([...value, { ...blank }]); setOpen(value.length); }} className="w-full flex items-center gap-1.5 px-4 py-2.5 text-admin-meta text-[var(--a-accent)] hover:bg-[var(--a-surface-2)] cursor-pointer">
        <Plus className="w-3.5 h-3.5" /> Add
      </button>
    </div>
  );
};

// ───────────────────────────────────────────── one field

const isEmpty = (f: HField, v: string) => !v.trim() || v === "[]" || (f.key === "hp_numbers" && parseJson<{ value: string }[]>(v, []).some((x) => !x.value));

const FieldEditor: React.FC<{ f: HField; value: string; set: (v: string) => void }> = ({ f, value, set }) => {
  const draft = React.useContext(DraftContext);
  const changed = draft.dirty.has(f.key);
  const label = (
    <span className="inline-flex flex-wrap items-center gap-2">
      {f.label}
      {f.todo && isEmpty(f, value) && <span className="w-1.5 h-1.5 rounded-full bg-[var(--a-warning)]" title="Needs your input" />}
      {changed && <i className="a-dirty" title="Unpublished change"/>}
      {f.review && <span className="text-[0.75rem] font-mono uppercase tracking-wider text-[var(--a-text-3)]">{changed ? "draft" : "published settings"}</span>}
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
      control = (
        <div className="flex items-center gap-2">
          <input type="color" aria-label={f.label} value={/^#[0-9a-f]{6}$/i.test(value) ? value : "#000000"} onChange={(e) => set(e.target.value.toUpperCase())} className="w-11 h-11 rounded-full border border-[var(--a-line)] bg-transparent cursor-pointer p-1 shrink-0" />
          <TextInput id={`hp-input-${f.key}`} value={value} onChange={(e) => set(e.target.value)} className="font-mono !h-11" />
        </div>
      );
      break;
    case "number":
      control = (
        <div className="flex items-center gap-3 h-11 px-4 rounded-full bg-[var(--a-surface-2)] border border-[var(--a-line)]">
          <input type="range" min={f.min} max={f.max} step={f.step} value={parseFloat(value) || 0} onChange={(e) => set(e.target.value)} className="flex-1 accent-[var(--a-accent)] cursor-pointer" aria-label={f.label} />
          <span className="font-mono text-admin-meta text-[var(--a-text)] min-w-[56px] text-right">
            {value}
            {f.unit}
          </span>
        </div>
      );
      break;
    case "select":
      control = <Select ariaLabel={f.label} value={value} onChange={set} options={f.options || []} compact />;
      break;
    case "media":
      control = <MediaWithLibrary value={value} onChange={set} kind={f.media || "auto"} />;
      break;
    case "list":
      control = <ListEditor value={parseJson<string[]>(value, [])} onChange={(v) => set(JSON.stringify(v))} fixed={f.key === "hp_section_order" ? PAGE_SECTIONS.map((s) => ({ id: s.id, label: s.label })) : undefined} />;
      break;
    case "items":
      control = f.key==="hp_faq" ? <FaqEditor value={value} set={set}/> : <ItemsEditor value={parseJson<Record<string, string>[]>(value, [])} item={f.item || []} onChange={(v) => set(JSON.stringify(v))} />;
      break;
    default:
      control = <TextInput id={`hp-input-${f.key}`} value={value} onChange={(e) => set(e.target.value)} className="!h-10" />;
  }
  const wide = ["textarea", "list", "items", "media"].includes(f.type);
  return (
    <div className={wide ? "md:col-span-2" : ""} id={`hp-field-${f.key}`}>
      <Field htmlFor={["text", "textarea", "color"].includes(f.type) ? `hp-input-${f.key}` : undefined} label={label as any} help={f.help} ai={
        (f.type==="text"||f.type==="textarea") && !/(?:url|href|link|target|phone|email|font|color|script|pixel|analytics|copyright|slug|code|legal|privacy)/i.test(f.key)
          ? {field:f.label,value,onApply:set,context:f.help||undefined,
             mode:/seo|_v_(?:brand|epic)_(?:title|desc)/i.test(f.key)?(/title/i.test(f.key)?"seo_title":"seo_description"):
               /alt/i.test(f.key)?"alt":/CTA|button/i.test(f.label)?"cta":/faq/i.test(f.key)?"faq":/form|autoreply/i.test(f.key)?"form":undefined}
          :undefined
      }>
        {control}
      </Field>
      {changed && (
        <button type="button" onClick={() => draft.reset(f.key)} className="mt-1 inline-flex items-center gap-1 text-[0.75rem] text-[var(--a-text-3)] hover:text-[var(--a-text)] cursor-pointer">
          <RotateCcw className="w-3 h-3" /> Reset
        </button>
      )}
    </div>
  );
};

// Homepage launch edits stay in the first view. Secondary hero copy and tuning
// remain available in More options and can still be opened by global search.
const HERO_PRIMARY = new Set(["hp_hero_eyebrow", "hp_hero_line1", "hp_hero_line2", "hp_statement", "hp_hero_media", "hp_hero_poster", "hp_hero_poster_mobile", "hp_hero_video_mp4", "hp_hero_video_mobile_mp4", "hp_hero_layout", "hp_hero_text_pos", "hp_hero_cta_pos"]);
const inAdvancedPanel = (f: HField, sectionTitle: string) =>
  ADVANCED_KEYS.has(f.key) || (sectionTitle.startsWith("Hero") && !HERO_PRIMARY.has(f.key));

// ───────────────────────────────────────────── panel for one schema section

const SectionPanel: React.FC<{ title: string; summary: string; fields: HField[]; val: (f: HField) => string; set: (k: string, v: string) => void; focusKey?: string; forceAll?: boolean }> = ({ title, summary, fields, val, set, focusKey, forceAll }) => {
  const [more, setMore] = useState(false);
  React.useEffect(() => { if (focusKey && fields.some(f=>f.key===focusKey && inAdvancedPanel(f,title))) setMore(true); }, [focusKey]);
  const visible = fields.filter((f) => !f.key.startsWith("hp_show_") || forceAll);
  const main = forceAll ? visible : visible.filter((f) => !inAdvancedPanel(f, title));
  const extra = forceAll ? [] : visible.filter((f) => inAdvancedPanel(f, title));
  return (
    <div className="admin-editor-panel">
      <div className="mb-4">
        <h3 className="text-admin-h3 font-semibold text-[var(--a-text)]">{title}</h3>
        {summary && <p className="text-admin-meta text-[var(--a-text-3)] mt-0.5">{summary}</p>}
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-x-5 gap-y-3">
        {main.map((f) => (
          <FieldEditor key={f.key} f={f} value={val(f)} set={(v) => set(f.key, v)} />
        ))}
      </div>
      {extra.length > 0 && (
        <div className="mt-4 pt-3 border-t border-[var(--a-line)]">
          <button type="button" onClick={() => setMore((m) => !m)} className="inline-flex items-center gap-1.5 text-admin-meta text-[var(--a-text-2)] hover:text-[var(--a-text)] cursor-pointer">
            {more ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            {more ? "Fewer options" : `More options (${extra.length})`}
          </button>
          {more && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-5 gap-y-3 mt-4">
              {extra.map((f) => (
                <FieldEditor key={f.key} f={f} value={val(f)} set={(v) => set(f.key, v)} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// ───────────────────────────────────────────── launch checklist (all groups)

export function launchTodos(editSettings: Record<string, string>) {
  const val = (f: HField) => (editSettings[f.key] === undefined || editSettings[f.key] === null ? f.def : String(editSettings[f.key]));
  const total = HOME_SCHEMA.flatMap((s) => s.fields.filter((f) => f.todo));
  const open = HOME_SCHEMA.flatMap((s) => s.fields.filter((f) => f.todo && isEmpty(f, val(f))).map((f) => ({ s, f, g: groupOf(s.id, f) })));
  return { total: total.length, open };
}

const LaunchStrip: React.FC<{ editSettings: Record<string, string>; onJump: (tab: string, key: string) => void }> = ({ editSettings, onJump }) => {
  const [open, setOpen] = useState(false);
  const { total, open: todo } = launchTodos(editSettings);
  if (!todo.length) return null;
  const done = total - todo.length;
  return (
    <div className="a-launch rounded-2xl border border-[var(--a-line)] bg-[var(--a-surface-1)]">
      <button type="button" onClick={() => setOpen((o) => !o)} className="w-full flex items-center gap-3 px-4 h-11 cursor-pointer text-left">
        <span className="w-1.5 h-1.5 rounded-full bg-[var(--a-warning)] shrink-0" />
        <span className="text-admin-meta text-[var(--a-text-2)] flex-1">
          Launch checklist · <span className="text-[var(--a-text)] font-medium">{todo.length} to fill</span>
        </span>
        <span className="hidden sm:block w-28 h-1 rounded-full bg-[var(--a-surface-3)] overflow-hidden">
          <span className="block h-full bg-[var(--a-accent)]" style={{ width: `${Math.round((done / Math.max(1, total)) * 100)}%` }} />
        </span>
        {open ? <ChevronDown className="w-4 h-4 text-[var(--a-text-3)]" /> : <ChevronRight className="w-4 h-4 text-[var(--a-text-3)]" />}
      </button>
      {open && (
        <div className="px-4 pb-3 grid sm:grid-cols-2 gap-x-6">
          {todo.map(({ f, g }) => {
            const grp = ADMIN_GROUPS.find((x) => x.id === g)!;
            return (
              <button key={f.key} type="button" onClick={() => onJump(grp.tab, f.key)} className="flex items-baseline gap-2 py-1.5 text-left text-admin-meta text-[var(--a-text-2)] hover:text-[var(--a-text)] cursor-pointer border-b border-[var(--a-line)]/60">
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
const PAGE_MODES: { id: PageMode; label: string }[] = [{ id: "text", label: "Text" }, { id: "media", label: "Media" }, { id: "design", label: "Design" }];
const FORM_MODES: { id: FormMode; label: string }[] = [{ id: "fields", label: "Fields" }, { id: "messages", label: "Messages" }, { id: "preview", label: "Preview & test" }];
const FORM_MESSAGES = new Set(["form_labels", "form_after", "form_reply", "form_contact"]);
const matches = (s: typeof HOME_SCHEMA[number], f: HField, query: string) =>
  `${f.label} ${f.key} ${f.help || ""} ${s.title}`.toLowerCase().includes(query);

export const HomepageTab: React.FC<HomepageTabProps> = ({ group, embedded, editSettings, onSettingChange, hasUnsaved, onUndo, onRedo, canUndo, canRedo, mediaAssets = [], workVideos = [], onOpenGroup, navigationItems, initialSection, focusFieldKey }) => {
  const {dirty} = React.useContext(DraftContext);
  const unified = group === "pages";
  const meta = unified ? { id: "pages", tab: "pages", label: "Pages", hint: "Homepage editor" } : ADMIN_GROUPS.find((g) => g.id === group)!;
  const val = (f: HField) => editSettings[f.key] == null ? f.def : String(editSettings[f.key]);
  const [q, setQ] = useState("");
  const [active, setActive] = useState<string>(unified ? "hero" : group==="form" ? "form_heading" : "");
  const [mode, setMode] = useState<PageMode>(initialSection ?? "text");

  const [formMode, setFormMode] = useState<FormMode>("fields");
  const [collapsed, setCollapsed] = useState(Boolean(embedded));
  const [focusKey, setFocusKey] = useState<string>();
  const isForm = group === "form";

  const mediaOptions = useMemo<Opt[]>(() => [
    ...workVideos.filter((w) => w.url).map((w) => ({ value: w.url, label: w.title, meta: "work", previewUrl: w.poster })),
    ...mediaAssets.filter((a) => a.url).map((a) => ({ value: a.url, label: a.name, meta: a.type === "video" ? "video" : "image", previewUrl: a.type === "image" ? a.url : undefined })),
  ], [mediaAssets, workVideos]);

  const pick = (key: string) => { const f = HOME_SCHEMA.flatMap((s) => s.fields).find((x) => x.key === key); return f ? val(f) : ""; };
  const supports = (id: string, f: HField) => {
    if (f.showIf && pick(f.showIf.key) !== f.showIf.is) return false;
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
  const choose = (key: string) => {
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

  const selectSection = (id: string) => { setActive(id); setMode("text"); setFocusKey(undefined); };
  const commands = (
    <div className="admin-editor-head-actions">
      <IconButton label="Undo draft edit" shortcut="⌘Z" disabled={!canUndo} onClick={onUndo}><Undo size={16} /></IconButton>
      <IconButton label="Redo draft edit" shortcut="⌘⇧Z" disabled={!canRedo} onClick={onRedo}><Redo size={16} /></IconButton>
      <a href="/" target="_blank" rel="noopener noreferrer">View live</a>
    </div>
  );
  const selectedForm = isForm && formMode === "preview";
  const showPreview = !embedded && (unified || group === "design" || group === "text" || group === "media" || group === "faq");
  const selectModes = <div className="admin-editor-mode" role="group" aria-label={isForm ? "Lead form view" : "Pages editor view"}>
    {unified && modes.map((item) => <button type="button" key={item.id} data-tone={item.id==="text"?"content":item.id} aria-pressed={currentMode === item.id} onClick={() => setMode(item.id)}>{item.label}</button>)}
    {isForm && FORM_MODES.map((item) => <button type="button" key={item.id} aria-pressed={formMode === item.id} onClick={() => { setFormMode(item.id); setActive(item.id==="fields"?"form_heading":""); setQ(""); }}>{item.label}</button>)}
  </div>;

  const body = (
    <MediaOptionsContext.Provider value={mediaOptions}>
      <SettingsContext.Provider value={{ get: (k) => editSettings[k] ?? HOME_SCHEMA.flatMap((x) => x.fields).find((f) => f.key === k)?.def ?? "", set: onSettingChange }}>
        <div className="admin-editor-stack a-editor-body" data-tone={tone}>
          <div className="admin-editor-controls">
            {isForm && selectModes}
            {!selectedForm && <TextInput icon={<Search size={16} />} aria-label="Find a page setting" placeholder={unified ? "Find a page setting…" : `Find in ${meta.label.toLowerCase()}…`} value={q} onChange={(e) => setQ(e.target.value)} clearable onClear={() => setQ("")} className="!h-9" />}
            {!embedded && commands}
          </div>
          {showPreview && !query && <SiteDraftPreview initialOpen={window.matchMedia("(min-width: 1160px)").matches} settings={editSettings} target={group === "faq" ? "faq" : "page"} section={current?.id} navigation={navigationItems} title={group === "faq" ? "Preview FAQ" : "Preview homepage draft"} />}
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
                {sections.map((section) => <button type="button" key={section.id} aria-current={current?.id === section.id ? "true" : undefined} onClick={() => selectSection(section.id)} data-tone={section.fields.every(f=>groupOf(section.id,f)==="design")?"design":tone}><span>{section.title.split(/[—(]/)[0].trim()}</span>{section.fields.some(f=>dirty.has(f.key)) && <i className="a-dirty" title="Unpublished change"/>}<ChevronRight size={14} aria-hidden /></button>)}
              </div>
            </nav>}
            <div className="admin-editor-stack min-w-0 a-editor-detail">
              {unified && modes.length>1 && selectModes}
              {current && <SectionPanel key={current.id+currentMode} title={current.title} summary={current.summary} fields={visible} val={val} set={onSettingChange} focusKey={focusKey} />}
              {current?.id==="form_routing" && <button type="button" className="a-publish-secondary" onClick={()=>jump("footer","contact_email")}>Studio email · {editSettings.contact_email || "studio@thechantingstudio.in"}</button>}
              {current?.id==="form_reply" && <details className="admin-editor-panel"><summary>Preview auto-reply with sample values</summary>
                <h3>{editSettings.hp_autoreply_subject || HOME_SCHEMA.flatMap(s=>s.fields).find(f=>f.key==="hp_autoreply_subject")?.def}</h3>
                <p className="whitespace-pre-wrap">{val(current.fields.find(f=>f.key==="hp_autoreply_body")!).replaceAll("{first_name}","Sam").replaceAll("{project_type}","Brand film").replaceAll("{reply_promise}",editSettings.hp_reply_promise||"")}</p>
              </details>}
              {group === "faq" && <p className="admin-editor-muted">Completed questions and answers update the website’s FAQ and its FAQPage structured data.</p>}
            </div>
          </div>}
        </div>
      </SettingsContext.Provider>
    </MediaOptionsContext.Provider>
  );

  if (embedded) return (
    <section className="admin-editor-panel a-embedded-panel">
      <button type="button" className="admin-editor-embedded" aria-expanded={!collapsed} onClick={() => setCollapsed((v) => !v)}>
        {collapsed ? <ChevronRight size={16} aria-hidden /> : <ChevronDown size={16} aria-hidden />}
        <span>{meta.label} · Page settings</span>
      </button>
      {!collapsed && body}
    </section>
  );

  return (
    <div className="admin-editor-stack a-editor-layout">
      {unified && <LaunchStrip editSettings={editSettings} onJump={jump} />}
      {body}
    </div>
  );
};

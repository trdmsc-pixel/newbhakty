import React, { useMemo, useState } from "react";
import { PageHeader } from "../shell/PageHeader";
import { Field } from "../ui/Field";
import { TextInput, TextArea } from "../ui/TextInput";
import { MediaField } from "../ui/MediaField";
import { Select } from "../ui/Select";
import { Toggle } from "../ui/Toggle";
import { Button } from "../ui/Button";
import { IconButton } from "../ui/IconButton";
import { Undo, Redo, Save, ExternalLink, ArrowUp, ArrowDown, Trash2, Plus, RotateCcw, Copy, Search, ChevronDown, ChevronRight } from "lucide-react";
import { HOME_SCHEMA, PAGE_SECTIONS, ADMIN_GROUPS, ADVANCED_KEYS, groupOf, type AdminGroup, type HField, type ItemField } from "../../home/schema";
import type { MediaAsset } from "../../context/SiteDataContext";

/**
 * Website settings editor (one sidebar item = one group).
 * Generated from src/home/schema.ts. Uses the admin's shared draft:
 * changes are local until "Publish changes".
 */
export interface HomepageTabProps {
  group: AdminGroup;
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
    {duplicate && (
      <button type="button" aria-label="Duplicate" onClick={duplicate} className={iconBtn}>
        <Copy className="w-4 h-4" />
      </button>
    )}
    {remove && (
      <button type="button" aria-label="Remove" onClick={remove} className={`${iconBtn} !text-[var(--a-danger-text)] hover:!bg-[var(--a-danger-bg)]`}>
        <Trash2 className="w-4 h-4" />
      </button>
    )}
  </div>
);

// ───────────────────────────────────────────── media + library picker

const MediaWithLibrary: React.FC<{ value: string; onChange: (v: string) => void; kind: "image" | "video" | "auto" }> = ({ value, onChange, kind }) => {
  const all = React.useContext(MediaOptionsContext);
  const opts = all.filter((o) => kind === "auto" || o.meta === kind || (kind === "video" && o.meta === "work"));
  return (
    <div className="space-y-2">
      <MediaField value={value} onChange={onChange} type={kind} placeholder={kind === "video" ? "Paste a /api/media/… link or upload a video" : "Paste an image link or upload"} />
      {opts.length > 0 && (
        <Select
          value={opts.some((o) => o.value === value) ? value : ""}
          onChange={(v) => v && onChange(v)}
          options={[{ value: "", label: "…or pick from media library / projects" }, ...opts.map((o) => ({ ...o, meta: o.meta === "work" ? "Project video" : o.meta === "video" ? "Video asset" : "Image asset" }))]}
          compact
        />
      )}
    </div>
  );
};

// ───────────────────────────────────────────── lists

const SectionRow: React.FC<{ id: string; label: string; i: number; n: number; onMove: (a: number, b: number) => void }> = ({ id, label, i, n, onMove }) => {
  const st = React.useContext(SettingsContext);
  const on = (st.get(`hp_show_${id}`) || "true") === "true";
  return (
    <div className={`flex items-center justify-between gap-3 px-4 py-1.5 bg-[var(--a-surface-1)] ${on ? "" : "opacity-60"}`}>
      <span className="text-admin-body text-[var(--a-text)] flex-1 min-w-0 truncate">
        <span className="font-mono text-[var(--a-text-3)] mr-3">{String(i + 1).padStart(2, "0")}</span>
        {label}
      </span>
      <Toggle checked={on} onChange={(c) => st.set(`hp_show_${id}`, String(c))} />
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
    const main = (row[item[0].key] || "").trim();
    const second = item[1] ? (row[item[1].key] || "").trim() : "";
    return { main: main || "Untitled", second };
  };
  return (
    <div className="rounded-2xl border border-[var(--a-line)] divide-y divide-[var(--a-line)] overflow-hidden">
      {value.map((row, i) => {
        const isOpen = open === i;
        const s = summary(row);
        return (
          <div key={i} className={isOpen ? "bg-[var(--a-surface-2)]" : "bg-[var(--a-surface-1)]"}>
            <div role="button" tabIndex={0} onClick={() => setOpen(isOpen ? null : i)} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setOpen(isOpen ? null : i)} className="flex items-center gap-3 px-4 py-2 cursor-pointer hover:bg-[var(--a-surface-2)]">
              {isOpen ? <ChevronDown className="w-4 h-4 text-[var(--a-text-3)] shrink-0" /> : <ChevronRight className="w-4 h-4 text-[var(--a-text-3)] shrink-0" />}
              <span className="font-mono text-[0.75rem] text-[var(--a-text-3)] shrink-0">{String(i + 1).padStart(2, "0")}</span>
              <span className="min-w-0 flex-1 truncate text-admin-body text-[var(--a-text)]">
                {s.main.slice(0, 80)}
                {s.second && <span className="text-[var(--a-text-3)]"> · {s.second.slice(0, 60)}</span>}
              </span>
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
  const changed = value !== f.def;
  const label = (
    <span className="inline-flex flex-wrap items-center gap-2">
      {f.label}
      {f.todo && isEmpty(f, value) && <span className="w-1.5 h-1.5 rounded-full bg-[var(--a-warning)]" title="Needs your input" />}
      {f.review && <span className="text-[0.75rem] font-mono uppercase tracking-wider text-[var(--a-text-3)]">draft</span>}
    </span>
  );
  let control: React.ReactNode;
  switch (f.type) {
    case "textarea":
      control = <TextArea value={value} onChange={(e) => set(e.target.value)} rows={3} />;
      break;
    case "toggle":
      control = <Toggle checked={value === "true"} onChange={(c) => set(String(c))} label={value === "true" ? "On" : "Off"} />;
      break;
    case "color":
      control = (
        <div className="flex items-center gap-2">
          <input type="color" aria-label={f.label} value={/^#[0-9a-f]{6}$/i.test(value) ? value : "#000000"} onChange={(e) => set(e.target.value.toUpperCase())} className="w-11 h-11 rounded-full border border-[var(--a-line)] bg-transparent cursor-pointer p-1 shrink-0" />
          <TextInput value={value} onChange={(e) => set(e.target.value)} className="font-mono !h-11" />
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
      control = <Select value={value} onChange={set} options={f.options || []} compact />;
      break;
    case "media":
      control = <MediaWithLibrary value={value} onChange={set} kind={f.media || "auto"} />;
      break;
    case "list":
      control = <ListEditor value={parseJson<string[]>(value, [])} onChange={(v) => set(JSON.stringify(v))} fixed={f.key === "hp_section_order" ? PAGE_SECTIONS.map((s) => ({ id: s.id, label: s.label })) : undefined} />;
      break;
    case "items":
      control = <ItemsEditor value={parseJson<Record<string, string>[]>(value, [])} item={f.item || []} onChange={(v) => set(JSON.stringify(v))} />;
      break;
    default:
      control = <TextInput value={value} onChange={(e) => set(e.target.value)} className="!h-11" />;
  }
  const wide = ["textarea", "list", "items", "media"].includes(f.type);
  return (
    <div className={wide ? "md:col-span-2" : ""} id={`hp-field-${f.key}`}>
      <Field label={label as any} help={f.help} ai={
        (f.type==="text"||f.type==="textarea") && !/(?:url|href|link|target|phone|email|font|color|script|pixel|analytics|copyright|slug|code|legal|privacy)/i.test(f.key)
          ? {field:f.label,value,onApply:set,context:f.help||undefined,
             mode:/seo|_v_(?:brand|epic)_(?:title|desc)/i.test(f.key)?(/title/i.test(f.key)?"seo_title":"seo_description"):
               /alt/i.test(f.key)?"alt":/CTA|button/i.test(f.label)?"cta":/faq/i.test(f.key)?"faq":/form|autoreply/i.test(f.key)?"form":undefined}
          :undefined
      }>
        {control}
      </Field>
      {changed && f.type !== "items" && f.type !== "list" && (
        <button type="button" onClick={() => set(f.def)} className="mt-1 inline-flex items-center gap-1 text-[0.75rem] text-[var(--a-text-3)] hover:text-[var(--a-text)] cursor-pointer">
          <RotateCcw className="w-3 h-3" /> Reset
        </button>
      )}
    </div>
  );
};

// ───────────────────────────────────────────── panel for one schema section

const SectionPanel: React.FC<{ title: string; summary: string; fields: HField[]; val: (f: HField) => string; set: (k: string, v: string) => void; forceAll?: boolean }> = ({ title, summary, fields, val, set, forceAll }) => {
  const [more, setMore] = useState(false);
  const visible = fields.filter((f) => !f.key.startsWith("hp_show_") || forceAll);
  const main = forceAll ? visible : visible.filter((f) => !ADVANCED_KEYS.has(f.key));
  const extra = forceAll ? [] : visible.filter((f) => ADVANCED_KEYS.has(f.key));
  return (
    <div className="rounded-[1.5rem] bg-[var(--a-surface-1)] border border-[var(--a-line)] p-5 sm:p-6">
      <div className="mb-5">
        <h3 className="text-admin-h3 font-semibold text-[var(--a-text)]">{title}</h3>
        {summary && <p className="text-admin-meta text-[var(--a-text-3)] mt-0.5">{summary}</p>}
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-8">
        {main.map((f) => (
          <FieldEditor key={f.key} f={f} value={val(f)} set={(v) => set(f.key, v)} />
        ))}
      </div>
      {extra.length > 0 && (
        <div className="mt-5 pt-4 border-t border-[var(--a-line)]">
          <button type="button" onClick={() => setMore((m) => !m)} className="inline-flex items-center gap-1.5 text-admin-meta text-[var(--a-text-2)] hover:text-[var(--a-text)] cursor-pointer">
            {more ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            {more ? "Fewer options" : `More options (${extra.length})`}
          </button>
          {more && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-8 mt-4">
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
    <div className="rounded-2xl border border-[var(--a-line)] bg-[var(--a-surface-1)]">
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

export const HomepageTab: React.FC<HomepageTabProps> = ({ group, embedded, editSettings, onSettingChange, onSave, isSaving, hasUnsaved, onUndo, onRedo, canUndo, canRedo, mediaAssets = [], workVideos = [], onOpenGroup }) => {
  const meta = ADMIN_GROUPS.find((g) => g.id === group)!;
  const val = (f: HField) => (editSettings[f.key] === undefined || editSettings[f.key] === null ? f.def : String(editSettings[f.key]));
  const [q, setQ] = useState("");
  const [active, setActive] = useState<string>("");
  const [collapsed, setCollapsed] = useState(false);
  const mediaOptions = useMemo<Opt[]>(
    () => [
      ...workVideos.filter((w) => w.url).map((w) => ({ value: w.url, label: w.title, meta: "work", previewUrl: w.poster })),
      ...mediaAssets.filter((a) => a.url).map((a) => ({ value: a.url, label: a.name, meta: a.type === "video" ? "video" : "image", previewUrl: a.type === "image" ? a.url : undefined })),
    ],
    [mediaAssets, workVideos]
  );

  const query = q.trim().toLowerCase();
  const sections = HOME_SCHEMA.map((s) => ({
    ...s,
    fields: s.fields.filter((f) => (query ? `${f.label} ${f.key} ${f.help || ""} ${s.title}`.toLowerCase().includes(query) : groupOf(s.id, f) === group)),
  })).filter((s) => s.fields.length);
  const current = query ? null : sections.find((s) => s.id === active) || sections[0];

  // Jump from the checklist: open the tab, then scroll to the field.
  const pending = React.useRef<string | null>(null);
  React.useEffect(() => {
    try {
      const key = sessionStorage.getItem("tcs_admin_jump");
      if (!key) return;
      sessionStorage.removeItem("tcs_admin_jump");
      const sec = HOME_SCHEMA.find((s) => s.fields.some((f) => f.key === key && groupOf(s.id, f) === group));
      if (sec) {
        setActive(sec.id);
        pending.current = key;
      }
    } catch {
      /* ignore */
    }
  }, [group]);
  React.useEffect(() => {
    if (!pending.current) return;
    const key = pending.current;
    pending.current = null;
    setTimeout(() => {
      const el = document.getElementById(`hp-field-${key}`);
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
      el?.animate?.([{ backgroundColor: "rgba(255,170,0,.18)" }, { backgroundColor: "transparent" }], { duration: 1600 });
    }, 120);
  });
  const jump = (tab: string, key: string) => {
    try {
      sessionStorage.setItem("tcs_admin_jump", key);
    } catch {
      /* ignore */
    }
    if (tab === meta.tab) {
      const sec = HOME_SCHEMA.find((s) => s.fields.some((f) => f.key === key));
      if (sec) setActive(sec.id);
      pending.current = key;
      setQ("");
    } else onOpenGroup?.(tab);
  };

  const strip = sections.length > 1 && !query && (
    <div className="flex items-center gap-1 overflow-x-auto p-1 rounded-full bg-[var(--a-surface-1)] border border-[var(--a-line)]" role="tablist" aria-label={`${meta.label} sections`}>
      {sections.map((s) => (
        <button
          key={s.id}
          type="button"
          role="tab"
          aria-selected={current?.id === s.id}
          onClick={() => setActive(s.id)}
          className={`shrink-0 px-4 h-9 rounded-full text-admin-meta font-medium whitespace-nowrap transition-colors cursor-pointer ${
            current?.id === s.id ? "bg-[var(--a-text)] text-[var(--a-surface-1)]" : "text-[var(--a-text-2)] hover:text-[var(--a-text)] hover:bg-[var(--a-surface-2)]"
          }`}
        >
          {s.title.split(/[—(]/)[0].trim()}
        </button>
      ))}
    </div>
  );

  const search = (
    <div className="w-full sm:w-60 shrink-0">
      <TextInput icon={<Search className="w-4 h-4" />} placeholder="Find any setting…" value={q} onChange={(e) => setQ(e.target.value)} clearable onClear={() => setQ("")} className="!h-11" />
    </div>
  );

  const publishBar = (
    <div className="flex items-center gap-2">
      <IconButton label="Undo edit" shortcut="⌘Z" disabled={!canUndo} onClick={onUndo}>
        <Undo className="w-5 h-5" />
      </IconButton>
      <IconButton label="Redo edit" shortcut="⌘⇧Z" disabled={!canRedo} onClick={onRedo}>
        <Redo className="w-5 h-5" />
      </IconButton>
      {!embedded && (
        <Button variant="secondary" icon={<ExternalLink className="w-4 h-4" />} onClick={() => window.open("/", "_blank", "noopener")}>
          View live
        </Button>
      )}
      <Button variant="accent" loading={isSaving} onClick={onSave} icon={<Save className="w-4 h-4" />} size={embedded ? "sm" : "md"}>
        {isSaving ? "Publishing..." : "Publish changes"}
      </Button>
    </div>
  );

  const body = (
    <MediaOptionsContext.Provider value={mediaOptions}>
      <SettingsContext.Provider value={{ get: (k) => (editSettings[k] === undefined || editSettings[k] === null ? HOME_SCHEMA.flatMap((x) => x.fields).find((f) => f.key === k)?.def ?? "" : String(editSettings[k])), set: onSettingChange }}>
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="min-w-0 flex-1">{strip}</div>
          {search}
        </div>
        {query ? (
          sections.length ? (
            sections.map((s) => <SectionPanel key={s.id} title={s.title} summary={s.summary} fields={s.fields} val={val} set={onSettingChange} forceAll />)
          ) : (
            <p className="text-admin-meta text-[var(--a-text-3)] px-1">No setting matches “{q}”.</p>
          )
        ) : current ? (
          <SectionPanel key={current.id} title={current.title} summary={current.summary} fields={current.fields} val={val} set={onSettingChange} />
        ) : null}
      </div>
      </SettingsContext.Provider>
    </MediaOptionsContext.Provider>
  );

  if (embedded) {
    return (
      <div className="rounded-[1.75rem] border border-[var(--a-line)] bg-[var(--a-surface-2)]/40 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button type="button" onClick={() => setCollapsed((c) => !c)} className="inline-flex items-center gap-2 cursor-pointer">
            {collapsed ? <ChevronRight className="w-4 h-4 text-[var(--a-text-3)]" /> : <ChevronDown className="w-4 h-4 text-[var(--a-text-3)]" />}
            <span className="text-admin-h3 font-semibold text-[var(--a-text)]">{meta.label} — page settings</span>
            {hasUnsaved && <span className="text-[0.75rem] text-[var(--a-warning)]">unpublished</span>}
          </button>
          {!collapsed && publishBar}
        </div>
        {!collapsed && body}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader eyebrow={`WEBSITE · ${meta.hint.toUpperCase()}`} title={meta.label} hasUnsavedChanges={hasUnsaved} actions={publishBar} />
      <LaunchStrip editSettings={editSettings} onJump={jump} />
      {body}
    </div>
  );
};


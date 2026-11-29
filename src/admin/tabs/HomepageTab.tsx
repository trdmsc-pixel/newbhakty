import React, { useMemo, useState } from "react";
import { PageHeader } from "../shell/PageHeader";
import { Panel } from "../ui/Panel";
import { SegmentedPills } from "../ui/SegmentedPills";
import { SectionAccordion } from "../ui/SectionAccordion";
import { Field } from "../ui/Field";
import { TextInput, TextArea } from "../ui/TextInput";
import { MediaField } from "../ui/MediaField";
import { Select } from "../ui/Select";
import { Toggle } from "../ui/Toggle";
import { Button } from "../ui/Button";
import { IconButton } from "../ui/IconButton";
import { Undo, Redo, Save, ExternalLink, ArrowUp, ArrowDown, Trash2, Plus, RotateCcw, Copy, Search } from "lucide-react";
import { HOME_SCHEMA, PAGE_SECTIONS, ADMIN_GROUPS, groupOf, type AdminGroup, type HField, type ItemField } from "../../home/schema";
import type { MediaAsset } from "../../context/SiteDataContext";

/** Media library options shared by every video / image field. */
const MediaOptionsContext = React.createContext<{ value: string; label: string; meta?: string; previewUrl?: string }[]>([]);

/**
 * Homepage tab — edits every value the homepage reads (src/home/schema.ts).
 * Uses the admin's shared draft: changes are local until "Publish changes".
 */
export interface HomepageTabProps {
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
}

const parseJson = <T,>(v: string, fallback: T): T => {
  try {
    const x = JSON.parse(v);
    return (x ?? fallback) as T;
  } catch {
    return fallback;
  }
};

const Badge: React.FC<{ tone: "todo" | "review" | "changed"; children: React.ReactNode }> = ({ tone, children }) => (
  <span
    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono uppercase tracking-wider border ${
      tone === "todo"
        ? "bg-[var(--a-warn-bg)] text-[var(--a-warn-text)] border-[var(--a-warning)]/30"
        : tone === "review"
          ? "bg-[var(--a-info-bg)] text-[var(--a-info-text)] border-[var(--a-blue)]/30"
          : "bg-[var(--a-accent-soft)] text-[var(--a-text-2)] border-[var(--a-accent)]/30"
    }`}
  >
    {children}
  </span>
);

const RowBtns: React.FC<{ i: number; n: number; move: (from: number, to: number) => void; remove?: () => void; duplicate?: () => void }> = ({ i, n, move, remove, duplicate }) => (
  <div className="flex items-center gap-1 shrink-0">
    <button type="button" aria-label="Move up" disabled={i === 0} onClick={() => move(i, i - 1)} className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--a-text-2)] hover:bg-[var(--a-surface-3)] disabled:opacity-30 cursor-pointer">
      <ArrowUp className="w-4 h-4" />
    </button>
    <button type="button" aria-label="Move down" disabled={i === n - 1} onClick={() => move(i, i + 1)} className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--a-text-2)] hover:bg-[var(--a-surface-3)] disabled:opacity-30 cursor-pointer">
      <ArrowDown className="w-4 h-4" />
    </button>
    {duplicate && (
      <button type="button" aria-label="Duplicate" onClick={duplicate} className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--a-text-2)] hover:bg-[var(--a-surface-3)] cursor-pointer">
        <Copy className="w-4 h-4" />
      </button>
    )}
    {remove && (
      <button type="button" aria-label="Remove" onClick={remove} className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--a-danger-text)] hover:bg-[var(--a-danger-bg)] cursor-pointer">
        <Trash2 className="w-4 h-4" />
      </button>
    )}
  </div>
);

const move = <T,>(arr: T[], from: number, to: number) => {
  const next = [...arr];
  const [x] = next.splice(from, 1);
  next.splice(to, 0, x);
  return next;
};

// ───────────────────────────────────────────── list of strings

const ListEditor: React.FC<{ value: string[]; onChange: (v: string[]) => void; fixed?: { id: string; label: string }[] }> = ({ value, onChange, fixed }) => {
  if (fixed) {
    // Section order: only re-ordering, every section always present once.
    const ids = [...value.filter((id) => fixed.some((f) => f.id === id)), ...fixed.map((f) => f.id).filter((id) => !value.includes(id))];
    return (
      <div className="space-y-2">
        {ids.map((id, i) => (
          <div key={id} className="flex items-center justify-between gap-3 px-4 py-2 rounded-2xl bg-[var(--a-surface-2)] border border-[var(--a-line)]">
            <span className="text-admin-body text-[var(--a-text)]">
              <span className="font-mono text-[var(--a-text-3)] mr-3">{String(i + 1).padStart(2, "0")}</span>
              {fixed.find((f) => f.id === id)?.label || id}
            </span>
            <RowBtns i={i} n={ids.length} move={(a, b) => onChange(move(ids, a, b))} />
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="space-y-2">
      {value.map((v, i) => (
        <div key={i} className="flex items-center gap-2">
          <TextInput value={v} onChange={(e) => onChange(value.map((x, j) => (j === i ? e.target.value : x)))} />
          <RowBtns i={i} n={value.length} move={(a, b) => onChange(move(value, a, b))} remove={() => onChange(value.filter((_, j) => j !== i))} />
        </div>
      ))}
      <Button size="sm" variant="secondary" icon={<Plus className="w-4 h-4" />} onClick={() => onChange([...value, ""])}>
        Add item
      </Button>
    </div>
  );
};

// ───────────────────────────────────────────── repeatable items

const ItemsEditor: React.FC<{ value: Record<string, string>[]; item: ItemField[]; onChange: (v: Record<string, string>[]) => void }> = ({ value, item, onChange }) => {
  const set = (i: number, k: string, v: string) => onChange(value.map((row, j) => (j === i ? { ...row, [k]: v } : row)));
  const blank = Object.fromEntries(item.map((f) => [f.key, f.options?.[0]?.value || ""]));
  return (
    <div className="space-y-3">
      {value.map((row, i) => (
        <div key={i} className="p-4 rounded-[1.25rem] bg-[var(--a-surface-2)] border border-[var(--a-line)] space-y-3">
          <div className="flex items-center justify-between gap-3">
            <span className="font-mono text-admin-eyebrow text-[var(--a-text-3)]">
              {String(i + 1).padStart(2, "0")} · {(row[item[0].key] || "").slice(0, 60) || "Untitled"}
            </span>
            <RowBtns i={i} n={value.length} move={(a, b) => onChange(move(value, a, b))} remove={() => onChange(value.filter((_, j) => j !== i))} duplicate={() => onChange([...value.slice(0, i + 1), { ...row }, ...value.slice(i + 1)])} />
          </div>
          <div className={`grid gap-3 ${item.length > 1 && item.every((f) => f.type !== "textarea") ? "md:grid-cols-2" : ""}`}>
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
                  <TextInput value={row[f.key] || ""} placeholder={f.placeholder} onChange={(e) => set(i, f.key, e.target.value)} />
                )}
              </Field>
            ))}
          </div>
        </div>
      ))}
      <Button size="sm" variant="secondary" icon={<Plus className="w-4 h-4" />} onClick={() => onChange([...value, { ...blank }])}>
        Add
      </Button>
    </div>
  );
};

// ───────────────────────────────────────────── media field + library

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
          options={[{ value: "", label: "…or choose from your media library / projects" }, ...opts.map((o) => ({ ...o, meta: o.meta === "work" ? "Project video" : o.meta === "video" ? "Video asset" : "Image asset" }))]}
          compact
        />
      )}
    </div>
  );
};

// ───────────────────────────────────────────── one field

const FieldEditor: React.FC<{ f: HField; value: string; set: (v: string) => void }> = ({ f, value, set }) => {
  const changed = value !== f.def;
  const empty = !value.trim() || value === "[]";
  const label = (
    <span className="inline-flex flex-wrap items-center gap-2">
      {f.label}
      {f.todo && empty && <Badge tone="todo">Needs Shyam</Badge>}
      {f.review && <Badge tone="review">Draft — review</Badge>}
      {changed && <Badge tone="changed">Edited</Badge>}
    </span>
  );
  let control: React.ReactNode;
  switch (f.type) {
    case "textarea":
      control = <TextArea value={value} onChange={(e) => set(e.target.value)} rows={4} />;
      break;
    case "toggle":
      control = <Toggle checked={value === "true"} onChange={(c) => set(String(c))} label={value === "true" ? "On" : "Off"} />;
      break;
    case "color":
      control = (
        <div className="flex items-center gap-3">
          <input type="color" aria-label={f.label} value={/^#[0-9a-f]{6}$/i.test(value) ? value : "#000000"} onChange={(e) => set(e.target.value.toUpperCase())} className="w-12 h-12 rounded-full border border-[var(--a-line)] bg-transparent cursor-pointer p-1" />
          <TextInput value={value} onChange={(e) => set(e.target.value)} className="font-mono" />
        </div>
      );
      break;
    case "number":
      control = (
        <div className="flex items-center gap-4 p-3 rounded-[1.25rem] bg-[var(--a-surface-2)] border border-[var(--a-line)]">
          <input type="range" min={f.min} max={f.max} step={f.step} value={parseFloat(value) || 0} onChange={(e) => set(e.target.value)} className="flex-1 accent-[#FF6A1F] cursor-pointer" aria-label={f.label} />
          <span className="font-mono font-bold text-[var(--a-accent)] bg-[var(--a-accent-soft)] border border-[var(--a-accent)]/30 px-3 py-1 rounded-full text-admin-meta min-w-[72px] text-center">
            {value}
            {f.unit}
          </span>
        </div>
      );
      break;
    case "select":
      control = <Select value={value} onChange={set} options={f.options || []} />;
      break;
    case "media":
      control = <MediaWithLibrary value={value} onChange={set} kind={f.media || "auto"} />;
      break;
    case "list":
      control = (
        <ListEditor
          value={parseJson<string[]>(value, [])}
          onChange={(v) => set(JSON.stringify(v))}
          fixed={f.key === "hp_section_order" ? PAGE_SECTIONS.map((s) => ({ id: s.id, label: s.label })) : undefined}
        />
      );
      break;
    case "items":
      control = <ItemsEditor value={parseJson<Record<string, string>[]>(value, [])} item={f.item || []} onChange={(v) => set(JSON.stringify(v))} />;
      break;
    default:
      control = <TextInput value={value} onChange={(e) => set(e.target.value)} />;
  }
  const wide = ["textarea", "list", "items", "media"].includes(f.type) || f.key === "hp_section_order";
  return (
    <div className={wide ? "md:col-span-2" : ""} id={`hp-field-${f.key}`}>
      <Field label={label as any} help={f.help}>
        {control}
      </Field>
      {changed && (
        <button type="button" onClick={() => set(f.def)} className="mt-1.5 inline-flex items-center gap-1 text-admin-meta text-[var(--a-text-3)] hover:text-[var(--a-text)] cursor-pointer">
          <RotateCcw className="w-3 h-3" /> Reset to default
        </button>
      )}
    </div>
  );
};

// ───────────────────────────────────────────── tab

export const HomepageTab: React.FC<HomepageTabProps> = ({ editSettings, onSettingChange, onSave, isSaving, hasUnsaved, onUndo, onRedo, canUndo, canRedo, mediaAssets = [], workVideos = [] }) => {
  const [group, setGroup] = useState<AdminGroup>(() => {
    try {
      return (localStorage.getItem("tcs_hp_group") as AdminGroup) || "design";
    } catch {
      return "design";
    }
  });
  const pickGroup = (g: AdminGroup) => {
    setGroup(g);
    try {
      localStorage.setItem("tcs_hp_group", g);
    } catch {
      /* ignore */
    }
  };
  const [open, setOpen] = useState<string[]>(HOME_SCHEMA.map((s) => s.id));
  const [active, setActive] = useState("hero");
  const mediaOptions = useMemo(
    () => [
      ...workVideos.filter((w) => w.url).map((w) => ({ value: w.url, label: w.title, meta: "work", previewUrl: w.poster })),
      ...mediaAssets.filter((a) => a.url).map((a) => ({ value: a.url, label: a.name, meta: a.type === "video" ? "video" : "image", previewUrl: a.type === "image" ? a.url : undefined })),
    ],
    [mediaAssets, workVideos]
  );
  const [q, setQ] = useState("");
  const val = (f: HField) => (editSettings[f.key] === undefined || editSettings[f.key] === null ? f.def : String(editSettings[f.key]));

  const todos = useMemo(
    () => HOME_SCHEMA.flatMap((s) => s.fields.filter((f) => f.todo && (!val(f).trim() || val(f) === "[]" || (f.key === "hp_numbers" && parseJson<{ value: string }[]>(val(f), []).some((x) => !x.value))) ).map((f) => ({ s, f }))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editSettings]
  );

  const query = q.trim().toLowerCase();
  const sections = HOME_SCHEMA.map((s) => ({
    ...s,
    fields: s.fields.filter((f) => (query ? `${f.label} ${f.key} ${f.help || ""} ${s.title}`.toLowerCase().includes(query) : groupOf(s.id, f) === group)),
  })).filter((s) => s.fields.length);
  const groupCount = (g: AdminGroup) => HOME_SCHEMA.reduce((n, s) => n + s.fields.filter((f) => groupOf(s.id, f) === g).length, 0);

  const jump = (id: string, fieldKey?: string) => {
    if (fieldKey) {
      const sec = HOME_SCHEMA.find((s) => s.id === id);
      const f = sec?.fields.find((x) => x.key === fieldKey);
      if (sec && f) pickGroup(groupOf(sec.id, f));
    }
    setActive(id);
    setOpen((p) => (p.includes(id) ? p : [...p, id]));
    setTimeout(() => document.getElementById(fieldKey ? `hp-field-${fieldKey}` : `hp-sec-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 80);
  };

  return (
    <div className="space-y-10">
      <PageHeader
        eyebrow="WEBSITE · HOMEPAGE V2"
        title="Homepage"
        hasUnsavedChanges={hasUnsaved}
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            <IconButton label="Undo edit" shortcut="⌘Z" disabled={!canUndo} onClick={onUndo}>
              <Undo className="w-5 h-5" />
            </IconButton>
            <IconButton label="Redo edit" shortcut="⌘⇧Z" disabled={!canRedo} onClick={onRedo}>
              <Redo className="w-5 h-5" />
            </IconButton>
            <Button variant="secondary" icon={<ExternalLink className="w-4 h-4" />} onClick={() => window.open("/", "_blank", "noopener")}>
              View live
            </Button>
            <Button variant="accent" loading={isSaving} onClick={onSave} icon={<Save className="w-4 h-4" />}>
              {isSaving ? "Publishing..." : "Publish changes"}
            </Button>
          </div>
        }
      />

      <Panel eyebrow="BEFORE LAUNCH" title={todos.length ? `${todos.length} placeholder${todos.length === 1 ? "" : "s"} still need you` : "Every placeholder is filled"}>
        <div className="flex flex-wrap gap-2 pt-2">
          {todos.map(({ s, f }) => (
            <button key={f.key} type="button" onClick={() => jump(s.id, f.key)} className="px-3 py-1.5 rounded-full text-admin-meta bg-[var(--a-warn-bg)] text-[var(--a-warn-text)] border border-[var(--a-warning)]/30 hover:brightness-95 cursor-pointer">
              {s.title} → {f.label}
            </button>
          ))}
          {!todos.length && <span className="text-admin-meta text-[var(--a-text-3)]">Nice. Sections with real-data requirements (numbers, testimonials) now show automatically.</span>}
        </div>
        <div className="flex flex-wrap gap-2 pt-4">
          {[
            ["Homepage", "/"],
            ["Brand ad landing", "/brand-films"],
            ["Epic ad landing", "/epic-cinema"],
            ["Thank-you page", "/thank-you"],
          ].map(([l, u]) => (
            <a key={u} href={u} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-admin-meta border border-[var(--a-line)] text-[var(--a-text-2)] hover:text-[var(--a-text)] hover:border-[var(--a-line-strong)]">
              {l} <span className="font-mono text-[var(--a-text-3)]">{u}</span> <ExternalLink className="w-3 h-3" />
            </a>
          ))}
        </div>
      </Panel>

      <MediaOptionsContext.Provider value={mediaOptions}>
      <div className="grid grid-cols-1 xl:grid-cols-[230px_minmax(0,1fr)] gap-6 items-start">
        <nav aria-label="Homepage settings groups" className="xl:sticky xl:top-24 flex xl:flex-col gap-1.5 overflow-x-auto p-2 rounded-[1.5rem] bg-[var(--a-surface-1)] border border-[var(--a-line)]">
          {ADMIN_GROUPS.map((g) => (
            <button
              key={g.id}
              type="button"
              onClick={() => { pickGroup(g.id); setQ(""); }}
              title={g.hint}
              className={`shrink-0 text-left px-4 py-2.5 rounded-2xl transition-colors cursor-pointer ${
                group === g.id && !query ? "bg-[var(--a-accent)] text-white" : "text-[var(--a-text-2)] hover:bg-[var(--a-surface-2)] hover:text-[var(--a-text)]"
              }`}
            >
              <span className="block text-admin-body font-medium whitespace-nowrap">{g.label}</span>
              <span className={`hidden xl:block text-[11px] leading-snug mt-0.5 ${group === g.id && !query ? "text-white/75" : "text-[var(--a-text-3)]"}`}>
                {groupCount(g.id)} settings
              </span>
            </button>
          ))}
        </nav>
      <div className="relative pt-6 min-w-0">
        {sections.length > 1 && <SegmentedPills options={sections.map((s) => ({ id: s.id, label: s.title.split(/[—&(]/)[0].trim() }))} activeId={active} onChange={(id) => jump(id)} variant="floating" />}
        <Panel
          eyebrow={query ? "SEARCH RESULTS" : (ADMIN_GROUPS.find((g) => g.id === group)?.hint || "").toUpperCase()}
          title={query ? `Fields matching “${q}”` : ADMIN_GROUPS.find((g) => g.id === group)?.label || "Homepage"}
          actions={
            <div className="flex items-center gap-2">
              <div className="w-56 hidden sm:block">
                <TextInput icon={<Search className="w-4 h-4" />} placeholder="Find a field…" value={q} onChange={(e) => setQ(e.target.value)} clearable onClear={() => setQ("")} />
              </div>
              <Button size="sm" variant="secondary" onClick={() => setOpen((p) => (sections.every((x) => p.includes(x.id)) ? p.filter((id) => !sections.some((x) => x.id === id)) : [...new Set([...p, ...sections.map((x) => x.id)])]))}>
                {sections.every((x) => open.includes(x.id)) ? "Collapse all" : "Expand all"}
              </Button>
            </div>
          }
        >
          <div className="space-y-6 pt-2">
            {sections.map((s, idx) => (
              <div id={`hp-sec-${s.id}`} key={s.id}>
                <SectionAccordion
                  id={s.id}
                  number={String(idx).padStart(2, "0")}
                  title={s.title}
                  summary={s.summary}
                  isOpen={!!query || open.includes(s.id)}
                  onToggle={() => setOpen((p) => (p.includes(s.id) ? p.filter((x) => x !== s.id) : [...p, s.id]))}
                >
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    {s.fields.map((f) => (
                      <FieldEditor key={f.key} f={f} value={val(f)} set={(v) => onSettingChange(f.key, v)} />
                    ))}
                  </div>
                </SectionAccordion>
              </div>
            ))}
            {!sections.length && <p className="text-admin-meta text-[var(--a-text-3)]">No field matches “{q}”.</p>}
          </div>
        </Panel>
      </div>
      </div>
      </MediaOptionsContext.Provider>
    </div>
  );
};

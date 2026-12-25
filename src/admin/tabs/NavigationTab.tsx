import React, { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Ellipsis, Eye, EyeOff, Plus } from "lucide-react";
import { PageHeader } from "../shell/PageHeader";
import { Button } from "../ui/Button";
import { Field } from "../ui/Field";
import { TextInput } from "../ui/TextInput";
import { LinkField } from "../ui/LinkField";
import { DragList } from "../ui/smart";
import { Toggle } from "../ui/Toggle";
import { SiteDraftPreview } from "../ui/SiteDraftPreview";
import type { NavigationMenuItem } from "../../context/SiteDataContext";
import "./content-collection.css";

export interface NavigationTabProps {
  navItems: NavigationMenuItem[];
  settings?: Record<string, string>;
  settingsPanel?: React.ReactNode;
  onAddItem: (item: Partial<NavigationMenuItem>) => Promise<any>;
  onUpdateItem: (id: string, updates: Partial<NavigationMenuItem>) => Promise<any>;
  onDeleteItem: (id: string) => Promise<boolean>;
  onReorder: (newOrder: NavigationMenuItem[]) => Promise<any>;
}

const blank = { label: "", target_url: "", is_visible: true };
const validTarget = (text: string) => /^(?:#\S+|\/(?!\/)[^\s]*|https?:\/\/[^\s]+|mailto:[^\s]+|tel:[+0-9()-]+)$/i.test(text);

export const NavigationTab: React.FC<NavigationTabProps> = ({
  navItems, settings = {}, settingsPanel, onAddItem, onUpdateItem, onDeleteItem, onReorder,
}) => {
  const items = useMemo(() => [...navItems].sort((a, b) => a.display_order - b.display_order), [navItems]);
  const [id, setId] = useState<string | null>(null);
  const [newItem, setNewItem] = useState(false);
  const [edit, setEdit] = useState(blank);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const selected = newItem ? null : items.find((item) => item.id === id) || items[0];
  const selectedId = selected?.id;
  useEffect(() => {
    if (!selected || newItem) setEdit(blank);
    else setEdit({ label: selected.label, target_url: selected.target_url, is_visible: selected.is_visible !== false });
    setError("");
  }, [selectedId, selected?.label, selected?.target_url, selected?.is_visible, newItem]);
  const previewItems = selected
    ? items.map((record) => record.id === selected.id ? { ...record, ...edit } : record)
    : newItem ? [...items, { ...edit, id: "draft-preview-only", display_order: items.length + 1 }] : items;

  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const clean = { ...edit, label: edit.label.trim(), target_url: edit.target_url.trim() };
    if (!clean.label || !validTarget(clean.target_url)) { setError("Enter a label and a valid anchor, page path, or link."); return; }
    setBusy(true);
    setError("");
    try {
      const result = newItem ? await onAddItem({ ...clean, display_order: items.length + 1 }) : selected ? await onUpdateItem(selected.id, clean) : false;
      if (result === false || result === null) { setError("Couldn’t save this link. Try again."); return; }
      if (newItem && result?.id) setId(result.id);
      setNewItem(false);
    } catch {
      setError("Couldn’t save this link. Try again.");
    } finally { setBusy(false); }
  };

  const move = async (dir: number) => {
    const idx = items.findIndex((x) => x.id === selected?.id);
    const dst = idx + dir;
    if (idx < 0 || dst < 0 || dst >= items.length) return;
    const next = [...items];
    [next[idx], next[dst]] = [next[dst], next[idx]];
    setBusy(true);
    try { await onReorder(next.map((x, i) => ({ ...x, display_order: i + 1 }))); }
    finally { setBusy(false); }
  };
  const idx = items.findIndex((item) => item.id === selected?.id);
  const visible = items.filter((item) => item.is_visible !== false).length;
  const changed = newItem || !!selected && (edit.label !== selected.label || edit.target_url !== selected.target_url || edit.is_visible !== (selected.is_visible !== false));
  return (
    <div className="admin-collection">
      <PageHeader title="Menu & footer" eyebrow="WEBSITE · NAVIGATION" actions={<Button size="sm" variant="accent" icon={<Plus size={16} />} onClick={() => setNewItem(true)}>Add link</Button>} />
      {settingsPanel}
      <SiteDraftPreview target="menu" settings={settings} navigation={previewItems} initialOpen title="Website header preview" />
      <div className="admin-collection-grid">
        <section className="admin-collection-box" aria-label="Menu links">
          <p className="admin-collection-meta pb-2">{visible} visible · {items.length} links</p>
          <nav aria-label="Choose menu link" className="admin-collection-list">
            <DragList count={items.length} rowClass={(i) => "a-section-row a-thumb-row" + (items[i]?.is_visible === false ? " is-off" : "")} onOrder={(o) => { setBusy(true); void Promise.resolve(onReorder(o.map((x, i) => ({ ...items[x], display_order: i + 1 })))).finally(() => setBusy(false)); }}
              row={(i, handle) => { const item = items[i]; const shown = item.is_visible !== false; return <>
                {handle}
                <button type="button" className="admin-collection-row" aria-current={selected?.id === item.id ? "true" : undefined} onClick={() => { setId(item.id); setNewItem(false); }}><span className="min-w-0 flex-1 truncate">{item.label}</span></button>
                <button type="button" className="a-section-eye" disabled={busy} aria-pressed={shown} title={shown ? "In the menu" : "Hidden"} aria-label={`${shown ? "Hide" : "Show"} ${item.label}`} onClick={() => void onUpdateItem(item.id, { is_visible: !shown })}>{shown ? <Eye size={16} aria-hidden /> : <EyeOff size={16} aria-hidden />}</button>
              </>; }} />
            {!items.length && <p className="admin-collection-empty">No menu links yet. Add a link to an important page or section.</p>}
          </nav>
        </section>
        <section className="admin-collection-box" aria-label="Edit menu link">
          {!selected && !newItem ? <p className="admin-collection-empty">Add a menu link to start editing.</p> : <form className="admin-collection-detail" onSubmit={save}>
            <div className="admin-collection-toolbar">
              <h2 className="admin-collection-title">{newItem ? "New menu link" : "Edit menu link"}</h2>
              {selected && <>
                <Button variant="secondary" size="sm" aria-label="Move link up" onClick={() => move(-1)} disabled={busy || idx === 0}><ArrowUp size={15} /></Button>
                <Button variant="secondary" size="sm" aria-label="Move link down" onClick={() => move(1)} disabled={busy || idx === items.length - 1}><ArrowDown size={15} /></Button>
                <details className="admin-collection-actions">
                  <summary aria-label="Link actions"><Ellipsis size={17} aria-hidden /></summary>
                  <div><button type="button" disabled={busy} onClick={async (event) => { event.currentTarget.closest("details")?.removeAttribute("open"); if (await onDeleteItem(selected.id)) setId(null); }}>Delete link…</button></div>
                </details>
              </>}
            </div>
            <Field label="Name in the menu" htmlFor="admin-menu-label"><TextInput id="admin-menu-label" required value={edit.label} onChange={(e) => setEdit((v) => ({ ...v, label: e.target.value }))} /></Field>
            <Field label="Goes to" error={error}><LinkField id="admin-menu-target" label="Goes to" value={edit.target_url} onChange={(target_url) => { setError(""); setEdit((v) => ({ ...v, target_url })); }} /></Field>
            <div className="a-switch-row"><span>Show in the menu</span><Toggle ariaLabel="Show in the menu" checked={edit.is_visible} onChange={(value) => setEdit((v) => ({ ...v, is_visible: value }))} /></div>
            <div className="admin-collection-toolbar">
              <Button variant="accent" size="sm" type="submit" disabled={!changed} loading={busy}>{newItem ? "Add link" : "Save link"}</Button>
              {newItem && <Button variant="secondary" size="sm" onClick={() => setNewItem(false)}>Cancel</Button>}
            </div>
          </form>}
        </section>
      </div>
    </div>
  );
};

import { RecordPager, pageLength } from "../ui/RecordPager";
import { SearchTarget } from "../editorContext";
import React, { useState } from "react";
import { PageHeader } from "../shell/PageHeader";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Field } from "../ui/Field";
import { TextInput } from "../ui/TextInput";
import { MediaField } from "../ui/MediaField";
import { Toggle } from "../ui/Toggle";
import { BrandLogo, MediaAsset } from "../../context/SiteDataContext";
import { ChevronRight, Ellipsis, Plus, Image as ImageIcon, Search, Sparkles } from "lucide-react";
import { SiteDraftPreview } from "../ui/SiteDraftPreview";
import "./content-collection.css";
import { logoFilter, useLogoTone, type LogoDisplayMode } from "../../lib/logoTone";

const SITE_BG = "#0B0B0D"; // the website's dark background — previews match what visitors see

/** Logo rendered exactly as the website will show it. */
const SiteLogo: React.FC<{ logo: BrandLogo; className?: string }> = ({ logo, className = "" }) => {
  const tone = useLogoTone(logo.display_mode === "original" ? null : logo.url);
  const lighten = logoFilter(logo.display_mode, tone);
  if (!logo.url) return <ImageIcon className="w-7 h-7 text-white/40" />;
  return (
    <img
      src={logo.url}
      alt={logo.name}
      loading="lazy"
      className={`object-contain select-none ${className}`}
      style={{ filter: lighten || (logo.display_mode === "original" ? undefined : "grayscale(1) brightness(1.5) contrast(1.25)") }}
    />
  );
};

const ToneNote: React.FC<{ logo: BrandLogo }> = ({ logo }) => {
  const tone = useLogoTone(logo.url);
  const mode = logo.display_mode || "auto";
  const text =
    mode === "light" ? "Always shown light" : mode === "original" ? "Original colours" : tone === "dark" ? "Dark logo → shown light" : tone === "light" ? "Reads well on dark" : "Checking…";
  return (
    <span className={`inline-flex items-center gap-1 text-admin-meta ${mode === "auto" && tone === "dark" ? "text-[var(--a-accent)]" : "text-[var(--a-text-3)]"}`}>
      {mode === "auto" && tone === "dark" && <Sparkles className="w-3 h-3" />} {text}
    </span>
  );
};

export interface BrandLogosTabProps {
  brandLogos: BrandLogo[];
  settingsPanel?: React.ReactNode;
  settings?: Record<string, string>;
  onReorder: (logos:BrandLogo[])=>Promise<boolean>;
  onAddLogo: (name: string, logoUrl: string) => Promise<any>;
  onUpdateLogo: (id: string, updates: Partial<BrandLogo>) => Promise<any>;
  onDeleteLogo: (id: string) => Promise<boolean>;
  mediaAssets: MediaAsset[];
  onOpenUpload: () => void;
}

export const BrandLogosTab: React.FC<BrandLogosTabProps> = ({
  brandLogos, settings = {}, settingsPanel,
  onReorder, onAddLogo,
  onUpdateLogo,
  onDeleteLogo,
  mediaAssets,
  onOpenUpload,
}) => {
  const drag = React.useRef("");
  const [moving,setMoving] = useState(false);
  const [notice,setNotice] = useState("");
  const reorder = async (id:string, position:number) => {
    const from = brandLogos.findIndex(l=>l.id===id);
    if (moving || from<0 || position<0 || position>=brandLogos.length || position===from) return;
    const next = [...brandLogos];
    next.splice(position,0,...next.splice(from,1));
    setMoving(true); setNotice("");
    try {
      if(!await onReorder(next)) throw Error();
      setSelection(id); setNotice("Logo order saved.");
    } catch { setNotice("Could not save the new order. Refresh to verify."); }
    finally { setMoving(false); }
  };
  const siteSurface = settings["hp_color_surface"];
  const target = React.useContext(SearchTarget);
  React.useEffect(()=>{
    if(target?.type==="brand_logos") { setQuery(""); setSelection(target.id); }
  },[target]);
  const [selection, setSelection] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const visibleCount = brandLogos.filter((l) => l.is_visible !== false).length;
  const shown = brandLogos.filter((l) => !query.trim() || l.name.toLowerCase().includes(query.trim().toLowerCase()));
  const [addModalOpen, setAddModalOpen] = useState(false);
  const current = shown.find((l) => l.id === selection) ?? shown[0];
  const offset = current ? Math.floor(shown.indexOf(current)/pageLength)*pageLength : 0;

  const [newName, setNewName] = useState("");
  const [newUrl, setNewUrl] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newUrl.trim()) return;

    setIsSubmitting(true);
    await onAddLogo(newName.trim(), newUrl.trim());
    setNewName("");
    setNewUrl("");
    setIsSubmitting(false);
    setAddModalOpen(false);
  };

  return (
    <div className="admin-collection">
      <PageHeader title="Brands" eyebrow="WEBSITE · CLIENT ROSTER" actions={
        <Button variant="accent" size="sm" onClick={() => setAddModalOpen(true)} icon={<Plus size={16} />}>Add partner logo</Button>
      } />
      {settingsPanel}
      <div className="admin-collection-grid">
        <section className="admin-collection-box" aria-label="Client partners">
          <p className="admin-collection-meta pb-2">{visibleCount} visible · {brandLogos.length} logos</p>
          <div className="admin-collection-filters">
            <TextInput icon={<Search size={16} />} value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search brands" placeholder="Search brands…" className="!h-9" />
          </div>
          <RecordPager total={shown.length} offset={offset} select={index=>setSelection(shown[index].id)} />
          <nav key={offset} className="admin-collection-list" aria-label="Choose brand">
            {shown.slice(offset,offset+pageLength).map((logo) => <button type="button" key={logo.id} draggable={!moving && !query}
              onDragStart={()=>{drag.current=logo.id;}} onDragEnd={()=>{drag.current="";}}
              onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();void reorder(drag.current,brandLogos.indexOf(logo));}}
              className="admin-collection-row" aria-current={current?.id === logo.id ? "true" : undefined} onClick={() => setSelection(logo.id)}>
              <span className="min-w-0 flex-1 truncate">{logo.name}</span><span className="admin-collection-status">{logo.is_visible === false ? "Hidden" : "Visible"}</span><ChevronRight size={14} aria-hidden />
            </button>)}
            {!shown.length && <p className="admin-collection-empty">{brandLogos.length ? "No logos match. Try a different brand name." : "Add a partner logo to start the brand marquee."}</p>}
          </nav>
        </section>
        <section className="admin-collection-box" aria-label="Brand details">
          {current ? <div className="admin-collection-detail">
            <div className="admin-collection-toolbar">
              <h2 className="admin-collection-title">{current.name}</h2>
              <button type="button" className="a-admin-icon" disabled={moving || current===brandLogos[0]} onClick={()=>void reorder(current.id,brandLogos.indexOf(current)-1)} aria-label="Move logo up">↑</button>
              <button type="button" className="a-admin-icon" disabled={moving || current===brandLogos.at(-1)} onClick={()=>void reorder(current.id,brandLogos.indexOf(current)+1)} aria-label="Move logo down">↓</button>
              <details className="admin-collection-actions"><summary aria-label="Brand actions"><Ellipsis size={17} aria-hidden /></summary>
                <div><button type="button" onClick={async (event) => { event.currentTarget.closest("details")?.removeAttribute("open"); if (await onDeleteLogo(current.id)) setSelection(null); }}>Delete brand logo…</button></div>
              </details>
            </div>
            <div className="h-24 rounded-lg grid place-items-center p-3" style={{ background: /^#[0-9a-f]{6}$/i.test(siteSurface ?? "") ? siteSurface : SITE_BG }}>
              <SiteLogo logo={current} className="max-h-14 max-w-full" />
            </div>
            <ToneNote logo={current} />
            {notice && <p role="status">{notice}</p>}
            <Field label="Client name" htmlFor="brand-name">
              <form key={current.id+current.name} className="flex gap-2" onSubmit={e=>{e.preventDefault(); const name=String(new FormData(e.currentTarget).get("name")||"").trim(); if(name && name!==current.name) void onUpdateLogo(current.id,{name});}}>
                <TextInput id="brand-name" name="name" required defaultValue={current.name} />
                <button type="submit" className="a-publish-secondary">Save</button>
              </form>
            </Field>
            <label className="admin-collection-meta grid gap-1">Logo display
              <select className="admin-collection-select" value={current.display_mode || "auto"} onChange={(event) => onUpdateLogo(current.id, { display_mode: event.target.value as LogoDisplayMode })}>
                <option value="auto">Auto contrast</option><option value="original">Original colours</option><option value="light">Always light</option>
              </select>
            </label>
            <Toggle checked={current.is_visible !== false} onChange={(value) => onUpdateLogo(current.id, { is_visible: value })} label="Logo cleared for public display" />
          </div> : <p className="admin-collection-empty">Choose a logo to see its preview and display options.</p>}
        </section>
      </div>
      <SiteDraftPreview target="brands" settings={settings} brandLogos={brandLogos} title="Preview published-style marquee" />

      {/* Add Partner Logo Dialog */}
      <Dialog
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        title="Add Partner Brand Logo"
        description="Add a new brand to the homepage client ticker with high contrast rendering"
      >
        <form onSubmit={handleCreate} className="space-y-6">
          <Field label="Brand / Company Name">
            <TextInput
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g. Prestige, United Colors of Benetton"
              required
            />
          </Field>

          <Field label="Logo Image URL (SVG or High-Res PNG)">
            <MediaField
              value={newUrl}
              onChange={setNewUrl}
              placeholder="Upload, pick from Media Library, or add a direct URL"
              type="image"
            />
          </Field>

          <div className="flex justify-end gap-3 pt-4">
            <Button
              variant="secondary"
              type="button"
              onClick={() => setAddModalOpen(false)}
            >
              Cancel
            </Button>
            <Button variant="accent" type="submit" loading={isSubmitting}>
              Add to Marquee
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
};

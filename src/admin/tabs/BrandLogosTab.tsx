import { RecordPager, pageLength } from "../ui/RecordPager";
import { SearchTarget } from "../editorContext";
import React, { useState } from "react";
import { PageHeader } from "../shell/PageHeader";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Field } from "../ui/Field";
import { TextInput } from "../ui/TextInput";
import { MediaField } from "../ui/MediaField";
import { Tabs } from "../ui/Tabs";
import { Toggle } from "../ui/Toggle";
import { BrandLogo, MediaAsset } from "../../context/SiteDataContext";
import { Ellipsis, Eye, EyeOff, GripVertical, Plus, Image as ImageIcon, Search, Sparkles } from "lucide-react";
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
        <Button variant="accent" size="sm" onClick={() => setAddModalOpen(true)} icon={<Plus size={16} />}>Add brand</Button>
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
            {shown.slice(offset,offset+pageLength).map((logo) => <div className="a-section-row a-thumb-row" key={logo.id} draggable={!moving && !query} data-off={logo.is_visible === false || undefined}
              onDragStart={()=>{drag.current=logo.id;}} onDragEnd={()=>{drag.current="";}}
              onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();void reorder(drag.current,brandLogos.indexOf(logo));}}>
              <button type="button" className="admin-collection-row" aria-current={current?.id === logo.id ? "true" : undefined} onClick={() => setSelection(logo.id)}>
                {!query && <GripVertical size={14} aria-hidden className="a-row-grip" />}
                <span className="a-thumb" style={{ background: SITE_BG }}><SiteLogo logo={logo} /></span>
                <span className="min-w-0 flex-1 truncate">{logo.name || "No name"}</span>
              </button>
              <button type="button" className="a-section-eye" aria-pressed={logo.is_visible !== false} title={logo.is_visible === false ? "Hidden" : "On the website"} aria-label={`${logo.is_visible === false ? "Show" : "Hide"} ${logo.name}`} onClick={() => void onUpdateLogo(logo.id, { is_visible: logo.is_visible === false })}>{logo.is_visible === false ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}</button>
            </div>)}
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
            <div className="a-brand-cols"><div className="grid gap-2 content-start">
            <div className="h-36 rounded-[18px] grid place-items-center p-3" style={{ background: /^#[0-9a-f]{6}$/i.test(siteSurface ?? "") ? siteSurface : SITE_BG }}>
              <SiteLogo logo={current} className="max-h-20 max-w-full" />
            </div>
            <ToneNote logo={current} />
            <Field label="Logo colour"><Tabs className="a-tabs-fill" label="Logo colour" value={current.display_mode || "auto"} onChange={(v: LogoDisplayMode) => void onUpdateLogo(current.id, { display_mode: v })}
              options={[{ id: "auto", label: "Automatic" }, { id: "light", label: "White" }, { id: "original", label: "Original" }]} /></Field>
            <div className="a-switch-row"><span>Show on the website<small>Only logos you are allowed to use.</small></span><Toggle ariaLabel="Show on the website" checked={current.is_visible !== false} onChange={(value) => onUpdateLogo(current.id, { is_visible: value })} /></div>
            </div><div className="grid gap-3 content-start">
            {notice && <p role="status">{notice}</p>}
            <Field label="Client name" htmlFor="brand-name">
              <TextInput key={current.id+current.name} id="brand-name" defaultValue={current.name} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
                onBlur={(e) => { const name = e.target.value.trim(); if (name && name !== current.name) void onUpdateLogo(current.id, { name }); }} />
            </Field>
            <Field label="Logo file"><MediaField type="image" value={current.url} onChange={(url) => { if (url && url !== current.url) void onUpdateLogo(current.id, { url }); }} /></Field>
            </div></div>
          </div> : <p className="admin-collection-empty">Choose a logo to see its preview and display options.</p>}
        </section>
      </div>
      <SiteDraftPreview target="brands" settings={settings} brandLogos={brandLogos} title="See the moving row" />

      {/* Add Partner Logo Dialog */}
      <Dialog
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        title="Add a brand"
        description="It joins the moving row on the homepage."
      >
        <form onSubmit={handleCreate} className="space-y-6">
          <Field label="Brand name">
            <TextInput
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Name of the brand"
              required
            />
          </Field>

          <Field label="Logo" help="Best: an SVG or a large PNG with no background.">
            <MediaField
              value={newUrl}
              onChange={setNewUrl}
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
              Add brand
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
};

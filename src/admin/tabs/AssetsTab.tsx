import { SearchTarget } from "../editorContext";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Copy, ExternalLink, Grid2X2, List, MoreHorizontal, Search, Trash2, Upload } from "lucide-react";
import { PageHeader } from "../shell/PageHeader";
import { Button } from "../ui/Button";
import { Drawer } from "../ui/Drawer";
import { MediaWindow } from "../ui/MediaWindow";
import { MediaThumb } from "../ui/MediaTile";
import { groupMedia, matchesMedia, mediaUsage, type AssetGroup } from "../mediaCatalogue";
import { mediaUrl } from "../../home/useHome";
import { useSiteData, type MediaAsset } from "../../context/SiteDataContext";
import { askConfirm, askAlert } from "../../components/ConfirmDialog";

export interface AssetsTabProps {
  draftSettings:Record<string,string>;
  assets: MediaAsset[];
  onDeleteAsset: (id: string) => Promise<boolean>;
  onTriggerUpload: () => void;
}

export const AssetsTab: React.FC<AssetsTabProps> = ({ draftSettings, assets, onDeleteAsset, onTriggerUpload }) => {
  const { siteSettings, portfolioWorks, brandLogos, testimonials, isLoading } = useSiteData();
  const [kind, setKind] = useState("all");
  const [view, setView] = useState<"grid" | "list">("grid");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [feedback, setFeedback] = useState("");
  const [compacting, setCompacting] = useState(false);
  const prevFocus = useRef<HTMLElement | null>(null);
  const grouped = useMemo(() => groupMedia(assets), [assets]);
  const [unused, setUnused] = useState(false);
  const [folder, setFolder] = useState("");
  const [dimensions, setDimensions] = useState("");
  const [files, setFiles]=useState<Record<string,{folder:string;tags:string}>>(()=>{
    try { return JSON.parse(localStorage.getItem("tcs_admin_files")||"{}") || {}; } catch { return {}; }
  });
  const usage = useMemo(() => {
    const live = mediaUsage(siteSettings,portfolioWorks,brandLogos,testimonials);
    for(const [url,refs] of mediaUsage(draftSettings,[],[],[])) {
      const all=live.get(url) || new Set<string>();
      for(const ref of refs) if(!all.has(ref)) all.add("Draft · "+ref);
      live.set(url,all);
    }
    return live;
  },[siteSettings,portfolioWorks,brandLogos,testimonials,draftSettings]);
  const folders=[...new Set(assets.map(a=>files[a.id]?.folder).filter(Boolean))].sort();
  const filtered = useMemo(() => {
    const q=search.trim().toLowerCase();
    return grouped.filter(g=>{
      const labels=files[g.asset.id];
      return (!unused || !usage.has(g.identity)) && (!folder || labels?.folder===folder)
        && (kind==="all" || g.asset.type===kind || g.aliases.some(a=>a.type===kind))
        && (matchesMedia(g,q) || labels?.tags.toLowerCase().includes(q) || labels?.folder.toLowerCase().includes(q));
    });
  },[grouped,kind,search,unused,usage,files,folder]);
  const target = React.useContext(SearchTarget);
  React.useEffect(()=>{
    if(target?.type==="assets") { const group = grouped.find(g=>[g.asset,...g.aliases].some(a=>a.id===target.id)); if(group) setSelectedId(group.identity); }
  },[target,grouped]);
  const selected = grouped.find((g) => g.identity === selectedId);
  useEffect(()=>setDimensions(""),[selectedId]);
  let sourceSize=0;
  try { if(selected) sourceSize=Number(localStorage.getItem("tcs_admin_source_size_"+selected.asset.url)); } catch {}
  const selectedRefs = selected ? [...(usage.get(selected.identity) || [])] : [];
  const close = React.useCallback(() => {
    setSelectedId("");
    prevFocus.current?.focus();
  }, []);
  const open = (identity: string, trigger: HTMLElement) => {
    prevFocus.current = trigger;
    setSelectedId(identity);
  };
  useEffect(() => { if (selectedId && !selected) setSelectedId(""); }, [selectedId, selected]);
  const handleCopyUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setFeedback("Link copied.");
    } catch { setFeedback("Could not copy. Select and copy the link below."); }
  };

  const compactStorage = async () => {
    if (!await askConfirm("Free up storage?\n\nGitHub keeps deleted files in the media branch history. This rewrites the media branch so only the current files remain, and the deleted ones stop using space. Files in the library are not affected.")) return;
    setCompacting(true);
    try {
      const { adminAuthHeaders } = await import("../../lib/adminAuth");
      const res = await fetch("/api/media-storage/compact", { method: "POST", headers: await adminAuthHeaders() });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Could not free up storage.");
      await askAlert("Done. Deleted files no longer count against storage. GitHub reclaims the space on its next clean-up, usually within a day.");
    } catch (error) {
      await askAlert(error instanceof Error ? error.message : "Could not free up storage.");
    } finally { setCompacting(false); }
  };
  const usageLabel = (identity: string) => {
    if (isLoading) return "Checking usage";
    const count = usage.get(identity)?.size || 0;
    return count ? "Used in " + count : "No known usage";
  };
  const controls = "min-h-10 h-10 rounded-lg border border-[var(--a-line)] bg-[var(--a-surface-2)] text-sm focus-visible:outline-2 focus-visible:outline-[var(--a-accent)]";
  return <div className="space-y-4">
    <PageHeader eyebrow="CONTENT LIBRARY" title="Media" actions={<div className="flex items-center flex-wrap gap-2">
      <details className="relative">
        <summary aria-label="Storage actions" className="list-none min-w-10 h-10 cursor-pointer rounded-lg border border-[var(--a-line)] grid place-items-center"><MoreHorizontal size={17} /></summary>
        <button type="button" onClick={compactStorage} disabled={compacting} className="absolute z-10 top-full end-0 mt-1 whitespace-nowrap min-h-10 px-3 rounded-lg bg-[var(--a-surface-1)] border border-[var(--a-line)]">{compacting ? "Freeing space…" : "Free up storage"}</button>
      </details>
      <Button variant="accent" onClick={onTriggerUpload} icon={<Upload size={16} />} title="Images up to 50 MB. Videos over 30s are trimmed, and video files over 50 MB are optimized.">Upload media</Button>
    </div>} />
    <section className="min-w-0 rounded-xl border border-[var(--a-line)] bg-[var(--a-surface-1)] p-3 sm:p-4" aria-label="Media library">
      <div className="flex gap-2 flex-wrap items-center mb-3">
        <label className="relative flex-1 min-w-[165px]"><Search size={15} aria-hidden="true" className="absolute left-3 top-3 text-[var(--a-text-2)]" /><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name, link or tag" aria-label="Search media" className={"w-full pl-9 pr-2 " + controls} /></label>
        <select aria-label="Media type" value={kind} onChange={(event) => setKind(event.target.value)} className={"px-2 " + controls}><option value="all">All types</option><option value="video">Videos</option><option value="image">Images</option></select>
        <select className={"px-2 "+controls} value={folder} aria-label="Media folder" onChange={e=>setFolder(e.target.value)}>
          <option value="">All folders</option>{folders.map(f=><option key={f}>{f}</option>)}
        </select>
        <button type="button" className="ad-growth-button" disabled={isLoading} aria-pressed={unused} onClick={()=>setUnused(!unused)}>Unused</button>
        <div role="group" aria-label="Library view" className="flex border border-[var(--a-line)] rounded-lg">
          <button type="button" aria-label="Grid view" aria-pressed={view === "grid"} onClick={() => setView("grid")} className={"w-10 h-10 grid place-items-center rounded-l-lg " + (view === "grid" ? "bg-[var(--a-accent-soft)]" : "")}><Grid2X2 size={15} /></button>
          <button type="button" aria-label="List view" aria-pressed={view === "list"} onClick={() => setView("list")} className={"w-10 h-10 grid place-items-center rounded-r-lg " + (view === "list" ? "bg-[var(--a-accent-soft)]" : "")}><List size={16} /></button>
        </div>
      </div>
      <div role="status" className="mb-2 text-xs text-[var(--a-text-2)]">{filtered.length} {filtered.length === 1 ? "file" : "files"}{assets.length > grouped.length ? " · " + (assets.length - grouped.length) + " duplicate entries grouped" : ""}</div>
      {filtered.length === 0 ? <p className="p-4 text-sm text-[var(--a-text-2)]">{isLoading ? "Loading media…" : assets.length ? "No files match. Try another name or media type." : "No media yet. Upload a file to reuse it across pages."}</p> :
        <MediaWindow<AssetGroup<MediaAsset>> items={filtered} itemKey={(g) => g.identity} height="clamp(134px,100dvh - 440px,600px)" resetKey={search + kind + view + folder + unused} minWidth={view === "grid" ? 168 : 99999} rowHeight={view === "grid" ? 134 : 56} label="Media results" render={({ asset, identity, aliases }) =>
          <button type="button" onClick={(event) => { setFeedback(""); open(identity, event.currentTarget); }} aria-label={`Inspect ${asset.name}, ${usageLabel(identity)}`}
            className={`h-full w-full overflow-hidden rounded-lg border border-[var(--a-line)] hover:border-[var(--a-line-strong)] text-left focus-visible:outline-2 focus-visible:outline-[var(--a-accent)] ${view === "grid" ? "grid grid-rows-[1fr_auto] p-1 gap-1" : "flex items-center p-1 gap-2"}`}>
            <span className={view === "list" ? "block shrink-0 w-13 h-9" : "block min-h-0"}><MediaThumb asset={asset} /></span>
            <span className="block min-w-0 px-1 text-xs flex-1">
              <strong className="block truncate">{asset.name}</strong>
              <span className="block truncate text-[var(--a-text-2)]">{asset.type === "video" ? "Video" : "Image"} · {usageLabel(identity)}{aliases.length > 0 ? " · +" + aliases.length + " aliases" : ""}</span>
            </span>
          </button>
        } />
      }
    </section>
    <Drawer open={Boolean(selected)} onClose={close} title={selected?.asset.name || "Media details"} description="Preview, usage and file actions">
      {selected && <div className="space-y-4">
        <div className="w-full aspect-video max-h-[240px] rounded-xl bg-[var(--a-surface-2)] overflow-hidden">
          {selected.asset.type === "video" ? <video src={mediaUrl(selected.asset.url)} controls playsInline preload="metadata" onLoadedMetadata={e=>setDimensions(e.currentTarget.videoWidth+" × "+e.currentTarget.videoHeight+" · "+Math.round(e.currentTarget.duration)+" s")} className="w-full h-full object-contain" /> :
           <img src={mediaUrl(selected.asset.url)} onLoad={e=>setDimensions(e.currentTarget.naturalWidth+" × "+e.currentTarget.naturalHeight)} alt={selected.asset.name} className="w-full h-full object-contain" referrerPolicy="no-referrer" />}
        </div>
        <p className="text-sm">{dimensions || "Dimensions unavailable"}{sourceSize>0 && " · "+(sourceSize/1048576).toFixed(2)+" MB original"}</p>
        <form key={selected.asset.id} className="grid gap-2 text-sm" onSubmit={e=>{
          e.preventDefault();
          const data=new FormData(e.currentTarget);
          const labels={folder:String(data.get("folder")||"").trim(),tags:String(data.get("tags")||"").trim()};
          const next={...files,[selected.asset.id]:labels};
          try {localStorage.setItem("tcs_admin_files",JSON.stringify(next));setFiles(next);setFeedback("Saved on this device.");setFolder("");}
          catch {setFeedback("Could not save labels on this device.");}
        }}>
          <label>Folder<input className="ad-growth-control w-full" name="folder" maxLength={60} defaultValue={files[selected.asset.id]?.folder}/></label>
          <label>Tags<input className="ad-growth-control w-full" name="tags" maxLength={200} defaultValue={files[selected.asset.id]?.tags}/></label>
          <button type="submit" className="a-publish-secondary justify-self-start">Save labels on this device</button>
        </form>
        <div><label htmlFor="admin-media-link" className="text-sm font-medium block mb-1">Direct file link</label>
          <div className="flex gap-1"><input id="admin-media-link" readOnly value={selected.asset.url} className="min-w-0 flex-1 h-10 px-2 border border-[var(--a-line)] rounded-lg bg-[var(--a-surface-2)] text-xs" />
          <Button size="sm" variant="secondary" icon={<Copy size={14} />} onClick={() => { void handleCopyUrl(selected.asset.url); }}>Copy</Button></div>
          <p role="status" className="text-xs mt-1">{feedback}</p>
        </div>
        <section aria-label="Known usage"><h4 className="font-semibold text-sm">Known usage</h4>
          {selectedRefs.length > 0 ? <ul className="list-disc pl-5 text-xs text-[var(--a-text-2)] mt-1 space-y-1">{selectedRefs.map((ref) => <li key={ref}>{ref}</li>)}</ul> :
            <p className="text-xs text-[var(--a-text-2)] mt-1">No references found in loaded website content. The server rechecks before deleting.</p>}
          {selected.aliases.length > 0 && <details className="text-xs mt-3"><summary className="cursor-pointer">{selected.aliases.length} duplicate {selected.aliases.length === 1 ? "entry" : "entries"}</summary><ul className="mt-1 list-disc pl-5">{selected.aliases.map((a) => <li key={a.id}>{a.name}</li>)}</ul></details>}
        </section>
        <div className="flex items-start justify-between gap-2 flex-wrap pt-2 border-t border-[var(--a-line)]">
          {/^(https?:\/\/|\/(?!\/))/i.test(selected.asset.url) && <a href={selected.asset.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-10 items-center gap-1 text-sm underline">Open file <ExternalLink size={13} /></a>}
          <details className="relative ms-auto">
            <summary aria-label="File actions" className="list-none w-10 h-10 cursor-pointer rounded-lg border border-[var(--a-line)] grid place-items-center"><MoreHorizontal size={17} /></summary>
            <div className="mt-1">
              <Button variant="danger" icon={<Trash2 size={14} />} size="sm" onClick={async () => {
                if (await onDeleteAsset(selected.asset.id)) close();
              }}>Delete file</Button>
            </div>
          </details>
        </div>
      </div>}
    </Drawer>
  </div>;
};

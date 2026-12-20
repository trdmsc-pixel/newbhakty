import React, { useState } from "react";
import { PageHeader } from "../shell/PageHeader";
import { DetailPanel } from "../ui/DetailPanel";
import { Button } from "../ui/Button";
import { Drawer } from "../ui/Drawer";
import { Dialog } from "../ui/Dialog";
import { Field } from "../ui/Field";
import { Toggle } from "../ui/Toggle";
import { TextInput, TextArea } from "../ui/TextInput";
import { MediaField } from "../ui/MediaField";
import { Select } from "../ui/Select";
import { VideoBlock, PortfolioTab as PortfolioTabType } from "../../types";
import type { MediaAsset } from "../../context/SiteDataContext";
import { mediaUrl } from "../../home/useHome";
import { useSiteData } from "../../context/SiteDataContext";
import { askConfirm } from "../../components/ConfirmDialog";
import { videoDetails, workCategoryOptions, toggleWorkCategory, mergeWorkOrdering } from "../workCatalogue";
import {
  Plus,
  Search,
  MoreHorizontal,
  ChevronDown,
  ArrowUp,
  ArrowDown,
  GripVertical,
  Layers,
  Save,
  Film,
  Video,
  Image as ImageIcon,
} from "lucide-react";

export interface PortfolioTabProps {
  portfolioWorks: VideoBlock[];
  portfolioTabs: PortfolioTabType[];
  onAddWork: (work: Partial<VideoBlock>) => Promise<any>;
  onUpdateWork: (id: string, updates: Partial<VideoBlock>) => Promise<any>;
  onDeleteWork: (id: string) => Promise<boolean>;
  onVisibility: (works:VideoBlock[])=>Promise<boolean>;
  onReorderWorks?: (works: VideoBlock[]) => Promise<boolean>;
  onAddTab: (type: "video" | "image") => Promise<any>;
  onUpdateTab: (id: string, name: string) => Promise<any>;
  onDeleteTab: (id: string) => Promise<boolean>;
  mediaAssets: MediaAsset[];
  onOpenUpload: (targetId: string) => void;
  focusedWorkId?: string;
  onFocusWork?: (id: string) => void;
}

export const PortfolioTab: React.FC<PortfolioTabProps> = ({
  portfolioWorks,
  portfolioTabs,
  onAddWork,
  onUpdateWork,
  onDeleteWork,
  onVisibility, onReorderWorks,
  onAddTab,
  onUpdateTab,
  onDeleteTab,
  focusedWorkId,
  onFocusWork,
}) => {
  const { siteSettings } = useSiteData();
  const [activeTabFilter, setActiveTabFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [localWorkId, setLocalWorkId] = useState(() => new URLSearchParams(window.location.search).get("work") || "");
  const selectedWorkId = focusedWorkId ?? localWorkId;
  const detailsRef = React.useRef<HTMLElement>(null);
  const effectOnFocus = React.useRef(focusedWorkId);
  const setSelectedWorkId = (id: string) => {
    effectOnFocus.current = id;
    setLocalWorkId(id);
    onFocusWork?.(id);
    if (id && window.matchMedia("(max-width: 1023px)").matches) requestAnimationFrame(() => {
      detailsRef.current?.scrollIntoView({ block: "start", behavior: "instant" });
      detailsRef.current?.focus({ preventScroll: true });
    });
  };
  const [tabDrawerOpen, setTabDrawerOpen] = useState(false);
  const [addTabModalOpen, setAddTabModalOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [dragWorkId, setDragWorkId] = useState<string | null>(null);
  const [overWorkId, setOverWorkId] = useState<string | null>(null);
  const [orderMode, setOrderMode] = useState(false);
  const [offset,setOffset]=useState(0);
  const [status,setStatus] = useState("all");
  const [sort,setSort] = useState("manual");
  const [bulk,setBulk] = useState(false);
  const [checked,check] = useState<string[]>([]);
  const [hover,preview] = useState<VideoBlock|null>(null);
  const q = search.trim().toLowerCase();
  const filteredWorks = portfolioWorks.filter((w) =>
    (status==="all" || status===(w.confidential?"private":w.published?"listed":"hidden")) &&
    (activeTabFilter === "all" || w.tab_id === activeTabFilter) &&
    (!q || [w.title, w.creator, w.client, w.category, w.workCategory, w.slug].filter(Boolean).join(" ").toLowerCase().includes(q))
  );
  if(sort==="title") filteredWorks.sort((a,b)=>(a.title||"").localeCompare(b.title||""));
  if(sort==="year") filteredWorks.sort((a,b)=>(b.year||"").localeCompare(a.year||""));
  const reorderEnabled = Boolean(onReorderWorks && orderMode && !q && sort==="manual" && !bulk);
  const batchSize=reorderEnabled?12:bulk?18:32;
  const start=Math.min(offset,Math.floor(Math.max(0,filteredWorks.length-1)/batchSize)*batchSize);
  React.useEffect(()=>setOffset(0),[q,activeTabFilter,sort,status,batchSize]);
  React.useEffect(()=>{
    const i=filteredWorks.findIndex(w=>w.id===focusedWorkId);
    if(i>=0)setOffset(Math.floor(i/batchSize)*batchSize);
  },[focusedWorkId,portfolioWorks.length]);
  const chosen = filteredWorks.filter(w=>checked.includes(w.id) && !w.confidential);
  async function visibility(published:boolean) {
    if (!chosen.length || isSaving || !await askConfirm((published?"Show ":"Hide ")+chosen.length+" selected films on the live website?")) return;
    setIsSaving(true);
    try {
      if(!await onVisibility(portfolioWorks.map(w=>chosen.includes(w)?{...w,published}:w))) throw Error();
      check([]); setBulk(false); setMessage("Film visibility saved.");
    } catch { setMessage("Visibility could not be confirmed. Refresh to check the live list."); }
    finally { setIsSaving(false); }
  }
  React.useEffect(() => {
    if (focusedWorkId && focusedWorkId !== effectOnFocus.current) { setSearch(""); setActiveTabFilter("all"); setStatus("all"); }
    effectOnFocus.current = focusedWorkId;
  }, [focusedWorkId]);

  const commitFilteredOrder = async (nextFiltered: VideoBlock[]) => {
    if (!onReorderWorks || q) return;
    try {
      const ok = await onReorderWorks(mergeWorkOrdering(portfolioWorks, nextFiltered));
      setMessage(ok ? "Order saved." : "Could not save the order.");
    } catch { setMessage("Could not save the order."); }
  };

  const handleMoveWork = async (index: number, direction: "up" | "down") => {
    const target = direction === "up" ? index - 1 : index + 1;
    if (target < 0 || target >= filteredWorks.length) return;
    const copy = [...filteredWorks];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    await commitFilteredOrder(copy);
  };

  const handleDropWork = async (targetId: string) => {
    if (!dragWorkId || dragWorkId === targetId) {
      setDragWorkId(null);
      setOverWorkId(null);
      return;
    }
    const fromIdx = filteredWorks.findIndex((w) => w.id === dragWorkId);
    const toIdx = filteredWorks.findIndex((w) => w.id === targetId);
    setDragWorkId(null);
    setOverWorkId(null);
    if (fromIdx < 0 || toIdx < 0) return;
    const copy = [...filteredWorks];
    const [moved] = copy.splice(fromIdx, 1);
    copy.splice(toIdx, 0, moved);
    await commitFilteredOrder(copy);
  };

  const selectedWork = portfolioWorks.find((w) => w.id === selectedWorkId) || null;
  const [drafts, setDrafts] = useState<Record<string, Partial<VideoBlock>>>({});
  const editFilm = selectedWork ? { ...selectedWork, ...drafts[selectedWork.id] } : {};
  React.useEffect(()=>{
    if(!selectedWorkId || !drafts[selectedWorkId]?.videoUrl) return;
    const url = drafts[selectedWorkId].videoUrl!;
    const video = document.createElement("video");
    video.preload="metadata";
    video.onloadedmetadata=()=>{
      const info=videoDetails(video.videoWidth,video.videoHeight,video.duration);
      if(!info) return;
      setDrafts(prev=>{
        const draft=prev[selectedWorkId];
        if(draft?.videoUrl!==url) return prev;
        return {...prev,[selectedWorkId]:{...info,ratio:info.aspect==="9:16"?"portrait":info.aspect==="4:5"?"video-post":"landscape",...draft}};
      });
    };
    video.src=mediaUrl(url);
    return ()=>{video.onloadedmetadata=null; video.removeAttribute("src");video.load();};
  },[selectedWorkId,drafts[selectedWorkId]?.videoUrl]);
  const categoryOptions = workCategoryOptions(siteSettings.hp_work_filters, editFilm.workCategory);

  const handleFieldChange = (key: keyof VideoBlock, val: any) => {
    if (!selectedWorkId) return;
    setMessage("");
    setDrafts((prev) => ({
      ...prev,
      [selectedWorkId]: key === "videoUrl"
        ? { ...prev[selectedWorkId], videoUrl: val, highResVideoUrl: val }
        : key==="aspect" ? {...prev[selectedWorkId],aspect:val,ratio:val==="9:16"?"portrait":val==="4:5"?"video-post":"landscape"}
        : { ...prev[selectedWorkId], [key]: val },
    }));
  };

  const handleSaveSelectedFilm = async () => {
    if (!selectedWork?.id || !drafts[selectedWork.id]) return;
    const { id } = selectedWork;
    const saving = drafts[id];
    setIsSaving(true);
    setMessage("");
    try {
      const ok = await onUpdateWork(id, saving);
      if (ok === false) { setMessage("Could not save the film. Your edits are still here."); return; }
      setDrafts((prev) => { if (prev[id] !== saving) return prev; const copy = { ...prev }; delete copy[id]; return copy; });
      setMessage("Film details saved.");
    } catch { setMessage("Could not save the film. Your edits are still here."); }
    finally { setIsSaving(false); }
  };

  const handleCreateNewFilm = async () => {
    const newFilm: Partial<VideoBlock> = {
      title: "Untitled Production Film",
      category: "Brand Film",
      workCategory: "brand",
      videoUrl: "",
      imageUrl: "",
      tab_id: (activeTabFilter !== "all" ? activeTabFilter : portfolioTabs[0]?.id) || "default",
      duration: "0:45",
      creator: "New Client",
    };
    try {
        const created = await onAddWork(newFilm);
      if (created?.id) { setSelectedWorkId(created.id); setMessage("Film added."); }
    } catch { setMessage("Could not add a film."); }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="PORTFOLIO & CURATION"
        title="Work"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              onClick={() => setTabDrawerOpen(true)}
              icon={<Layers className="w-4 h-4 text-[var(--a-accent)]" />}
            >
              Manage categories
            </Button>

            <Button
              variant="accent"
              onClick={handleCreateNewFilm}
              icon={<Plus className="w-4 h-4" />}
            >
              Add film
            </Button>
          </div>
        }
      />

      <div className="a-work-list grid gap-3">
        <section aria-label="Work catalogue" className="min-w-0 rounded-xl border border-[var(--a-line)] bg-[var(--a-surface-1)] overflow-hidden">
          <div className="a-film-filter p-3 border-b border-[var(--a-line)] space-y-2">
            <TextInput type="search" aria-label="Search films" icon={<Search className="w-4 h-4" />} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search films or clients" className="!h-10 !rounded-lg" />
            <div className="flex flex-wrap gap-2 items-center">
              <select aria-label="Portfolio category" value={activeTabFilter} onChange={(e) => setActiveTabFilter(e.target.value)} className="h-10 min-w-0 max-w-full rounded-lg px-2 border border-[var(--a-line)] bg-[var(--a-surface-2)] text-[var(--a-text)] text-sm">
                <option value="all">All categories</option>
                {portfolioTabs.map((t) => <option key={t.id} value={t.id}>{t.tab_title}</option>)}
              </select>
              <select aria-label="Film status" value={status} onChange={e=>setStatus(e.target.value)}>
                <option value="all">All status</option><option value="listed">Listed</option><option value="hidden">Hidden</option><option value="private">Confidential</option>
              </select>
              <select aria-label="Sort films" value={sort} onChange={e=>{setSort(e.target.value);setOrderMode(false);}}>
                <option value="manual">Manual</option><option value="title">Title A–Z</option><option value="year">Newest year</option>
              </select>
              <button type="button" aria-pressed={bulk} onClick={()=>{setBulk(!bulk);check([]);setOrderMode(false);}}>{bulk?"Cancel":"Select"}</button>
              {!bulk && sort==="manual" && onReorderWorks && <button type="button" aria-pressed={orderMode} disabled={Boolean(q)} title={q ? "Clear search to reorder" : undefined} onClick={() => setOrderMode(!orderMode)} className="h-10 px-2 rounded-lg border border-[var(--a-line)] text-xs disabled:opacity-60">{orderMode ? "Done ordering" : "Reorder"}</button>}
              {bulk && <><button type="button" disabled={!chosen.length||isSaving} onClick={()=>void visibility(true)}>Show ({chosen.length})</button>
                <button type="button" disabled={!chosen.length||isSaving} onClick={()=>void visibility(false)}>Hide</button></>}
              <span role="status" className="text-xs text-[var(--a-text-2)] ms-auto">{filteredWorks.length} {filteredWorks.length === 1 ? "film" : "films"}</span>
            </div>
          </div>
          {filteredWorks.length === 0 ? <div className="p-5 text-sm text-[var(--a-text-2)]">{q ? "No films match. Try a title, client or genre." : "No films in this category yet. Add a film or choose another category."}</div> :
          <ul key={start} className="list-none m-0 p-1 max-h-[min(66vh,720px)] overflow-y-auto divide-y divide-[var(--a-line)]">
            {filteredWorks.slice(start,start+batchSize).map((work, position) => {
              const idx=start+position;
              const picked = selectedWorkId === work.id;
              return <li key={work.id} draggable={reorderEnabled} onDragStart={(e) => { setDragWorkId(work.id); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", work.id); }}
                onDragOver={(e) => { if (!dragWorkId || !reorderEnabled) return; e.preventDefault(); setOverWorkId(work.id); }}
                onDragLeave={() => setOverWorkId(null)} onDragEnd={() => { setDragWorkId(null); setOverWorkId(null); }} onDrop={(e) => { e.preventDefault(); if (reorderEnabled) void handleDropWork(work.id); }}
                className={`flex items-center gap-1 ${overWorkId === work.id ? "ring-1 ring-inset ring-[var(--a-accent)]" : ""}`}>
                {reorderEnabled && <GripVertical className="w-4 h-4 shrink-0 text-[var(--a-text-2)] cursor-grab" aria-hidden="true" />}
                {bulk && <input type="checkbox" aria-label={"Select "+work.title} disabled={work.confidential} checked={checked.includes(work.id)}
                  onChange={e=>check(e.target.checked?[...checked,work.id]:checked.filter(id=>id!==work.id))}/>}
                <button type="button" onMouseEnter={()=>preview(work)} onMouseLeave={()=>preview(null)} onFocus={()=>preview(work)} onBlur={()=>preview(null)} aria-current={picked ? "true" : undefined} onClick={() => { setMessage(""); setSelectedWorkId(work.id); }}
                  className={`min-w-0 flex-1 flex items-center gap-2.5 text-left px-2 py-2 min-h-12 rounded-lg focus-visible:outline-2 focus-visible:outline-[var(--a-accent)] ${picked ? "bg-[var(--a-accent-soft)]" : "hover:bg-[var(--a-surface-2)]"}`}>
                  <span className="w-11 h-8 grid place-items-center rounded-md overflow-hidden bg-[var(--a-surface-2)] shrink-0">
                    {work.imageUrl ? <img src={work.imageUrl} alt="" loading="lazy" decoding="async" className="w-full h-full object-cover" referrerPolicy="no-referrer" /> : <Film size={16} aria-hidden="true" />}
                  </span>
                  <span className="flex-1 min-w-0"><strong className="block truncate text-sm">{work.title}</strong><span className="block text-xs text-[var(--a-text-2)] truncate">{[work.client || work.creator, work.category || "Film", work.duration].filter(Boolean).join(" · ")}</span></span>
                  {drafts[work.id] && <i className="a-dirty" title="Unsaved edits"/>}<span className="shrink-0 text-xs text-[var(--a-text-2)]">{work.confidential ? "Confidential" : work.published ? "Listed" : "Hidden"}</span>
                </button>
                {reorderEnabled && <div className="flex shrink-0">
                  <button type="button" disabled={idx === 0} aria-label={`Move ${work.title} up`} className="w-8 h-10 grid place-items-center disabled:opacity-40" onClick={() => void handleMoveWork(idx, "up")}><ArrowUp size={15} /></button>
                  <button type="button" disabled={idx === filteredWorks.length - 1} aria-label={`Move ${work.title} down`} className="w-8 h-10 grid place-items-center disabled:opacity-40" onClick={() => void handleMoveWork(idx, "down")}><ArrowDown size={15} /></button>
                </div>}
              </li>;
            })}
          </ul>}
          {filteredWorks.length>batchSize && <div className="a-work-pager">
            <button type="button" disabled={start===0} onClick={()=>setOffset(start-batchSize)}>Previous</button>
            <span>{start+1}–{Math.min(start+batchSize,filteredWorks.length)}</span>
            <button type="button" disabled={start+batchSize>=filteredWorks.length} onClick={()=>setOffset(start+batchSize)}>Next</button>
          </div>}
        </section>

        <section aria-label="Film details" ref={detailsRef} tabIndex={-1} className="min-w-0 scroll-mt-20">
          {selectedWork ? (
            <DetailPanel className="!rounded-xl !p-4 !space-y-3" columns={[
                {
                  label: "Film Title",
                  value: editFilm.title || "Untitled",
                },
                {
                  label: "Category",
                  value: editFilm.category || "Commercial",
                },
                {
                  label: "Client",
                  value: editFilm.client || editFilm.creator || "Studio",
                },
              ]}
            >
              {/* 16:9 Video / Poster Preview Frame */}
              <div className="w-full aspect-video max-h-[min(36vh,270px)] rounded-xl bg-[var(--a-surface-2)] border border-[var(--a-line)] overflow-hidden relative shadow-inner flex items-center justify-center">
                {editFilm.videoUrl ? (
                  <video
                    src={mediaUrl(editFilm.videoUrl)}
                    poster={editFilm.imageUrl && mediaUrl(editFilm.imageUrl)}
                    controls
                    preload="none"
                    playsInline
                    className="w-full h-full object-contain"
                  />
                ) : editFilm.imageUrl ? (
                  <img
                    src={mediaUrl(editFilm.imageUrl)}
                    alt=""
                    className="w-full h-full object-contain"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="text-center text-[var(--a-text-3)] p-6">
                    <Film className="w-10 h-10 mx-auto mb-2 opacity-50" />
                    <p className="text-admin-meta">No media URL assigned yet</p>
                  </div>
                )}
              </div>

              <div className="a-film-actions flex items-center gap-2 mb-3">
                <Button variant="accent" size="sm" loading={isSaving} disabled={!drafts[selectedWork.id]} onClick={handleSaveSelectedFilm} icon={<Save size={14} />}>Save details</Button>
                <button type="button" onClick={() => setSelectedWorkId("")} className="min-h-10 text-xs px-2 text-[var(--a-text-2)]">Close details</button>
                <details className="relative ms-auto group">
                  <summary className="list-none cursor-pointer min-w-10 min-h-10 grid place-items-center rounded-lg hover:bg-[var(--a-surface-2)]" aria-label="Film actions"><MoreHorizontal size={18} /></summary>
                  <button type="button" className="absolute top-full end-0 z-10 whitespace-nowrap min-h-10 px-3 rounded-lg border border-[var(--a-line)] bg-[var(--a-surface-1)] text-[var(--a-danger-text)]" onClick={async () => { if (await onDeleteWork(selectedWork.id)) setSelectedWorkId(""); }}>Delete film</button>
                </details>
              </div>
              <p role="status" className="text-xs text-[var(--a-text-2)]">{message || (drafts[selectedWork.id] ? "Unsaved changes" : "")}</p>
              <Disclosure title="Film details" defaultOpen>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Field label="Film Title" ai={{ field: "Portfolio film title", value: editFilm.title || "", onApply: (t) => handleFieldChange("title", t), context: `Category: ${editFilm.category || ""} · ${editFilm.description || ""}`, maxChars: 48 }}>
                    <TextInput
                      value={editFilm.title || ""}
                      onChange={(e) => handleFieldChange("title", e.target.value)}
                      placeholder="e.g. Prestige Synthetic Odyssey"
                    />
                  </Field>

                  <Field label="Creator credit">
                    <TextInput
                      value={editFilm.creator || ""}
                      onChange={(e) => handleFieldChange("creator", e.target.value)}
                      placeholder="e.g. United Colors of Benetton"
                    />
                  </Field>

                  <Field label="Homepage category">
                    <select className="ad-growth-control w-full" aria-label="Homepage category" value={editFilm.workCategory?.split(",")[0]?.trim().toLowerCase() || ""}
                      onChange={e=>handleFieldChange("workCategory",[e.target.value,...(editFilm.workCategory||"").split(",").slice(1).map(x=>x.trim()).filter(x=>x && x.toLowerCase()!==e.target.value)].filter(Boolean).join(", "))}>
                      <option value="">Unassigned</option>
                      {categoryOptions.map(opt=><option key={opt.value} value={opt.value}>{opt.label}</option>)}
                    </select>
                  </Field>
                  <Field label="Genre label">
                    <TextInput
                      value={editFilm.category || ""}
                      onChange={(e) => handleFieldChange("category", e.target.value)}
                      placeholder="e.g. AI Commercial, Luxury Brand Film"
                    />
                  </Field>

                  <Field label="Duration / Run Time">
                    <TextInput
                      value={editFilm.duration || ""}
                      onChange={(e) => handleFieldChange("duration", e.target.value)}
                      placeholder="e.g. 0:45, 1:12"
                    />
                  </Field>

                  <Field label="Portfolio Tab Assignment">
                    <Select
                      value={editFilm.tab_id || portfolioTabs[0]?.id || ""}
                      onChange={(val) => handleFieldChange("tab_id", val)}
                      options={portfolioTabs.map((t) => ({
                        value: t.id,
                        label: t.tab_title,
                      }))}
                    />
                  </Field>

                    <Field label="Frame / aspect">
                      <Select
                        value={editFilm.aspect || (editFilm.ratio==="portrait"?"9:16":editFilm.ratio==="video-post"?"4:5":"16:9")}
                        onChange={(val) => handleFieldChange("aspect", val)}
                        options={[
                          { value: "16:9", label: "16:9" },
                          { value: "2.39:1", label: "2.39:1 anamorphic" },
                          { value: "9:16", label: "9:16 vertical" },
                          { value: "1:1", label: "1:1" },
                          { value: "4:5", label: "4:5" },
                        ]}
                      />
                    </Field>
                </div>

              </Disclosure>
              <Disclosure title="Homepage placement and metadata">
                <div className="p-4 rounded-[1.25rem] bg-[var(--a-surface-2)] border border-[var(--a-line)] space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="font-mono text-admin-eyebrow text-[var(--a-text-3)]">ON THE HOMEPAGE</span>
                    <span
                      className={`px-2.5 py-1 rounded-full text-[0.75rem] font-mono uppercase tracking-wider border ${
                        editFilm.published && !editFilm.confidential
                          ? "bg-[var(--a-ok-bg)] text-[var(--a-ok-text)] border-[var(--a-success)]/30"
                          : "bg-[var(--a-warn-bg)] text-[var(--a-warn-text)] border-[var(--a-warning)]/30"
                      }`}
                    >
                      {editFilm.confidential ? "Confidential — never shown" : editFilm.published ? "Live on homepage" : "Hidden (not published)"}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <Toggle checked={!!editFilm.published} onChange={(c) => handleFieldChange("published", c)} label="Published" />
                    <Toggle checked={!!editFilm.confidential} onChange={(c) => handleFieldChange("confidential", c)} label="Confidential" />
                    <Toggle checked={!!editFilm.featured} onChange={(c) => handleFieldChange("featured", c)} label="Featured (shown first)" />
                  </div>
                  <p className="text-admin-meta text-[var(--a-text-3)]">
                    Only delivered, cleared work should be published. Confidential always wins: a confidential project never appears, even if published.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <Field label="Client (shown on the card)">
                      <TextInput value={editFilm.client || ""} onChange={(e) => handleFieldChange("client", e.target.value)} placeholder="e.g. CompoSecure, Studio original" />
                    </Field>
                    <Field label="Year">
                      <TextInput value={editFilm.year || ""} onChange={(e) => handleFieldChange("year", e.target.value)} placeholder="2026" />
                    </Field>
                    <fieldset className="min-w-0"><legend className="text-sm font-semibold">Homepage categories</legend>
                      <p className="text-xs text-[var(--a-text-2)] mb-1">Choose all that apply. Existing custom values are kept.</p>
                      <div className="flex flex-wrap gap-1">
                        {categoryOptions.map((option) => <label key={option.value} className="inline-flex min-h-9 items-center gap-1 px-1.5 text-xs">
                          <input type="checkbox" checked={editFilm.workCategory?.split(",").some((v) => v.trim().toLowerCase() === option.value) || false}
                            onChange={() => handleFieldChange("workCategory", toggleWorkCategory(editFilm.workCategory, option.value))} />{option.label}
                        </label>)}
                      </div>
                    </fieldset>

                  </div>
                  <Field label="Lightbox brief (2–3 lines)">
                    <TextArea value={editFilm.summary || ""} onChange={(e) => handleFieldChange("summary", e.target.value)} placeholder="What it was, who it was for, what it had to do." />
                  </Field>
                  <Field label="ROLE line" help="Empty = the default from Homepage → Selected work.">
                    <TextInput value={editFilm.role || ""} onChange={(e) => handleFieldChange("role", e.target.value)} placeholder="Direction · AI cinematography · Edit · Sound" />
                  </Field>
                  <Field label="Hover preview (short, muted, small MP4/WebM)" help="Empty = the main video is used for the hover preview.">
                    <MediaField type="video" value={editFilm.previewUrl || ""} onChange={(val) => handleFieldChange("previewUrl", val)} placeholder="/api/media/… preview clip" />
                  </Field>
                </div>
              </Disclosure>
              <Disclosure title="Master, cover and story">
                <Field label="Direct 4K Video Master URL">
                  <MediaField
                    type="video"
                    value={editFilm.videoUrl || ""}
                    onChange={(val) => handleFieldChange("videoUrl", val)}
                    onPoster={(url) => handleFieldChange("imageUrl", url)}
                    aiContext={`Portfolio film: ${editFilm.title || ""} (${editFilm.category || ""})`}
                    placeholder="Direct MP4 / WEBM video stream link"
                  />
                </Field>

                <Field label="Cover Poster Frame URL">
                  <MediaField
                    type="image"
                    value={editFilm.imageUrl || ""}
                    onChange={(val) => handleFieldChange("imageUrl", val)}
                    placeholder="Poster image still link"
                  />
                </Field>

                <Field label="Editorial Narrative / Logline" ai={{ field: "Portfolio film logline / description", value: editFilm.description || "", onApply: (t) => handleFieldChange("description", t), context: `Film: ${editFilm.title || ""} · Category: ${editFilm.category || ""} · Client/creator: ${editFilm.creator || ""}`, maxChars: 320 }}>
                  <TextArea
                    value={editFilm.description || ""}
                    onChange={(e) => handleFieldChange("description", e.target.value)}
                    placeholder="Describe the conceptual world-building and production synthesis..."
                  />
                </Field>
              </Disclosure>
            </DetailPanel>
          ) : (
            <div className="a-film-preview">
              {(() => {
                const work = hover || filteredWorks[0];
                if (!work) return <p>Choose a different filter or add a film to start.</p>;
                return <>
                  {work.imageUrl && <img src={mediaUrl(work.imageUrl)} alt="" />}
                  <div><strong>{work.title}</strong><p>{[work.client,work.category,work.duration].filter(Boolean).join(" · ")}</p></div>
                  <button type="button" className="a-publish-secondary" onClick={()=>setSelectedWorkId(work.id)}>Edit film</button>
                </>;
              })()}
            </div>
          )}
        </section>
      </div>

      {!selectedWork && message && <p role="status" className="text-sm">{message}</p>}
      {/* Tab Management Drawer */}
      <Drawer
        open={tabDrawerOpen}
        onClose={() => setTabDrawerOpen(false)}
        title="Manage portfolio categories"
        description="Create or rename collections for the curated work gallery"
      >
        <div className="space-y-4">
          <Button
            variant="accent"
            onClick={() => setAddTabModalOpen(true)}
            icon={<Plus className="w-4 h-4" />}
            className="w-full"
          >
            Create new portfolio tab
          </Button>

          <div className="space-y-3 pt-4">
            {portfolioTabs.map((tab) => (
              <div
                key={tab.id}
                className="p-4 rounded-[1.25rem] bg-[var(--a-surface-2)] border border-[var(--a-line)] flex items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1">
                  <TextInput
                    value={tab.tab_title}
                    onChange={(e) => onUpdateTab(tab.id, e.target.value)}
                    aria-label={`Name for ${tab.tab_title}`}
                    placeholder="Tab name..."
                  />
                </div>

                <details className="relative">
                  <summary aria-label={`Actions for ${tab.tab_title}`} className="list-none w-10 h-10 cursor-pointer grid place-items-center"><MoreHorizontal size={17} /></summary>
                  <button type="button" onClick={async () => { if (await onDeleteTab(tab.id) && activeTabFilter === tab.id) setActiveTabFilter("all"); }}
                    className="absolute end-0 top-full z-10 whitespace-nowrap px-3 min-h-10 rounded-lg border border-[var(--a-line)] bg-[var(--a-surface-1)] text-[var(--a-danger-text)]">Delete category</button>
                </details>
              </div>
            ))}
          </div>
        </div>
      </Drawer>

      {/* Add Tab Type Modal */}
      <Dialog
        open={addTabModalOpen}
        onClose={() => setAddTabModalOpen(false)}
        title="Create New Portfolio Tab"
        description="Select the layout format for this curated section"
      >
        <div className="grid grid-cols-2 gap-4 my-6">
          <button
            type="button"
            onClick={async () => {
              await onAddTab("video");
              setAddTabModalOpen(false);
            }}
            className="flex flex-col items-center gap-3 p-6 rounded-[1.25rem] bg-[var(--a-surface-2)] border border-[var(--a-line)] hover:border-[var(--a-accent)] text-center transition-all cursor-pointer group"
          >
            <Video className="w-8 h-8 text-[var(--a-accent)] group-hover:scale-110 transition-transform" />
            <div>
              <span className="block text-admin-label text-[var(--a-text)] font-semibold">
                Video Cinema
              </span>
              <span className="block text-admin-meta text-[var(--a-text-3)] mt-1">
                Accordion fluid player
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={async () => {
              await onAddTab("image");
              setAddTabModalOpen(false);
            }}
            className="flex flex-col items-center gap-3 p-6 rounded-[1.25rem] bg-[var(--a-surface-2)] border border-[var(--a-line)] hover:border-[var(--a-accent)] text-center transition-all cursor-pointer group"
          >
            <ImageIcon className="w-8 h-8 text-[var(--a-accent)] group-hover:scale-110 transition-transform" />
            <div>
              <span className="block text-admin-label text-[var(--a-text)] font-semibold">
                Static Visuals
              </span>
              <span className="block text-admin-meta text-[var(--a-text-3)] mt-1">
                Visual artwork grid
              </span>
            </div>
          </button>
        </div>
      </Dialog>
    </div>
  );
};

function Disclosure({ title, children, defaultOpen = false }: { title: string; children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return <div className="rounded-lg border border-[var(--a-line)]">
    <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="w-full min-h-11 px-3 flex items-center justify-between text-sm font-semibold text-left">{title}<ChevronDown size={15} aria-hidden="true" className={open ? "rotate-180" : ""} /></button>
    {open && <div className="px-3 pb-3 space-y-3">{children}</div>}
  </div>;
}

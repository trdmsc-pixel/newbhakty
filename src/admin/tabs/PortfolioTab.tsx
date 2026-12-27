import React, { useState } from "react";
import { PageHeader } from "../shell/PageHeader";
import { Button } from "../ui/Button";
import { Drawer } from "../ui/Drawer";
import { Dialog } from "../ui/Dialog";
import { Field } from "../ui/Field";
import { Toggle } from "../ui/Toggle";
import { TextInput, TextArea } from "../ui/TextInput";
import { MediaField } from "../ui/MediaField";
import { Select } from "../ui/Select";
import { Tabs } from "../ui/Tabs";
import { SettingsCard } from "../ui/smart";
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
  ArrowUp,
  ArrowDown,
  GripVertical,
  Layers,
  Save,
  Film,
  Eye,
  EyeOff,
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
  const showOne = async (work: VideoBlock, published: boolean) => {
    if (isSaving || (published && !await askConfirm(`Show “${work.title}” on the live website?`))) return;
    setIsSaving(true);
    try {
      if (!await onVisibility(portfolioWorks.map((w) => (w.id === work.id ? { ...w, published } : w)))) throw Error();
      setMessage(published ? `“${work.title}” is on the website.` : `“${work.title}” is hidden.`);
    } catch { setMessage("Could not change this film. Try again."); }
    finally { setIsSaving(false); }
  };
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
        <section aria-label="Work catalogue" className="min-w-0 rounded-[14px] border border-[var(--a-line)] bg-[var(--a-surface-1)] overflow-hidden">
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
                  <span className="w-11 h-8 grid place-items-center rounded-lg overflow-hidden bg-[var(--a-surface-2)] shrink-0">
                    {work.imageUrl ? <img src={work.imageUrl} alt="" loading="lazy" decoding="async" className="w-full h-full object-cover" referrerPolicy="no-referrer" /> : <Film size={16} aria-hidden="true" />}
                  </span>
                  <span className="flex-1 min-w-0"><strong className="block truncate text-sm">{work.title}</strong><span className="block text-xs text-[var(--a-text-2)] truncate">{[work.client || work.creator, work.category || "Film", work.duration].filter(Boolean).join(" · ")}</span></span>
                  {drafts[work.id] && <i className="a-dirty" title="Unsaved edits"/>}
                </button>
                {!reorderEnabled && !bulk && <button type="button" className="a-section-eye" disabled={work.confidential || isSaving} aria-pressed={!!work.published && !work.confidential} title={work.confidential ? "Confidential: never shown" : work.published ? "On the website" : "Hidden"} aria-label={`${work.published ? "Hide" : "Show"} ${work.title}`} onClick={() => void showOne(work, !work.published)}>{work.published && !work.confidential ? <Eye size={16} aria-hidden /> : <EyeOff size={16} aria-hidden />}</button>}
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
            <div className="a-film-editor">
              <header>
                <h2>{editFilm.title || "Untitled"}</h2>
                <p role="status">{message || (drafts[selectedWork.id] ? "Unsaved changes" : "Saved")}</p>
                <Button variant="accent" size="sm" loading={isSaving} disabled={!drafts[selectedWork.id]} onClick={handleSaveSelectedFilm} icon={<Save size={14} />}>Save</Button>
                <details className="admin-collection-actions">
                  <summary aria-label="Film actions"><MoreHorizontal size={18} /></summary>
                  <div><button type="button" onClick={() => setSelectedWorkId("")}>Close film</button>
                  <button type="button" className="text-[var(--a-danger-text)]" onClick={async () => { if (await onDeleteWork(selectedWork.id)) setSelectedWorkId(""); }}>Delete film…</button></div>
                </details>
              </header>
              <div className="a-film-cols">
                <div>
                  <MediaField type="video" label="Film" value={editFilm.videoUrl || ""} onChange={(val) => handleFieldChange("videoUrl", val)}
                    onPoster={(url) => handleFieldChange("imageUrl", url)} autoPoster={!editFilm.imageUrl} aiContext={`Portfolio film: ${editFilm.title || ""} (${editFilm.category || ""})`} />
                  <MediaField type="image" label="Cover" value={editFilm.imageUrl || ""} onChange={(val) => handleFieldChange("imageUrl", val)} />
                  <p className="a-hint">Length, shape and cover are read from the film when you add one.</p>
                </div>
                <div>
                  <SettingsCard title="On the website" startOpen>
                    <Tabs className="a-tabs-fill" label="Who can see this film" value={editFilm.confidential ? "private" : editFilm.published ? "shown" : "hidden"}
                      onChange={(v: string) => { handleFieldChange("confidential", v === "private"); if (v !== "private") handleFieldChange("published", v === "shown"); }}
                      options={[{ id: "shown", label: "Shown" }, { id: "hidden", label: "Hidden" }, { id: "private", label: "Confidential" }]} />
                    <p className="a-hint">{editFilm.confidential ? "Never appears on the website, whatever else is set." : editFilm.published ? "Visitors can see it after you save." : "Only you can see it."}</p>
                    <div className="a-switch-row mt-2.5"><span onClick={() => handleFieldChange("featured", !editFilm.featured)}>Show first</span><Toggle ariaLabel="Show first" checked={!!editFilm.featured} onChange={(c) => handleFieldChange("featured", c)} /></div>
                    <fieldset className="mt-3 min-w-0"><legend className="text-[13px] font-semibold mb-1.5">Appears under</legend>
                      <div className="a-picks">
                        {categoryOptions.map((option) => { const on = editFilm.workCategory?.split(",").some((v) => v.trim().toLowerCase() === option.value) || false;
                          return <button type="button" key={option.value} aria-pressed={on} onClick={() => handleFieldChange("workCategory", toggleWorkCategory(editFilm.workCategory, option.value))}>{option.label}</button>; })}
                      </div>
                      <p className="a-hint">The first one you pick is its main category.</p>
                    </fieldset>
                  </SettingsCard>
                  <SettingsCard title="Details" startOpen brief={[editFilm.client, editFilm.year, editFilm.duration].filter(Boolean).join(", ")}>
                    <div className="a-fields a-fields-pair">
                      <div className="col-span-full"><Field label="Title" htmlFor="film-title" ai={{ field: "Portfolio film title", value: editFilm.title || "", onApply: (t) => handleFieldChange("title", t), context: `Category: ${editFilm.category || ""} · ${editFilm.description || ""}`, maxChars: 48 }}><TextInput id="film-title" value={editFilm.title || ""} onChange={(e) => handleFieldChange("title", e.target.value)} placeholder="Name of the film" /></Field></div>
                      <Field label="Client" htmlFor="film-client"><TextInput id="film-client" value={editFilm.client || ""} onChange={(e) => handleFieldChange("client", e.target.value)} placeholder="Shown on the card" /></Field>
                      <Field label="Genre" htmlFor="film-genre"><TextInput id="film-genre" value={editFilm.category || ""} onChange={(e) => handleFieldChange("category", e.target.value)} placeholder="AI commercial" /></Field>
                      <Field label="Year" htmlFor="film-year"><TextInput id="film-year" inputMode="numeric" value={editFilm.year || ""} onChange={(e) => handleFieldChange("year", e.target.value)} placeholder={String(new Date().getFullYear())} /></Field>
                      <Field label="Length" htmlFor="film-length"><TextInput id="film-length" value={editFilm.duration || ""} onChange={(e) => handleFieldChange("duration", e.target.value)} placeholder="0:45" /></Field>
                      <div className="col-span-full"><Field label="Shape"><Tabs className="a-tabs-fill" label="Shape of the film" value={editFilm.aspect || (editFilm.ratio === "portrait" ? "9:16" : editFilm.ratio === "video-post" ? "4:5" : "16:9")} onChange={(val: string) => handleFieldChange("aspect", val)}
                        options={["16:9", "2.39:1", "1:1", "4:5", "9:16"].map((id) => ({ id, label: id }))} /></Field></div>
                    </div>
                  </SettingsCard>
                  <SettingsCard title="Story" startOpen={false} brief={editFilm.summary || editFilm.description || "Empty"}>
                    <div className="space-y-3">
                      <Field label="Short brief" htmlFor="film-brief" help="Two or three lines, shown when the film opens."><TextArea id="film-brief" rows={3} value={editFilm.summary || ""} onChange={(e) => handleFieldChange("summary", e.target.value)} placeholder="What it was, who it was for, what it had to do." /></Field>
                      <Field label="Full story" htmlFor="film-story" ai={{ field: "Portfolio film logline / description", value: editFilm.description || "", onApply: (t) => handleFieldChange("description", t), context: `Film: ${editFilm.title || ""} · Category: ${editFilm.category || ""} · Client/creator: ${editFilm.creator || ""}` }}><TextArea id="film-story" rows={3} value={editFilm.description || ""} onChange={(e) => handleFieldChange("description", e.target.value)} placeholder="What the film is about, in a few lines." /></Field>
                    </div>
                  </SettingsCard>
                  <SettingsCard title="More" startOpen={false} brief="Credits, collection, hover clip">
                    <div className="a-fields a-fields-pair">
                      <Field label="Creator credit" htmlFor="film-creator"><TextInput id="film-creator" value={editFilm.creator || ""} onChange={(e) => handleFieldChange("creator", e.target.value)} /></Field>
                      <Field label="Collection"><Select compact ariaLabel="Collection" value={editFilm.tab_id || portfolioTabs[0]?.id || ""} onChange={(val) => handleFieldChange("tab_id", val)} options={portfolioTabs.map((t) => ({ value: t.id, label: t.tab_title }))} /></Field>
                      <div className="col-span-full"><Field label="What the studio did" htmlFor="film-role" help="Empty uses the standard line from the Work settings."><TextInput id="film-role" value={editFilm.role || ""} onChange={(e) => handleFieldChange("role", e.target.value)} placeholder="Direction, AI cinematography, edit, sound" /></Field></div>
                      <div className="col-span-full"><MediaField type="video" label="Hover clip" value={editFilm.previewUrl || ""} onChange={(val) => handleFieldChange("previewUrl", val)} /><p className="a-hint">A short silent clip. Empty uses the film itself.</p></div>
                    </div>
                  </SettingsCard>
                </div>
              </div>
            </div>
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
            className="flex flex-col items-center gap-3 p-6 rounded-[1.25rem] bg-[var(--a-surface-2)] border border-[var(--a-line)] text-center cursor-pointer group"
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


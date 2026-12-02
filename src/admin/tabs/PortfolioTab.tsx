import React, { useState } from "react";
import { PageHeader } from "../shell/PageHeader";
import { InversePanel } from "../ui/InversePanel";
import { DetailPanel } from "../ui/DetailPanel";
import { ListRow } from "../ui/ListRow";
import { SegmentedPills } from "../ui/SegmentedPills";
import { SubTile } from "../ui/SubTile";
import { StickyActionBar } from "../ui/StickyActionBar";
import { Button } from "../ui/Button";
import { IconButton } from "../ui/IconButton";
import { Drawer } from "../ui/Drawer";
import { Dialog } from "../ui/Dialog";
import { Field } from "../ui/Field";
import { Toggle } from "../ui/Toggle";
import { TextInput, TextArea } from "../ui/TextInput";
import { MediaField } from "../ui/MediaField";
import { Select } from "../ui/Select";
import { VideoBlock, PortfolioTab as PortfolioTabType } from "../../types";
import { MediaAsset } from "../../context/SiteDataContext";
import {
  Plus,
  Trash2,
  Copy,
  ArrowUp,
  ArrowDown,
  GripVertical,
  Layers,
  Save,
  Film,
  Play,
  Video,
  Image as ImageIcon,
} from "lucide-react";

export interface PortfolioTabProps {
  portfolioWorks: VideoBlock[];
  portfolioTabs: PortfolioTabType[];
  onAddWork: (work: Partial<VideoBlock>) => Promise<any>;
  onUpdateWork: (id: string, updates: Partial<VideoBlock>) => Promise<any>;
  onDeleteWork: (id: string) => Promise<boolean>;
  onReorderWorks?: (works: VideoBlock[]) => Promise<boolean>;
  onAddTab: (type: "video" | "image") => Promise<any>;
  onUpdateTab: (id: string, name: string) => Promise<any>;
  onDeleteTab: (id: string) => Promise<boolean>;
  mediaAssets: MediaAsset[];
  onOpenUpload: (targetId: string) => void;
}

export const PortfolioTab: React.FC<PortfolioTabProps> = ({
  portfolioWorks,
  portfolioTabs,
  onAddWork,
  onUpdateWork,
  onDeleteWork,
  onReorderWorks,
  onAddTab,
  onUpdateTab,
  onDeleteTab,
  mediaAssets,
  onOpenUpload,
}) => {
  const [activeTabFilter, setActiveTabFilter] = useState("all");
  const [selectedWorkId, setSelectedWorkId] = useState<string>(
    portfolioWorks[0]?.id || ""
  );
  const [tabDrawerOpen, setTabDrawerOpen] = useState(false);
  const [addTabModalOpen, setAddTabModalOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [dragWorkId, setDragWorkId] = useState<string | null>(null);
  const [overWorkId, setOverWorkId] = useState<string | null>(null);

  // Filtered films
  const filteredWorks = portfolioWorks.filter((w) =>
    activeTabFilter === "all" ? true : w.tab_id === activeTabFilter
  );

  const commitFilteredOrder = async (nextFiltered: VideoBlock[]) => {
    if (!onReorderWorks) return;
    if (activeTabFilter === "all") {
      await onReorderWorks(nextFiltered);
      return;
    }
    let cursor = 0;
    const nextAll = portfolioWorks.map((w) =>
      w.tab_id === activeTabFilter ? nextFiltered[cursor++] || w : w
    );
    await onReorderWorks(nextAll);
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

  const selectedWork =
    portfolioWorks.find((w) => w.id === selectedWorkId) || filteredWorks[0] || null;

  // Local editing state for selected film
  const [editFilm, setEditFilm] = useState<Partial<VideoBlock>>({});

  React.useEffect(() => {
    if (selectedWork) {
      setEditFilm(selectedWork);
    }
  }, [selectedWork?.id]);

  const handleFieldChange = (key: keyof VideoBlock, val: any) => {
    // The site's lightbox prefers highResVideoUrl, which isn't edited separately —
    // keep it in step with the main video so a new upload/link shows everywhere.
    setEditFilm((prev) => (key === "videoUrl" ? { ...prev, videoUrl: val, highResVideoUrl: val } : { ...prev, [key]: val }));
  };

  const handleSaveSelectedFilm = async () => {
    if (!selectedWork?.id) return;
    setIsSaving(true);
    await onUpdateWork(selectedWork.id, editFilm);
    setIsSaving(false);
  };

  const handleCreateNewFilm = async () => {
    const newFilm: Partial<VideoBlock> = {
      title: "Untitled Production Film",
      category: "Brand Film",
      videoUrl: "",
      imageUrl: "",
      tab_id: portfolioTabs[0]?.id || "default",
      duration: "0:45",
      creator: "New Client",
    };
    const created = await onAddWork(newFilm);
    if (created?.id) {
      setSelectedWorkId(created.id);
    }
  };

  const tabPills = [
    { id: "all", label: "All Works", count: portfolioWorks.length },
    ...portfolioTabs.map((t) => ({
      id: t.id,
      label: t.tab_title,
      count: portfolioWorks.filter((w) => w.tab_id === t.id).length,
    })),
  ];

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="PORTFOLIO & CURATION"
        title="Selected Work & Films"
        actions={
          <div className="flex items-center gap-3">
            <Button
              variant="secondary"
              onClick={() => setTabDrawerOpen(true)}
              icon={<Layers className="w-4 h-4 text-[var(--a-accent)]" />}
            >
              Manage tabs ({portfolioTabs.length})
            </Button>

            <Button
              variant="accent"
              onClick={handleCreateNewFilm}
              icon={<Plus className="w-4 h-4" />}
            >
              Add new film
            </Button>
          </div>
        }
      />

      {/* 5 / 7 Column Master-Detail Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Master Column: InversePanel (5 columns) */}
        <div className="lg:col-span-5 relative pt-4">
          <SegmentedPills
            options={tabPills}
            activeId={activeTabFilter}
            onChange={setActiveTabFilter}
            variant="floating"
          />

          <InversePanel
            eyebrow="PRODUCTION ROSTER"
            title={`Films (${filteredWorks.length})`}
            headerBorder={true}
          >
            <div className="space-y-2 max-h-[780px] overflow-y-auto pr-1">
              {filteredWorks.length === 0 ? (
                <div className="py-12 text-center text-[var(--a-inverse-text)]/55">
                  No works configured in this tab.
                </div>
              ) : (
                filteredWorks.map((work, idx) => {
                  const isSelected = (selectedWork?.id || "") === work.id;
                  const isDragging = dragWorkId === work.id;
                  const isOver = overWorkId === work.id && dragWorkId !== work.id;

                  return (
                    <div
                      key={work.id}
                      draggable={Boolean(onReorderWorks)}
                      onDragStart={(e) => {
                        setDragWorkId(work.id);
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/plain", work.id);
                      }}
                      onDragOver={(e) => {
                        if (!dragWorkId) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "move";
                        if (overWorkId !== work.id) setOverWorkId(work.id);
                      }}
                      onDragLeave={() => {
                        if (overWorkId === work.id) setOverWorkId(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        handleDropWork(work.id);
                      }}
                      onDragEnd={() => {
                        setDragWorkId(null);
                        setOverWorkId(null);
                      }}
                      className={`group/row flex items-center gap-1.5 rounded-full transition-all ${
                        isDragging ? "opacity-45 scale-[0.98]" : ""
                      } ${isOver ? "ring-2 ring-[var(--a-accent)]" : ""}`}
                    >
                      {onReorderWorks && (
                        <span
                          className="pl-2 pr-0.5 cursor-grab active:cursor-grabbing opacity-35 group-hover/row:opacity-75 transition-opacity shrink-0"
                          title="Drag to reorder"
                          aria-hidden="true"
                        >
                          <GripVertical className="w-4 h-4 text-[var(--a-inverse-text)]" />
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={async (e) => {
                          e.stopPropagation();
                          const ok = await onDeleteWork(work.id);
                          if (ok && selectedWork?.id === work.id) setSelectedWorkId("");
                        }}
                        className="w-8 h-8 shrink-0 rounded-full flex items-center justify-center text-[var(--a-danger-text,#E5484D)] opacity-50 group-hover/row:opacity-100 hover:bg-[rgba(229,72,77,0.12)] transition"
                        title={`Delete ${work.title}`}
                        aria-label={`Delete ${work.title}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                      <ListRow
                        id={work.id}
                        className="flex-1 min-w-0"
                        primary={work.title}
                        secondary={`${work.category || "Film"} · ${
                          work.duration || "0:30"
                        }`}
                        isSelected={isSelected}
                        onClick={() => setSelectedWorkId(work.id)}
                        avatar={
                          work.imageUrl ? (
                            <img
                              src={work.imageUrl}
                              alt=""
                              className="w-full h-full object-cover"
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <Film className="w-5 h-5 text-current opacity-60" />
                          )
                        }
                        badge={{
                          status: isSelected ? "inverse" : "draft",
                          label: work.confidential ? "Confidential" : work.published ? "Live" : "Hidden",
                        }}
                        value={
                          onReorderWorks ? (
                            <span
                              className="inline-flex items-center gap-0.5 shrink-0"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <span
                                role="button"
                                tabIndex={idx === 0 ? -1 : 0}
                                aria-label={`Move ${work.title} up`}
                                aria-disabled={idx === 0}
                                title="Move up"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (idx > 0) handleMoveWork(idx, "up");
                                }}
                                onKeyDown={(e) => {
                                  if ((e.key === "Enter" || e.key === " ") && idx > 0) {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    handleMoveWork(idx, "up");
                                  }
                                }}
                                className={`w-6 h-6 rounded-full inline-flex items-center justify-center transition-colors ${
                                  idx === 0
                                    ? "opacity-25 cursor-not-allowed"
                                    : isSelected
                                      ? "hover:bg-black/10 text-[var(--a-text-2)] cursor-pointer"
                                      : "hover:bg-white/15 text-[var(--a-inverse-text)]/70 cursor-pointer"
                                }`}
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </span>
                              <span
                                role="button"
                                tabIndex={idx === filteredWorks.length - 1 ? -1 : 0}
                                aria-label={`Move ${work.title} down`}
                                aria-disabled={idx === filteredWorks.length - 1}
                                title="Move down"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (idx < filteredWorks.length - 1) handleMoveWork(idx, "down");
                                }}
                                onKeyDown={(e) => {
                                  if ((e.key === "Enter" || e.key === " ") && idx < filteredWorks.length - 1) {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    handleMoveWork(idx, "down");
                                  }
                                }}
                                className={`w-6 h-6 rounded-full inline-flex items-center justify-center transition-colors ${
                                  idx === filteredWorks.length - 1
                                    ? "opacity-25 cursor-not-allowed"
                                    : isSelected
                                      ? "hover:bg-black/10 text-[var(--a-text-2)] cursor-pointer"
                                      : "hover:bg-white/15 text-[var(--a-inverse-text)]/70 cursor-pointer"
                                }`}
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </span>
                            </span>
                          ) : undefined
                        }
                      />
                    </div>
                  );
                })
              )}
            </div>
          </InversePanel>
        </div>

        {/* Right Detail Column: DetailPanel (7 columns) */}
        <div className="lg:col-span-7">
          {selectedWork ? (
            <DetailPanel
              columns={[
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
                  value: editFilm.creator || "Studio",
                },
              ]}
            >
              {/* 16:9 Video / Poster Preview Frame */}
              <div className="w-full aspect-video rounded-[1.25rem] bg-[var(--a-surface-2)] border border-[var(--a-line)] overflow-hidden relative shadow-inner flex items-center justify-center">
                {editFilm.videoUrl ? (
                  <video
                    src={editFilm.videoUrl}
                    poster={editFilm.imageUrl}
                    controls
                    playsInline
                    className="w-full h-full object-contain"
                  />
                ) : editFilm.imageUrl ? (
                  <img
                    src={editFilm.imageUrl}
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

              {/* SubTile quick metrics */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <SubTile
                  label="Category"
                  value={editFilm.category || "Brand Film"}
                />
                <SubTile
                  label="Duration"
                  value={editFilm.duration || "0:45"}
                />
                <SubTile
                  label="Creator"
                  value={editFilm.creator || "Studio"}
                />
                <SubTile
                  label="Format"
                  value={editFilm.ratio || "landscape"}
                />
              </div>

              {/* Editable Fields */}
              <div className="space-y-4 pt-2">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Field label="Film Title" ai={{ field: "Portfolio film title", value: editFilm.title || "", onApply: (t) => handleFieldChange("title", t), context: `Category: ${editFilm.category || ""} · ${editFilm.description || ""}`, maxChars: 48 }}>
                    <TextInput
                      value={editFilm.title || ""}
                      onChange={(e) => handleFieldChange("title", e.target.value)}
                      placeholder="e.g. Prestige Synthetic Odyssey"
                    />
                  </Field>

                  <Field label="Client / Creator">
                    <TextInput
                      value={editFilm.creator || ""}
                      onChange={(e) => handleFieldChange("creator", e.target.value)}
                      placeholder="e.g. United Colors of Benetton"
                    />
                  </Field>

                  <Field label="Category / Genre">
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

                  <Field label="Aspect Ratio Format">
                    <Select
                      value={editFilm.ratio || "landscape"}
                      onChange={(val) => handleFieldChange("ratio", val as any)}
                      options={[
                        { value: "landscape", label: "Landscape (16:9 Cinema)" },
                        { value: "portrait", label: "Portrait (9:16 Vertical)" },
                        { value: "video-post", label: "Video Post (4:5 Social)" },
                      ]}
                    />
                  </Field>
                </div>

                {/* Homepage v2 visibility & metadata */}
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
                    <Field label="Work category (homepage filter)" help="Matches the filter chips in Homepage → Selected work. Several? Separate with commas.">
                      <TextInput value={editFilm.workCategory || ""} onChange={(e) => handleFieldChange("workCategory", e.target.value)} placeholder="brand, trailers, epics, music, documentary" />
                    </Field>
                    <Field label="Frame / aspect">
                      <Select
                        value={editFilm.aspect || "16:9"}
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
                  <Field label="Film summary" help="Used in the gallery, public film page and its search and social descriptions.">
                    <TextArea value={editFilm.summary || ""} onChange={(e) => handleFieldChange("summary", e.target.value)} placeholder="What it was, who it was for, what it had to do." />
                  </Field>
                  <Field label="ROLE line" help="Empty = the default from Homepage → Selected work.">
                    <TextInput value={editFilm.role || ""} onChange={(e) => handleFieldChange("role", e.target.value)} placeholder="Direction · AI cinematography · Edit · Sound" />
                  </Field>
                  <Field label="Hover preview (short, muted, small MP4/WebM)" help="Empty = the main video is used for the hover preview.">
                    <MediaField type="video" value={editFilm.previewUrl || ""} onChange={(val) => handleFieldChange("previewUrl", val)} placeholder="/api/media/… preview clip" />
                  </Field>
                </div>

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
              </div>

              {/* Sticky Action Bar */}
              <StickyActionBar
                summaries={[
                  {
                    label: "Selected Film",
                    value: editFilm.title || "Untitled",
                  },
                  {
                    label: "Tab",
                    value:
                      portfolioTabs.find((t) => t.id === editFilm.tab_id)?.tab_title ||
                      "Default",
                  },
                ]}
                actions={
                  <div className="flex items-center gap-2">
                    <IconButton
                      label="Delete Film"
                      variant="danger"
                      onClick={() => onDeleteWork(selectedWork.id)}
                    >
                      <Trash2 className="w-5 h-5" />
                    </IconButton>

                    <Button
                      variant="accent"
                      loading={isSaving}
                      onClick={handleSaveSelectedFilm}
                      icon={<Save className="w-4 h-4" />}
                    >
                      {isSaving ? "Saving..." : "Save film"}
                    </Button>
                  </div>
                }
              />
            </DetailPanel>
          ) : (
            <div className="rounded-[1.75rem] bg-[var(--a-surface-1)] border border-[var(--a-line)] p-12 text-center text-[var(--a-text-3)]">
              No film selected. Click an item on the left or add a new film.
            </div>
          )}
        </div>
      </div>

      {/* Tab Management Drawer */}
      <Drawer
        open={tabDrawerOpen}
        onClose={() => setTabDrawerOpen(false)}
        title="Portfolio Tabs Management"
        description="Create, reorder, or rename categories for the curated work gallery"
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
                    placeholder="Tab name..."
                  />
                </div>

                <IconButton
                  label="Delete Tab"
                  variant="danger"
                  onClick={() => onDeleteTab(tab.id)}
                >
                  <Trash2 className="w-4 h-4" />
                </IconButton>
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

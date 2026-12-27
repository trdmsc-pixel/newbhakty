import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, Search, Upload, X } from "lucide-react";
import { Tabs } from "./Tabs";
import type { LibAsset } from "../mediaDuplicate";
import { groupMedia, matchesMedia, mediaIdentity, type AssetGroup } from "../mediaCatalogue";
import { MediaWindow } from "./MediaWindow";
import { MediaThumb } from "./MediaTile";

/** Pick a file from the gallery, or add a new one to it on the spot. */
export const LibraryPicker: React.FC<{
  assets: LibAsset[];
  type: "image" | "video" | "auto";
  /** Which kind to show first when both are allowed. */
  prefer?: "image" | "video";
  current?: string;
  onUpload?: (file: File) => void;
  onPick: (a: LibAsset) => void;
  onClose: () => void;
}> = ({ assets, type, prefer, current, onPick, onUpload, onClose }) => {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<"all" | "image" | "video">(type === "auto" ? prefer || "all" : type);
  const modal = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const titleId = React.useId();
  useEffect(() => {
    const node = modal.current;
    const prior = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!node) return;
    node.showModal();
    search.current?.focus();
    return () => { node.close(); prior?.focus(); };
  }, []);
  const list = useMemo(() => groupMedia(assets.filter((a) => kind === "all" || a.type === kind)).filter((group) => matchesMedia(group, q.trim().toLowerCase())), [assets, kind, q]);
  return <dialog ref={modal} aria-labelledby={titleId} onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    onKeyDown={(event) => { if (event.key === "Escape") event.stopPropagation(); }}
    style={{ width: "min(calc(100% - 2rem), 850px)" }}
    className="m-auto p-0 max-h-[90dvh] overflow-auto rounded-[14px] border border-[var(--a-line)] bg-[var(--a-surface-1)] text-[var(--a-text)] backdrop:bg-black/55">
    <div className="p-4" onDragOver={(e) => { if (onUpload) e.preventDefault(); }} onDrop={(e) => { const f = e.dataTransfer.files?.[0]; if (onUpload && f) { e.preventDefault(); onUpload(f); } }}>
      <div className="flex flex-wrap gap-2 items-center justify-between mb-2">
        <h3 className="text-base font-semibold" id={titleId}>Gallery</h3>
        <button type="button" onClick={onClose} aria-label="Close media picker" className="w-10 h-10 grid place-items-center rounded-lg hover:bg-[var(--a-surface-2)]"><X size={17} /></button>
      </div>
      <div className="flex flex-wrap gap-2 mb-3">
        <label className="relative flex-1 min-w-36"><Search size={15} className="absolute left-2.5 top-3" aria-hidden="true" /><input ref={search} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search files" aria-label="Search library files" className="h-10 pl-8 pr-2 w-full rounded-lg bg-[var(--a-surface-2)] border border-[var(--a-line)] text-sm" /></label>
        {type === "auto" && <Tabs label="Show" value={kind} onChange={setKind} options={[{ id: "all", label: "All" }, { id: "image", label: "Images" }, { id: "video", label: "Videos" }]} />}
        {onUpload && <><button type="button" className="a-media-new" onClick={() => file.current?.click()}><Upload size={15} aria-hidden="true" /> Upload new</button>
          <input ref={file} type="file" hidden accept={type === "auto" ? "image/*,video/*" : `${type}/*`} onChange={(e) => { const f = e.target.files?.[0]; if (f) onUpload(f); }} /></>}
      </div>
      <p role="status" className="mb-2 text-xs text-[var(--a-text-2)]">{list.length === 0 ? assets.length ? "Nothing matches. Try another word, or upload a new file." : "Your gallery is empty. Upload the first file." : `${list.length} ${list.length === 1 ? "file" : "files"} · newest first`}</p>
      {list.length > 0 && <MediaWindow<AssetGroup> items={list} itemKey={(g) => g.identity} resetKey={kind + q} rowHeight={122} minWidth={144} label="Matching files" render={({ asset, identity, aliases }) => {
        const selected = current ? mediaIdentity(current) === identity : false;
        return <button type="button" onClick={() => onPick(asset)} className={`w-full h-full text-left grid grid-rows-[1fr_auto] gap-1 p-1 rounded-lg border ${selected ? "border-[var(--a-accent)]" : "border-[var(--a-line)] hover:border-[var(--a-line-strong)]"}`} aria-label={`Use ${asset.name}${selected ? ", selected" : ""}`}>
          <MediaThumb asset={asset} />
          <span className="px-1 flex gap-1 items-center text-xs min-w-0"><span className="truncate me-auto">{asset.name}</span>{aliases.length > 0 && <span className="shrink-0" title="Other names for this file">+{aliases.length}</span>}{selected && <Check size={14} aria-hidden="true" />}</span>
        </button>;
      }} />}
    </div>
  </dialog>;
};

import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Film, Image as ImageIcon, Search, X } from "lucide-react";
import type { LibAsset } from "../mediaDuplicate";
import { drivePoster, mediaUrl } from "../../home/useHome";

/** Pick a file that's already in the media library (no re-upload). */
export const LibraryPicker: React.FC<{
  assets: LibAsset[];
  type: "image" | "video" | "auto";
  current?: string;
  onPick: (a: LibAsset) => void;
  onClose: () => void;
}> = ({ assets, type, current, onPick, onClose }) => {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<"all" | "image" | "video">(type === "auto" ? "all" : type);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  const list = useMemo(() => {
    const seen = new Set<string>();
    return assets
      .filter((a) => (kind === "all" || a.type === kind) && (!q || a.name.toLowerCase().includes(q.toLowerCase())))
      .filter((a) => (seen.has(a.url) ? false : (seen.add(a.url), true)));
  }, [assets, kind, q]);
  const host = (typeof document !== "undefined" && (document.querySelector(".tcs-admin") as HTMLElement)) || document.body;
  return createPortal(
    <div className="fixed inset-0 z-[300] flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-full max-w-4xl max-h-[85vh] flex flex-col rounded-[24px] border border-[var(--a-line)] bg-[var(--a-surface-1)] shadow-2xl overflow-hidden">
        <div className="flex items-center gap-3 p-4 border-b border-[var(--a-line)]">
          <h3 className="text-[15px] font-semibold text-[var(--a-text-1)] mr-auto">Choose from media library</h3>
          {type === "auto" && (
            <div className="inline-flex p-1 rounded-full bg-[var(--a-surface-2)] text-[12px] font-semibold">
              {(["all", "video", "image"] as const).map((k) => (
                <button key={k} type="button" onClick={() => setKind(k)} className={`px-3 h-7 rounded-full capitalize ${kind === k ? "bg-[var(--a-surface-1)] text-[var(--a-text-1)] shadow-sm" : "text-[var(--a-text-3)]"}`}>
                  {k}
                </button>
              ))}
            </div>
          )}
          <label className="relative">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--a-text-3)]" />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search files" className="h-9 pl-8 pr-3 rounded-full bg-[var(--a-surface-2)] border border-[var(--a-line)] text-[13px] text-[var(--a-text-1)] outline-none w-44" />
          </label>
          <button type="button" onClick={onClose} aria-label="Close" className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-[var(--a-surface-2)] text-[var(--a-text-2)]">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="overflow-y-auto p-4 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
          {list.length === 0 && <p className="col-span-full text-center py-12 text-[13px] text-[var(--a-text-3)]">No {kind === "all" ? "files" : `${kind}s`} in the library{q ? " match" : " yet"}.</p>}
          {list.map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => onPick(a)}
              className={`group text-left rounded-[16px] border overflow-hidden bg-[var(--a-surface-2)] transition hover:-translate-y-0.5 hover:shadow-lg ${current === a.url ? "border-[var(--a-accent)] ring-2 ring-[var(--a-accent)]" : "border-[var(--a-line)]"}`}
            >
              <div className="aspect-video bg-black/80 relative flex items-center justify-center overflow-hidden">
                {a.type === "video" ? (
                  /drive\.google/.test(a.url) ? (
                    <img src={drivePoster(a.url) || ""} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                  ) : (
                    <video src={`${mediaUrl(a.url)}#t=0.5`} muted preload="metadata" playsInline className="w-full h-full object-cover" />
                  )
                ) : (
                  <img src={mediaUrl(a.url)} alt="" loading="lazy" className="w-full h-full object-cover" />
                )}
                <span className="absolute top-2 left-2 w-6 h-6 rounded-full bg-black/55 text-white flex items-center justify-center">
                  {a.type === "video" ? <Film className="w-3.5 h-3.5" /> : <ImageIcon className="w-3.5 h-3.5" />}
                </span>
              </div>
              <p className="px-3 py-2 text-[12px] font-medium truncate text-[var(--a-text-1)]">{a.name}</p>
            </button>
          ))}
        </div>
      </div>
    </div>,
    host
  );
};

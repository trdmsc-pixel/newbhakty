import React, { useContext } from "react";
import { Film, Image as ImageIcon } from "lucide-react";
import { drivePoster, mediaUrl } from "../../home/useHome";
import type { LibAsset } from "../mediaDuplicate";
import { MediaUploadContext } from "../mediaContext";

/** A video shows the cover saved with it, or else its own first frame (only the start of the file is read). */
export function MediaThumb({ asset }: { asset: LibAsset }) {
  const { assets = [] } = useContext(MediaUploadContext);
  const video = asset.type === "video";
  const cover = video ? `${asset.name.replace(/\.[^.]+$/, "")}_poster.jpg`.toLowerCase() : "";
  const poster = video ? drivePoster(asset.url) || mediaUrl(assets.find((a) => a.type === "image" && a.name.toLowerCase() === cover)?.url || "") : mediaUrl(asset.url);
  const drawn = !video && /\.(png|svg)(\?|#|$)/i.test(asset.url);
  const Icon = asset.type === "video" ? Film : ImageIcon;
  return <span className="relative h-full w-full bg-[var(--a-surface-2)] overflow-hidden rounded-md grid place-items-center" aria-hidden="true">
    {!(drawn && poster) && <Icon className="w-4 h-4 text-[var(--a-text-2)]" />}
    {poster && <img src={poster} alt="" loading="lazy" decoding="async" className={`absolute inset-0 w-full h-full ${drawn ? "object-contain p-2" : "object-cover"}`} referrerPolicy="no-referrer" onError={(event) => { event.currentTarget.style.display = "none"; }} />}
    {video && !poster && /^(\/|https:)/.test(asset.url) && !/youtu|vimeo/.test(asset.url) && <video src={`${mediaUrl(asset.url)}#t=0.1`} preload="metadata" muted playsInline tabIndex={-1} className="absolute inset-0 w-full h-full object-cover" />}
    {video && <i className="a-media-kind"><Film size={12} /></i>}
  </span>;
}

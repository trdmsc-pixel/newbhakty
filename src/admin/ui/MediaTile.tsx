import React from "react";
import { Film, Image as ImageIcon } from "lucide-react";
import { drivePoster, mediaUrl } from "../../home/useHome";
import type { LibAsset } from "../mediaDuplicate";

/** Grid and picker tiles intentionally fetch no video bytes until the file is opened. */
export function MediaThumb({ asset }: { asset: LibAsset }) {
  const poster = asset.type === "video" ? drivePoster(asset.url) : mediaUrl(asset.url);
  const Icon = asset.type === "video" ? Film : ImageIcon;
  return <span className="relative h-full w-full bg-[var(--a-surface-2)] overflow-hidden rounded-md grid place-items-center" aria-hidden="true">
    <Icon className="w-4 h-4 text-[var(--a-text-2)]" />
    {poster && <img src={poster} alt="" loading="lazy" decoding="async" className="absolute inset-0 w-full h-full object-cover" referrerPolicy="no-referrer" onError={(event) => { event.currentTarget.style.display = "none"; }} />}
  </span>;
}

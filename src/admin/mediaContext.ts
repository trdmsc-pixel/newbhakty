import { createContext } from "react";
import type { LibAsset } from "./mediaDuplicate";

/** Lets every media box in the admin share one gallery: each upload lands in it, and it can be picked from anywhere. */
export const MediaUploadContext = createContext<{
  onUploaded?: (name: string, url: string, kind: "image" | "video") => void | Promise<unknown>;
  /** The gallery, also used to spot re-uploads of the same file. */
  assets?: LibAsset[];
  /** Project videos that were never added to the gallery, so they can still be picked. */
  extra?: LibAsset[];
  /** Removes a gallery file without prompting; false if it's still used somewhere. */
  removeAsset?: (id: string) => Promise<boolean>;
}>({});

export const looksLikeVideo = (url: string) => /\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(url) || /youtu\.?be|vimeo\.com|drive\.google\.com/i.test(url);
export const looksLikeImage = (url: string) => /\.(png|jpe?g|webp|avif|gif|svg)(\?|#|$)/i.test(url);

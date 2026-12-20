import type { LibAsset } from "./mediaDuplicate";
import type { BrandLogo, Testimonial } from "../context/SiteDataContext";
import type { VideoBlock } from "../types";

const SITE_HOST = /^https?:\/\/(?:www\.)?thechantingstudio\.in(?=\/)/i;
/** Normalize first-party stored URLs only; signed external URLs must stay distinct. */
export function mediaIdentity(url: string): string {
  const normalized = url.trim().replace(SITE_HOST, "");
  return normalized.startsWith("/api/media/") ? normalized.split(/[?#]/, 1)[0] : normalized;
}
export interface AssetGroup<T extends LibAsset = LibAsset> { asset: T; aliases: T[]; identity: string; }
export function groupMedia<T extends LibAsset>(assets: T[]): AssetGroup<T>[] {
  const groups = new Map<string, AssetGroup<T>>();
  for (const asset of assets) {
    const key = mediaIdentity(asset.url) || asset.id;
    const group = groups.get(key);
    if (group) group.aliases.push(asset);
    else groups.set(key, { asset, aliases: [], identity: key });
  }
  return [...groups.values()];
}

export function matchesMedia(group: AssetGroup, search: string) {
  return !search || [group.asset, ...group.aliases].some((asset) =>
    asset.name.toLowerCase().includes(search) || asset.url.toLowerCase().includes(search));
}

export function mediaUsage(settings: Record<string, string>, works: VideoBlock[], brands: BrandLogo[], testimonials: Testimonial[]) {
  const index = new Map<string, Set<string>>();
  function add(url: unknown, where: string) {
    if (typeof url !== "string" || !/^(https?:\/\/|\/api\/media\/)/i.test(url.trim())) return;
    const key = mediaIdentity(url);
    if (!index.has(key)) index.set(key, new Set());
    index.get(key)?.add(where);
  }
  function fields(data: unknown, label: string, depth = 0) {
    if (depth > 7 || !data) return;
    if (typeof data === "string") { add(data, label); return; }
    if (typeof data === "object") Object.values(data).forEach((item) => fields(item, label, depth + 1));
  }
  Object.entries(settings).forEach(([key, value]) => {
    if (!value || typeof value !== "string") return;
    if (/^[{[]/.test(value.trim())) {
      try { fields(JSON.parse(value), "Site setting: " + key); } catch { /* Invalid legacy setting. */ }
    } else add(value, "Site setting: " + key);
  });
  works.forEach((work) => {
    [[work.videoUrl, "video"], [work.highResVideoUrl, "master"], [work.imageUrl, "cover"], [work.previewUrl, "hover preview"]].forEach(([url, field]) => add(url, `Work: ${work.title} (${field})`));
  });
  brands.forEach((brand) => add(brand.url, "Brand: " + brand.name));
  testimonials.forEach((testimonial) => add(testimonial.video_url, "Testimonial: " + testimonial.client_name));
  return index;
}

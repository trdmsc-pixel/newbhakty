import { HOME_DEFAULTS } from "../../src/home/schema.js";

export const origin = "https://www.thechantingstudio.in";
export const pages = {
  home: { path: "/", label: "Homepage", title: "hp_seo_title", description: "hp_seo_description", image: "og_image_url" },
  brand: { path: "/brand-films", label: "Brand Films", title: "hp_v_brand_title", description: "hp_v_brand_desc", image: "hp_v_brand_share_image" },
  epic: { path: "/epic-cinema", label: "Epic Cinema", title: "hp_v_epic_title", description: "hp_v_epic_desc", image: "hp_v_epic_share_image" },
  thanks: { path: "/thank-you", label: "Thank you", title: "hp_thankyou_title", description: "hp_thankyou_description", image: "og_image_url" },
} as const;
export type PageId = keyof typeof pages;
export function getMetadata(id: PageId, read: (key: string) => string | undefined) {
  const page = pages[id];
  const value = (key: string) => read(key)?.trim() || HOME_DEFAULTS[key] || "";
  let image = origin + "/og.jpg";
  for (const source of [read(page.image), read("og_image_url")]) {
    if (!source?.trim()) continue;
    try {
      const url = new URL(source, origin);
      if (url.protocol === "https:" && !url.username && !url.password) { image = url.href; break; }
    } catch { /* Try the shared image. */ }
  }
  return { title: value(page.title), description: value(page.description), image, url: origin + page.path };
}

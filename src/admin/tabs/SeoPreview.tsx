import React, { useState } from "react";
import { HOME_DEFAULTS } from "../../home/schema";
export const seoEditablePages = {
  home: { label: "Homepage", path: "/", title: "hp_seo_title", description: "hp_seo_description" },
  brand: { label: "Brand Films", path: "/brand-films", title: "hp_v_brand_title", description: "hp_v_brand_desc" },
  epic: { label: "Epic Cinema", path: "/epic-cinema", title: "hp_v_epic_title", description: "hp_v_epic_desc" },
};
export type PageId = keyof typeof seoEditablePages;
const pages = seoEditablePages;
function getMetadata(id: PageId, read: (key: string) => string | undefined) {
  const page = pages[id];
  return { title: read(page.title) ?? HOME_DEFAULTS[page.title], description: read(page.description) ?? HOME_DEFAULTS[page.description], url: "https://www.thechantingstudio.in" + page.path };
}
import { Field } from "../ui/Field";
import { TextArea, TextInput } from "../ui/TextInput";

type Metadata = ReturnType<typeof getMetadata>;
export function SeoPreview({ settings, change, pageId }: { settings: Record<string, string>; change: (key: string, value: string) => void; pageId?: PageId }) {
  const [choice, select] = useState<PageId>("home");
  const id=pageId || choice;
  const [published, setPublished] = useState<{ id: PageId; data?: Metadata; error?: string }>();
  const page = pages[id];
  const draft = getMetadata(id, k => settings[k]);
  const duplicate = Object.entries(pages).filter(([key]) => key !== id).filter(([key]) => {
    const other = getMetadata(key as PageId, k => settings[k]);
    return other.title.toLowerCase() === draft.title.toLowerCase() || other.description.toLowerCase() === draft.description.toLowerCase();
  });
  async function check() {
    setPublished({ id });
    try {
      const response = await fetch(page.path, { cache: "no-store" });
      if (!response.ok) throw Error();
      const html = new DOMParser().parseFromString(await response.text(), "text/html");
      const content = (selector: string) => html.querySelector(selector)?.getAttribute("content") || "";
      setPublished({ id, data: { title: html.title, description: content('meta[name="description"]'), url: html.querySelector('link[rel="canonical"]')?.getAttribute("href") || "" } });
    } catch { setPublished({ id, error: "Could not read the public page. Try again." }); }
  }
  const live = published?.id === id ? published : undefined;
  const mismatches = live?.data ? (Object.keys(draft) as (keyof Metadata)[]).filter(key => draft[key] !== live.data![key]) : [];
  return <section className="rounded-3xl border border-[var(--a-line)] p-5 space-y-4">
    <div className="flex flex-wrap items-center gap-3 justify-between">
      <h2 className="text-admin-h3 font-semibold">Search & sharing preview</h2>
      {!pageId && <select aria-label="Preview page" className="rounded-xl bg-[var(--a-surface-2)] p-2" value={id} onChange={e => select(e.target.value as PageId)}>
        {Object.entries(pages).map(([key, p]) => <option key={key} value={key}>{p.label}</option>)}
      </select>}
    </div>
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="space-y-3">
        <Field label={`Search title · ${draft.title.length} characters`} ai={{field:"SEO title",mode:"seo_title",value:draft.title,context:page.label+" page. Current search description: "+draft.description,onApply:text=>change(page.title,text)}}><TextInput value={draft.title} onChange={e=>change(page.title,e.target.value)} /></Field>
        <Field label={`Search description · ${draft.description.length} characters`} ai={{field:"SEO description",mode:"seo_description",value:draft.description,context:page.label+" page. Current search title: "+draft.title,onApply:text=>change(page.description,text)}}><TextArea value={draft.description} onChange={e=>change(page.description,e.target.value)} /></Field>
      </div>
      <div className="space-y-3 min-w-0">
        <p className="text-sm break-all">{draft.url}</p>
        <p className="text-xl text-[var(--a-blue)] break-words">{draft.title}</p><p className="text-sm break-words">{draft.description}</p>

        <p className="text-xs">Illustrative draft preview. The deployed HTML can retain build-time defaults, so check the published HTML after a change. Search engines can choose different wording.</p>
      </div>
    </div>
    {duplicate.map(([key,p]) => <p key={key}>Title or description also used on {p.label}.</p>)}
    <button type="button" className="rounded-full border border-[var(--a-line)] px-4 py-2" onClick={check}>Check published HTML</button>
    {live && <p role="status">{live.error || (!live.data ? "Checking…" : mismatches.length ? "Published values differ from this draft: " + mismatches.join(", ") + ". The public HTML can differ from the settings loaded by the browser." : "The published title, description and canonical URL match this draft.")}</p>}
  </section>;
}

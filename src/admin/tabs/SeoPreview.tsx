import React, { useState } from "react";
import { HOME_DEFAULTS } from "../../home/schema";
import { pageSeo, socialImage } from "../../home/pageSeo";
export const seoEditablePages = pageSeo;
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
  const image=settings[page.image] ?? HOME_DEFAULTS[page.image];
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
  return <section className="space-y-3">
    <div className="flex flex-wrap items-center gap-3 justify-between">
      <h2 className="text-admin-h3 font-semibold">Search & sharing preview</h2>
      {!pageId && <select aria-label="Preview page" className="rounded-xl bg-[var(--a-surface-2)] p-2" value={id} onChange={e => select(e.target.value as PageId)}>
        {Object.entries(pages).map(([key, p]) => <option key={key} value={key}>{p.label}</option>)}
      </select>}
    </div>
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="space-y-3">
        <Field htmlFor="seo-title" label={`Search title · ${draft.title.length} characters`} ai={{field:"SEO title",mode:"seo_title",value:draft.title,context:page.label+" page. Current search description: "+draft.description,onApply:text=>change(page.title,text)}}><TextInput id="seo-title" value={draft.title} onChange={e=>change(page.title,e.target.value)} /></Field>
        <Field htmlFor="seo-description" label={`Search description · ${draft.description.length} characters`} ai={{field:"SEO description",mode:"seo_description",value:draft.description,context:page.label+" page. Current search title: "+draft.title,onApply:text=>change(page.description,text)}}><TextArea id="seo-description" value={draft.description} onChange={e=>change(page.description,e.target.value)} /></Field>
      </div>
      <div className="space-y-3 min-w-0">
        <Field label="Social image URL" htmlFor="seo-image"><TextInput id="seo-image" value={image} onChange={e=>change(page.image,e.target.value)}/></Field>
        <label className="flex gap-2 items-center">
          <input type="checkbox" disabled={!page.index} checked={!!page.index && settings[page.index]!=="false"} onChange={e=>change(page.index,String(e.target.checked))} />
          {page.index ? "Allow search indexing" : "Confirmation pages stay out of search"}
        </label>
        <p className="text-xs break-all">Open Graph · {socialImage(image)}</p>
        <p className="text-sm break-all">{draft.url}</p>
        <p className="text-xl text-[var(--a-blue)] break-words">{draft.title}</p><p className="text-sm break-words">{draft.description}</p>

        <p className="text-xs">The browser applies published settings. Social crawlers may use the original HTML. Check the deployed page below.</p>
      </div>
    </div>
    {duplicate.map(([key,p]) => <p key={key}>Title or description also used on {p.label}.</p>)}
    <button type="button" className="rounded-full border border-[var(--a-line)] px-4 py-2" onClick={check}>Check published HTML</button>
    {live && <p role="status">{live.error || (!live.data ? "Checking…" : mismatches.length ? "Published values differ from this draft: " + mismatches.join(", ") + ". The public HTML can differ from the settings loaded by the browser." : "The published title, description and canonical URL match this draft.")}</p>}
  </section>;
}

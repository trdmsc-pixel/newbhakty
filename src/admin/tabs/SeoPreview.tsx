import React, { useState } from "react";
import { getMetadata, pages, type PageId } from "../../../lib/seo/pages";
import { TextArea, TextInput } from "../ui/TextInput";

type Metadata = ReturnType<typeof getMetadata>;
export function SeoPreview({ settings, change }: { settings: Record<string, string>; change: (key: string, value: string) => void }) {
  const [id, select] = useState<PageId>("home");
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
      setPublished({ id, data: { title: html.title, description: content('meta[name="description"]'), image: content('meta[property="og:image"]'), url: html.querySelector('link[rel="canonical"]')?.getAttribute("href") || "" } });
    } catch { setPublished({ id, error: "Could not read the public page. Try again." }); }
  }
  const live = published?.id === id ? published : undefined;
  const mismatches = live?.data ? (Object.keys(draft) as (keyof Metadata)[]).filter(key => draft[key] !== live.data![key]) : [];
  return <section className="rounded-3xl border border-[var(--a-line)] p-5 space-y-4">
    <div className="flex flex-wrap items-center gap-3 justify-between">
      <h2 className="text-admin-h3 font-semibold">Search & sharing preview</h2>
      <select aria-label="Preview page" className="rounded-xl bg-[var(--a-surface-2)] p-2" value={id} onChange={e => select(e.target.value as PageId)}>
        {Object.entries(pages).map(([key, p]) => <option key={key} value={key}>{p.label}</option>)}
      </select>
    </div>
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="space-y-3">
        <label className="block">Search title · {draft.title.length} characters<TextInput value={settings[page.title] ?? draft.title} onChange={e => change(page.title, e.target.value)} /></label>
        <label className="block">Description · {draft.description.length} characters<TextArea value={settings[page.description] ?? draft.description} onChange={e => change(page.description, e.target.value)} /></label>
      </div>
      <div className="space-y-3 min-w-0">
        <p className="text-sm break-all">{draft.url}</p>
        <p className="text-xl text-[var(--a-blue)] break-words">{draft.title}</p><p className="text-sm break-words">{draft.description}</p>
        <img loading="lazy" src={draft.image} alt="Social sharing preview" className="max-h-32 rounded-lg object-contain" />
        <p className="text-xs">{id === "thanks" ? "Excluded from search. Sharing preview only." : "Illustrative preview. Search engines can choose different wording."}</p>
      </div>
    </div>
    {duplicate.map(([key,p]) => <p key={key}>Title or description also used on {p.label}.</p>)}
    <button type="button" className="rounded-full border border-[var(--a-line)] px-4 py-2" onClick={check}>Check published HTML</button>
    {live && <p role="status">{live.error || (!live.data ? "Checking…" : mismatches.length ? "Published values differ from this draft: " + mismatches.join(", ") + ". Allow up to two minutes after publishing." : "The published title, description, social image and canonical URL match this draft.")}</p>}
  </section>;
}

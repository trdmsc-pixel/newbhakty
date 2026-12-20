import React, { useEffect, useState } from "react";
import { askConfirm } from "../../components/ConfirmDialog";
import type { VideoBlock } from "../../types";
import { adminAuthHeaders } from "../../lib/adminAuth";
import { SeoPreview, seoEditablePages, type PageId } from "./SeoPreview";
import { services } from "../../home/services";
import "./growth.css";
import { TextInput, TextArea } from "../ui/TextInput";

const areas = ["Site Health", "Keywords", "Indexing", "Video SEO", "AI Search", "Competitors", "Backlinks", "Content SEO", "Performance", "Integrations"] as const;
type Area = typeof areas[number];
const register = {
  Keywords: ["Search phrase", "Target page, intent and priority"],
  "AI Search": ["Question tested", "Assistant, date, studio mention and cited URL"],
  Competitors: ["Competitor page", "Search phrase and observed content gap"],
  Backlinks: ["Referring page or outreach prospect", "Target page, link status and next action"],
  Performance: ["Reporting period and source", "Clicks, impressions, enquiries or measured Web Vitals"],
} as const;
type Row = {id: string; area: string; subject: string; detail: string; created_at: string};
const links = {
  "Google Search Console": "https://search.google.com/search-console?resource_id=sc-domain%3Athechantingstudio.in",
  "Bing Webmaster Tools": "https://www.bing.com/webmasters/",
  "PageSpeed Insights": "https://pagespeed.web.dev/analysis?url=https%3A%2F%2Fwww.thechantingstudio.in%2F",
  "Google Analytics": "https://analytics.google.com/",
};
const button = "ad-growth-button";
const publicPages = [
  ...Object.entries(seoEditablePages).map(([id,p])=>({path:p.path,label:p.label,editId:id as PageId})),
  ...services.filter(p=>p.path!=="/brand-films").map(p=>({path:p.path,label:p.label,editId:undefined})),
  {path:"/thank-you",label:"Thank-you confirmation",editId:undefined},
];
const paths = publicPages.map(p=>p.path);
async function readPage(path: string) {
  const response = await fetch(path, { cache: "no-store", signal: AbortSignal.timeout(12000) });
  const doc = new DOMParser().parseFromString(await response.text(), "text/html");
  return { path, status: response.status, title: doc.title, description: doc.querySelector('meta[name="description"]')?.getAttribute("content"),
    canonical: doc.querySelector('link[rel="canonical"]')?.getAttribute("href"), h1: doc.querySelectorAll("h1").length,
    robots: [response.headers.get("x-robots-tag"),doc.querySelector('meta[name="robots"]')?.getAttribute("content")].filter(Boolean).join(", "),
    image: doc.querySelector('meta[property="og:image"]')?.getAttribute("content") };
}
type Audit = Awaited<ReturnType<typeof readPage>>;
const Research: React.FC<{area: keyof typeof register}> = ({ area }) => {
  const [rows, setRows] = useState<Row[]>([]);
  const [subject, setSubject] = useState("");
  const [detail, setDetail] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const endpoint = "/api/admin/seo/records";
  async function request(path: string, method = "GET", body?: object) {
    const res = await fetch(path, { method, headers: { ...await adminAuthHeaders(), "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
    const data = await res.json();
    if (!res.ok) throw Error(data.error || "Request failed.");
    return data;
  }
  useEffect(() => { let active = true; request(endpoint).then(data => { if(active) setRows(data); }).catch(e => { if(active) setMessage(e.message); }); return () => { active = false; }; }, []);
  async function save() {
    setBusy(true); setMessage("");
    try {
      const item = { id: crypto.randomUUID(), area, subject: subject.trim(), detail: detail.trim() };
      await request(endpoint, "POST", item);
      setRows(prev => [{ ...item, created_at: new Date().toISOString() }, ...prev]); setSubject(""); setDetail("");
    } catch(e) { setMessage((e as Error).message); } finally { setBusy(false); }
  }
  async function remove(id: string) {
    if (!await askConfirm("Remove this SEO record?")) return;
    setBusy(true);
    try { await request(endpoint + "/" + id, "DELETE"); setRows(prev => prev.filter(x => x.id !== id)); }
    catch(e) { setMessage((e as Error).message); } finally {setBusy(false);}
  }
  const [first, second] = register[area];
  return <div className="space-y-3">
    <label className="block">{first}<TextInput value={subject} maxLength={500} onChange={e=>setSubject(e.target.value)} /></label>
    <label className="block">{second}<TextArea value={detail} maxLength={3000} onChange={e=>setDetail(e.target.value)} /></label>
    <button className={button} disabled={busy || !subject.trim()} onClick={save}>Save record</button>
    {message && <p role="status">{message}</p>}
    {rows.filter(x=>x.area===area).map(x=><article className="border-t border-[var(--a-line)] py-3 break-words" key={x.id}><strong>{x.subject}</strong><p className="whitespace-pre-wrap">{x.detail}</p><small>{new Date(x.created_at).toLocaleDateString()}</small> <button className={button} disabled={busy} onClick={()=>remove(x.id)}>Remove</button></article>)}
  </div>;
}
export function SeoCenter({ works, settings, change }: { works: VideoBlock[]; settings: Record<string,string>; change: (k: string,v: string)=>void }) {
  const [area, select] = useState<Area>("Site Health");
  const [selected, setSelected] = useState("/");
  const page = publicPages.find(p=>p.path===selected) || publicPages[0];
  const [audit, setAudit] = useState<Audit[]>([]);
  const [indexing, setIndexing] = useState<{ urls: string[]; robots: string }>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function scan() {
    setBusy(true); setMessage(""); setAudit([]); setIndexing(undefined);
    try {
      const result = await Promise.allSettled(paths.map(readPage));
      setAudit(result.flatMap(x=>x.status==="fulfilled"?[x.value]:[]));
      const failed = paths.filter((_,i)=>result[i].status==="rejected");
      if (failed.length) setMessage("Could not inspect " + failed.join(", "));
      const [sitemap,robots] = await Promise.all(["/sitemap.xml","/robots.txt"].map(async p=>{
        const res=await fetch(p,{cache:"no-store",signal:AbortSignal.timeout(12000)}); if(!res.ok) throw Error(); return res.text();
      }));
      const xml=new DOMParser().parseFromString(sitemap,"application/xml");
      if(xml.documentElement.localName!=="urlset" || !/^User-agent:/im.test(robots)) throw Error();
      setIndexing({urls:Array.from(xml.getElementsByTagName("loc"),x=>x.textContent || ""),robots});
    } catch {setIndexing(undefined);setMessage("Could not read the published sitemap or robots.txt.");} finally {setBusy(false);}
  }
  const publicFilms = works.filter(w=>w.published && !w.confidential && w.title?.trim());
  const activeAudit = audit.find(a=>a.path===selected);
  const health = area === "Site Health" || area === "Indexing" || area === "Content SEO";
  return <section className="ad-growth">
    <div className="flex flex-wrap items-end gap-3 justify-between">
      <div><p className="text-xs text-[var(--a-text-2)]">GROWTH / SEARCH</p><h2 className="text-admin-h3 font-semibold">SEO & Growth</h2></div>
      <label className="text-sm">Tool <select className="ad-growth-control ml-2" value={area} onChange={e=>select(e.target.value as Area)}>
        {areas.map(name=><option key={name}>{name}</option>)}</select></label>
    </div>
    {health && <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="font-semibold">Page inventory</h3>
        <button disabled={busy} className={button} onClick={scan}>{busy?"Checking…":"Inspect published pages"}</button>
      </div>
      <p className="text-sm text-[var(--a-text-2)]">Select a page for metadata, indexing details, and editable draft fields where available.</p>
      {message && <p role="status">{message}</p>}
      <div className="ad-growth-table"><table>
        <caption className="sr-only">Published website SEO inventory</caption>
        <thead><tr><th scope="col">Page</th><th scope="col">Response</th><th scope="col">Search title</th><th scope="col">Description</th><th scope="col">Sitemap</th><th scope="col">Editor</th></tr></thead>
        <tbody>{publicPages.map(p=>{const a=audit.find(x=>x.path===p.path); return <tr key={p.path}>
          <td><button className="underline underline-offset-4 min-h-10 text-left" type="button" aria-pressed={selected===p.path} onClick={()=>setSelected(p.path)}>{p.label}</button><small className="block text-[var(--a-text-2)]">{p.path}</small></td>
          <td>{a?`HTTP ${a.status}`:"Not checked"}</td>
          <td>{a ? a.title || "Missing" : "—"}</td>
          <td>{a ? (a.description ? `${a.description.length} characters` : "Missing") : "—"}</td>
          <td>{indexing ? (indexing.urls.includes("https://www.thechantingstudio.in"+p.path) ? "Listed" : "Not listed") : "—"}</td>
          <td>{p.editId ? "Draft editable" : "Read only"}</td>
        </tr>;})}</tbody>
      </table></div>
      <section className="rounded-xl border border-[var(--a-line)] p-4 space-y-3" aria-label={`SEO details for ${page.label}`}>
        <h3 className="font-semibold">{page.label} <small className="text-[var(--a-text-2)]">{page.path}</small></h3>
        {activeAudit && <dl className="space-y-1 text-sm break-words">
          <div><dt className="inline font-semibold">Canonical: </dt><dd className="inline">{activeAudit.canonical || "Missing"}{activeAudit.canonical!=="https://www.thechantingstudio.in"+page.path?" · review target":""}</dd></div>
          <div><dt className="inline font-semibold">Robots: </dt><dd className="inline">{activeAudit.robots || "Default"}</dd></div>
          <div><dt className="inline font-semibold">Search description: </dt><dd className="inline">{activeAudit.description || "Missing"}</dd></div>
          <div><dt className="inline font-semibold">Document: </dt><dd className="inline">{activeAudit.h1} H1 · {activeAudit.image?"Social image present":"Missing social image"}{audit.some(x=>x.path!==page.path && x.title===activeAudit.title)?" · Duplicate title":""}</dd></div>
        </dl>}
        {page.editId ? <SeoPreview settings={settings} change={change} pageId={page.editId} /> : <p className="text-sm text-[var(--a-text-2)]">This route’s metadata is maintained with its page definition, not an Admin draft field.</p>}
      </section>
      {area==="Indexing" && <><p>Check actual Google index status in <a className="underline" href={links["Google Search Console"]} target="_blank" rel="noreferrer">URL Inspection</a>.</p>{indexing && <details><summary>Published robots.txt</summary><pre className="overflow-auto">{indexing.robots}</pre></details>}</>}
    </div>}
    {area==="Video SEO" && <><p>{publicFilms.length} published films eligible for review. Edit film details in Work.</p>{publicFilms.map(w=><p key={w.id} className="border-t border-[var(--a-line)] py-2"><strong>{w.title}</strong> · {[!w.imageUrl && "Missing poster",!(w.summary || w.description) && "Missing summary",!(w.highResVideoUrl || w.videoUrl) && "Missing video",!w.slug && "Missing slug"].filter(Boolean).join(" · ") || "Poster, summary, video and slug present"}</p>)}</>}
    {area==="Performance" && <p>Record measurements from <a className="underline" href={links["PageSpeed Insights"]} target="_blank" rel="noreferrer">PageSpeed Insights</a> or Search Console.</p>}
    {area in register && <Research key={area} area={area as keyof typeof register} />}
    {area==="Integrations" && <><p>Open the provider reports with your studio account. These links use your existing provider sessions.</p><div className="flex flex-wrap gap-2">{Object.entries(links).map(([name,url])=><a key={name} className={button} href={url} target="_blank" rel="noreferrer">{name} ↗</a>)}</div></>}
  </section>;
}

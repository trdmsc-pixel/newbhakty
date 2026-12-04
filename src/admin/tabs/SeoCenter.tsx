import React, { useEffect, useState } from "react";
import { askConfirm } from "../../components/ConfirmDialog";
import type { VideoBlock } from "../../types";
import { adminAuthHeaders } from "../../lib/adminAuth";
import { SeoPreview } from "./SeoPreview";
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
const button = "rounded-full border border-[var(--a-line)] px-4 py-2 text-sm";
const paths = ["/", "/brand-films", "/epic-cinema", "/thank-you"];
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
  const [audit, setAudit] = useState<Audit[]>([]);
  const [indexing, setIndexing] = useState<{ urls: string[]; robots: string }>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function scan() {
    setBusy(true); setMessage("");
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
  return <section className="rounded-3xl border border-[var(--a-line)] p-5 space-y-4 mb-6">
    <h2 className="text-admin-h3 font-semibold">SEO & Growth Center</h2>
    <nav aria-label="SEO tools" className="flex flex-wrap gap-2">{areas.map(name=><button key={name} aria-pressed={area===name} onClick={()=>select(name)} className={button + (area===name?" bg-[var(--a-text)] text-[var(--a-surface-1)]":"")}>{name}</button>)}</nav>
    <h3 className="font-semibold">{area}</h3>
    {(area==="Site Health" || area==="Indexing") && <div className="space-y-3">
      <button disabled={busy} className={button} onClick={scan}>{busy?"Checking…":"Inspect published pages"}</button>
      {message && <p role="status">{message}</p>}
      {audit.map(p=><div className="border-t border-[var(--a-line)] py-2 break-words" key={p.path}><strong>{p.path}</strong> · HTTP {p.status}
      {area==="Site Health"?<><p>{p.title || "Missing title"}</p><p>{p.description || "Missing description"}</p><small>{p.h1} H1 · {p.image?"Social image present":"Missing social image"}{audit.some(x=>x.path!==p.path && x.title===p.title)?" · Duplicate title":""}</small></>:<><p>Canonical: {p.canonical || "Missing"}{p.canonical!=="https://www.thechantingstudio.in"+p.path?" · Review target":""}</p><p>Robots directive: {p.robots || "Default"} · {indexing ? indexing.urls.includes("https://www.thechantingstudio.in"+p.path)?"In sitemap":"Outside sitemap":"Sitemap unverified"}</p></>}</div>)}
      {area==="Indexing" && <><p>Check actual Google index status in <a className="underline" href={links["Google Search Console"]} target="_blank" rel="noreferrer">URL Inspection</a>.</p>{indexing && <details><summary>Published robots.txt</summary><pre className="overflow-auto">{indexing.robots}</pre></details>}</>}
    </div>}
    {area==="Content SEO" && <SeoPreview settings={settings} change={change} />}
    {area==="Video SEO" && <><p>{publicFilms.length} published films eligible for review. Edit film details in Selected Work.</p>{publicFilms.map(w=><p key={w.id} className="border-t border-[var(--a-line)] py-2"><strong>{w.title}</strong> · {[!w.imageUrl && "Missing poster",!(w.summary || w.description) && "Missing summary",!(w.highResVideoUrl || w.videoUrl) && "Missing video",!w.slug && "Missing slug"].filter(Boolean).join(" · ") || "Poster, summary, video and slug present"}</p>)}</>}
    {area==="Performance" && <p>Record measurements from <a className="underline" href={links["PageSpeed Insights"]} target="_blank" rel="noreferrer">PageSpeed Insights</a> or Search Console.</p>}
    {area in register && <Research key={area} area={area as keyof typeof register} />}
    {area==="Integrations" && <><p>Open the provider reports with your studio account. These links use your existing provider sessions.</p><div className="flex flex-wrap gap-2">{Object.entries(links).map(([name,url])=><a key={name} className={button} href={url} target="_blank" rel="noreferrer">{name} ↗</a>)}</div></>}
  </section>;
}

import React from "react";
import { ArrowUpRight, AlertTriangle } from "lucide-react";
import { useSiteData } from "../../context/SiteDataContext";
import { ADMIN_GROUPS } from "../../home/schema";
import { launchTodos } from "../tabs/HomepageTab";
import { workCategoryOptions } from "../workCatalogue";

export function LaunchReview({settings,leads,open}:{
  settings:Record<string,string>; leads:number|null;
  open:(tab:string,options?:{workId?:string;pageField?:string})=>void;
}) {
  const {portfolioWorks,brandLogos}=useSiteData();
  const [scan,setScan]=React.useState<{busy:boolean;checked:number;failed:string[];external:number}>();
  async function inspect() {
    const files = new Map<string,string>();
    let external=0;
    for (const w of portfolioWorks) {
      if(!w.published || w.confidential) continue;
      for (const link of [w.imageUrl,w.highResVideoUrl || w.videoUrl]) {
        if(!link) continue;
        try {
          const url=new URL(link,location.origin);
          if(url.origin!==location.origin || !/^\/(media|api\/media|uploads|branding)\//.test(url.pathname)) {
            external++; continue;
          }
          files.set(url.href,w.title || "Untitled film");
        } catch { external++; }
      }
    }
    setScan({busy:true,checked:0,failed:[],external});
    const queue=[...files.entries()];
    const failed=new Set<string>();
    async function worker() {
      while(queue.length) {
        const [url,title]=queue.shift()!;
        try {
          const res=await fetch(url,{method:"HEAD",credentials:"omit",redirect:"error",signal:AbortSignal.timeout(6000)});
          if(!res.ok || !/^(video|image)\//.test(res.headers.get("content-type")||"")) failed.add(title);
        } catch { failed.add(title); }
      }
    }
    await Promise.all([worker(),worker(),worker()]);
    setScan({busy:false,checked:files.size,failed:[...failed],external});
  }
  const todo=launchTodos(settings);
  const filters=workCategoryOptions(settings.hp_work_filters);
  const films=portfolioWorks.flatMap(w=>{
    const issues=[];
    if(!w.title?.trim() || /^(untitled|new film)/i.test(w.title)) issues.push("Placeholder title");
    if(w.published && !w.confidential) {
      if(!w.imageUrl) issues.push("Missing poster");
      if(!w.videoUrl && !w.highResVideoUrl && w.type!=="image") issues.push("Missing video");
      if(!w.workCategory?.split(",").some(c=>filters.some(f=>f.value===c.trim().toLowerCase()))) issues.push("Check category");
    }
    return issues.length ? [{work:w,issues}]:[];
  });
  const brands=brandLogos.filter(l=>!l.url || !l.name?.trim() || /^new brand$/i.test(l.name));
  const notes=Object.keys(settings).filter(k=>/\bTODO(?:_SHYAM)?\b/i.test(settings[k]));
  return <section className="a-publish-panel a-launch-review" aria-label="Website health">
    <div className="a-publish-title"><h2>Launch checklist</h2>
      <button type="button" data-tone="leads" onClick={()=>open("submissions")}>{leads===null?"Check leads":leads+(leads===1?" new lead":" new leads")} <ArrowUpRight size={15}/></button>
    </div>
    <details>
      <summary>{todo.total-todo.open.length} of {todo.total} launch fields complete</summary>
      {todo.open.map(({f,g})=><button type="button" key={f.key} onClick={()=>open(ADMIN_GROUPS.find(item=>item.id===g)?.tab || "pages",{pageField:f.key})}>{f.label}<ArrowUpRight size={14}/></button>)}
    </details>
    <details>
      <summary><AlertTriangle size={14}/> {films.length} films · {brands.length} logos · {notes.length} notes to review</summary>
      {films.map(({work,issues})=><button type="button" key={work.id} onClick={()=>open("portfolio",{workId:work.id})}>{work.title || "Untitled"} · {issues.join(", ")}<ArrowUpRight size={14}/></button>)}
      {brands.map(l=><button type="button" key={l.id} onClick={()=>open("brand_logos")}>{l.name || "Unnamed brand"} · Check name and logo<ArrowUpRight size={14}/></button>)}
      {notes.map(key=><p key={key}>{key}</p>)}
      <button type="button" disabled={scan?.busy} onClick={inspect}>{scan?.busy?"Checking…":"Check hosted film files"}</button>
      {scan && !scan.busy && <p role="status">{scan.checked} hosted files checked · {scan.external} other links skipped.
        {scan.failed.length ? " Could not verify files for " + scan.failed.join(", ") : ""}</p>}
      <p>Review external links and usage rights separately.</p>
    </details>
  </section>;
}

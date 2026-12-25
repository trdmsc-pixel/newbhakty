import { services } from "./services.js";
import { studioPages } from "./studioPages.js";

interface Page {label:string; path:string; title:string; description:string; image:string; index:string}
export const pageSeo:Record<string,Page> = {
  home:{label:"Homepage",path:"/",title:"hp_seo_title",description:"hp_seo_description",image:"hp_seo_image",index:"hp_seo_index"},
  ...Object.fromEntries(services.map(({path,label})=>{
    const id = path==="/brand-films" ? "brand" : path==="/epic-cinema" ? "epic" : path.slice(1).replaceAll("-","_");
    const prefix = "hp_v_"+id;
    return [id,{label,path,title:prefix+"_title",description:prefix+"_desc",image:prefix+"_image",index:prefix+"_index"}];
  })),
  ...Object.fromEntries(studioPages.map(({id,path,label})=>{
    const prefix = "hp_page_"+id;
    return [id,{label:label+" page",path,title:prefix+"_title",description:prefix+"_desc",image:prefix+"_image",index:prefix+"_index"}];
  })),
  thanks:{label:"Thank-you confirmation",path:"/thank-you",title:"hp_thankyou_title",description:"hp_thankyou_desc",image:"hp_thankyou_image",index:""},
};

export function socialImage(value:string) {
  try {
    const url=new URL(value || "/og.jpg","https://www.thechantingstudio.in");
    if(url.protocol==="https:" && !url.username && !url.password) return url.href;
  } catch { /* fall through to the site's default */ }
  return "https://www.thechantingstudio.in/og.jpg";
}

export const pageFields = Object.entries(pageSeo).flatMap(([id,p])=>{
  const service=services.find(item=>item.path===p.path);
  const studio=studioPages.find(item=>item.path===p.path);
  return [
    ...(studio ? [
      {key:p.title,label:p.label+" title",type:"text" as const,def:studio.title},
      {key:p.description,label:p.label+" description",type:"textarea" as const,def:studio.description},
    ]:[]),
    ...(!["home","brand","epic","thanks"].includes(id) && service ? [
      {key:p.title,label:p.label+" title",type:"text" as const,def:service.heading+" | The Chanting Studio"},
      {key:p.description,label:p.label+" description",type:"textarea" as const,def:service.statement},
    ]:[]),
    ...(id==="thanks" ? [{key:p.description,label:"Thank-you description",type:"textarea" as const,def:"Thank you — your brief is with The Chanting Studio."}]:[]),
    {key:p.image,label:p.label+" social image URL",type:"text" as const,def:"/og.jpg"},
    ...(p.index ? [{key:p.index,label:"Index "+p.label,type:"toggle" as const,def:"true"}]:[]),
  ];
});

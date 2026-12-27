import { supabase } from "../lib/supabase";

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const envBase = (import.meta.env.VITE_STUDIO_OS_API_BASE || "").trim().replace(/\/+$/, "");
  if (envBase) return `${envBase}${path}`;
  const isNative =
    typeof window !== "undefined" && Boolean((window as any).Capacitor?.isNativePlatform?.());
  return isNative ? `https://www.thechantingstudio.in${path}` : path;
}

/** Fetch a Studio OS server route with the owner's Supabase session token. */
export async function studioApi<T = any>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = supabase ? (await supabase.auth.getSession()).data.session?.access_token : "";
  const res = await fetch(resolveApiUrl(path), {
    method: init.method || (init.body !== undefined ? "POST" : "GET"),
    headers: {
      ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error((data as any)?.error || `Request failed (${res.status})`), { status: res.status });
  return data as T;
}


/** Read the explicit Studio Gemma milestones, never hidden model thoughts. */
export async function studioGemmaProgress(
  body: Record<string,unknown>,
  onStage:(event:{stage:"reading_records"|"analyzing_records";rows?:number;sections?:string[]})=>void,
):Promise<{answer:string;sources?:Array<{section:string;rows:number;source:string}>;missing?:string[];partial?:boolean;invoiceDraftFollowup?:boolean;actions?:Array<{id:string;tool:string;args:any;title:string;lines:string[]}>}>{
  const token=supabase?(await supabase.auth.getSession()).data.session?.access_token:"";
  if(!token)throw Error("Sign in to Studio OS first.");
  const res=await fetch(resolveApiUrl("/api/studio-os/ai/gemma"),{
    method:"POST",cache:"no-store",signal:AbortSignal.timeout(48_000),
    headers:{"Content-Type":"application/json",Accept:"application/x-ndjson",Authorization:"Bearer "+token},
    body:JSON.stringify({...body,streamProgress:true}),
  });
  if(!res.ok){
    const failed=await res.json().catch(()=>({}));
    throw Error(failed?.error||"Gemma could not complete this request.");
  }
  if(!(res.headers.get("content-type")||"").includes("application/x-ndjson")||!res.body){
    const data=await res.json().catch(()=>null);
    if(data&&typeof data.answer==="string")return data;
    throw Error("Gemma did not return a usable answer.");
  }
  const reader=res.body.getReader(), decoder=new TextDecoder();
  let buffer="",result:any=null;
  const parse=(line:string)=>{
    if(!line.trim())return;
    const event=JSON.parse(line);
    if(event.type==="progress"&&(event.stage==="reading_records"||event.stage==="analyzing_records"))onStage({stage:event.stage,rows:typeof event.rows==="number"?event.rows:undefined,sections:Array.isArray(event.sections)?event.sections.filter((x:unknown)=>typeof x==="string").slice(0,12):undefined});
    if(event.type==="error")throw Error(typeof event.error==="string"?event.error:"Gemma could not complete this request.");
    if(event.type==="result"&&typeof event.data?.answer==="string")result=event.data;
  };
  try{
    for(;;){
      const chunk=await reader.read();
      if(chunk.done)break;
      buffer+=decoder.decode(chunk.value,{stream:true});
      if(buffer.length>200000)throw Error("Gemma's response exceeded the browser limit.");
      let end=buffer.indexOf("\n");
      while(end>=0){parse(buffer.slice(0,end));buffer=buffer.slice(end+1);end=buffer.indexOf("\n");}
    }
    buffer+=decoder.decode();
    parse(buffer);
    if(!result)throw Error("Connection closed before Gemma answered. Try again.");
    return result;
  }finally{
    void reader.cancel().catch(()=>null);
    reader.releaseLock();
  }
}

import React, { createContext, useContext, useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
const SCOPE = "studio-os-premiere/v1";
const NATIVE_ID = "in.thechantingstudio.studio-os-workspace";
const CHUNK = 192 * 1024;
const LIMIT = 256 * 1024 * 1024;
type Host = { postMessage(message: Record<string, unknown>): void };
const host = () => (window as Window & { uxpHost?: Host }).uxpHost;
export const postToPremiere = (message: Record<string, unknown>) => host()?.postMessage({ scope: SCOPE, ...message });
const nativeMessage = (event: MessageEvent) => event.source === (host() as unknown) && event.origin === NATIVE_ID && event.data?.scope === SCOPE;
export const inPremiere = () => typeof window !== "undefined" && !!host() &&
  location.pathname.replace(/\/+$/, "") === "/studio-os/premiere";
const Project = createContext<{id:string; linked:boolean; auto:boolean} | null>(null);

export function usePremiereLinkedWorkspace(select: (id: string) => void) {
  const last = React.useRef<string | null>(null);
  useEffect(() => {
    if (!inPremiere()) return;
    const receive=(e: MessageEvent) => {
      if (!nativeMessage(e) || e.data.type!=="context") return;
      const id = typeof e.data.workspace==="string" ? e.data.workspace : null;
      if (id && id!==last.current) select(id);
      last.current=id;
    };
    window.addEventListener("message",receive);
    postToPremiere({type:"hello"});
    return ()=>window.removeEventListener("message",receive);
  }, [select]);
}

export function PremiereProject({ id, code, children }: { id?: string; code?: string; children: React.ReactNode }) {
  const [native,setNative]=useState<{workspace?:string;auto?:boolean}>({});
  useEffect(() => {
    if (!inPremiere()) return;
    const receive=(e:MessageEvent)=>{if(nativeMessage(e)&&e.data.type==="context")setNative(e.data);};
    window.addEventListener("message",receive);
    postToPremiere({ type: "workspace", projectId: id, code });
    return () => {window.removeEventListener("message",receive);postToPremiere({type:"workspace"});};
  }, [id, code]);
  return <Project.Provider value={id && inPremiere() ? {id,linked:id===native.workspace,auto:!!native.auto} : null}>{children}</Project.Provider>;
}

function request(id: string, fields: Record<string, unknown>) {
  return new Promise<void>((resolve, reject) => {
    const done = () => { window.removeEventListener("message", listener); clearTimeout(timer); };
    const listener = (event: MessageEvent) => {
      if (!nativeMessage(event) || event.data.type !== "ack" || event.data.id !== id) return;
      done();
      event.data.ok ? resolve() : reject(new Error(event.data.error || "Premiere could not save this file."));
    };
    const timer = window.setTimeout(() => { done(); reject(new Error("Premiere did not respond. Try preparing the render again.")); }, 20000);
    window.addEventListener("message", listener);
    try { postToPremiere({ id, ...fields }); } catch (error) { done(); reject(error); }
  });
}
const encoding = (bytes: Uint8Array) => {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
};
let transferring = false;
async function prepare(url: string, name: string, projectId: string, isVideo: boolean) {
  if (transferring) throw Error("Another render is being prepared.");
  if (new URL(url, location.origin).protocol !== "https:") throw Error("This render does not have a secure download link.");
  transferring = true;
  const id = crypto.randomUUID();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 180000);
  let began = false;
  try {
    let response = await fetch(url, { credentials: "omit", signal: controller.signal }).catch(() => null);
    if (!response?.ok) {
      const token = (await supabase?.auth.getSession())?.data.session?.access_token;
      if (!token) throw Error("Sign in to Studio OS again to download this render.");
      response = await fetch("/api/studio-os/media/download", {
        method: "POST", headers: { "Content-Type":"application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ url }), signal: controller.signal,
      });
    }
    if (!response.ok || !response.body) throw Error("This render could not be downloaded.");
    if (Number(response.headers.get("content-length")) > LIMIT) throw Error("Render is larger than 256 MB. Use the normal download and Add local clip.");
    const mediaType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    const byMime: Record<string,string> = { "video/mp4":"mp4", "video/quicktime":"mov", "image/jpeg":"jpg", "image/png":"png" };
    const fromName = /\.(mp4|mov|png|jpe?g)$/i.exec(name)?.[1]?.toLowerCase();
    const ext = (mediaType && byMime[mediaType]) || fromName || (isVideo ? "mp4" : "png");
    const finalName = name.replace(/\.[^.]+$/, "") + "." + ext;
    began = true;
    await request(id,{type:"begin", projectId, name:finalName});
    const reader = response.body.getReader();
    let index = 0, total = 0, pending = new Uint8Array(CHUNK), used = 0;
    try {
      while (true) {
        const {done,value} = await reader.read();
        if (done) break;
        total += value.length;
        if (total > LIMIT) throw Error("Render exceeds 256 MB. Use Add local clip.");
        for(let i=0;i<value.length;){
          const n=Math.min(CHUNK-used,value.length-i);
          pending.set(value.subarray(i,i+n),used);used+=n;i+=n;
          if(used===CHUNK){await request(id,{type:"chunk",index:index++,bytes:encoding(pending)});used=0;}
        }
      }
      if(used)await request(id,{type:"chunk",index:index++,bytes:encoding(pending.subarray(0,used))});
    } finally { await reader.cancel().catch(()=>{}); }
    await request(id,{type:"end",total});began=false;
  } finally {
    if(began)postToPremiere({type:"abort",id});
    clearTimeout(timer);controller.abort();transferring=false;
  }
}
export function PrepareForPremiere({url,name,video,isNew=false}:{url:string;name:string;video:boolean;isNew?:boolean}){
  const project=useContext(Project);
  const projectId=project?.id;
  const [state,setState]=useState<"idle"|"busy"|"ready">("idle");
  const [error,setError]=useState("");
  useEffect(()=>{setState("idle");setError("");},[url,projectId]);
  const run=async()=>{
    if(!projectId)return;
    setError("");setState("busy");
    try{await prepare(url,name,projectId,video);setState("ready");}
    catch(e){setState("idle");setError(e instanceof Error ? e.message : "Prepare failed.");}
  };
  // This tile is keyed by URL. Auto-prepare only the newest result that arrived
  // after this gallery loaded, never the historical renders already on screen.
  useEffect(()=>{if(isNew&&project?.linked&&project.auto)void run();},[url]); // eslint-disable-line react-hooks/exhaustive-deps
  if(!projectId)return null;
  return <span className="inline-flex flex-col items-start gap-1" data-no-swipe>
    <button className="sos-ws-stage-approve" type="button" disabled={state==="busy"||!project?.linked}
      onClick={(e)=>{e.stopPropagation();void run();}}>
      {!project?.linked?"Link this workspace in Premiere":state==="busy"?"Saving for Premiere…":state==="ready"?"Saved · drag from tray":"Prepare for timeline"}
    </button>{error&&<small role="alert">{error}</small>}
  </span>;
}

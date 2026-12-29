/** Bounded, server-only preview of an exact saved provider video. Original never leaves this server for thumbnailing. */
import {spawn} from "node:child_process";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import {converter} from "./light.js";
const HOSTS=new Set(["d8j0ntlcm91z4.cloudfront.net","d2ol7oe51mr4n9.cloudfront.net","media.fuser.studio"]);
const MAX=96*1024*1024;
const MAX_POSTER=400_000;
export function allowedPromptVideo(raw:string):boolean {
  if(typeof raw!=="string"||raw.length>4096)return false;
  try{const u=new URL(raw);return u.protocol==="https:"&&!u.username&&!u.password&&(!u.port||u.port==="443")&&HOSTS.has(u.hostname)&&/\.(mp4|m4v|mov|webm)$/i.test(u.pathname)}
  catch{return false}
}
export function hasSavedVideo(row:any,url:string):boolean {
  if(!row||!allowedPromptVideo(url))return false;
  const refs=Array.isArray(row.references)?row.references:[];
  const results=Array.isArray(row.results)?row.results:[];
  return refs.some((r:any)=>r?.type==="video"&&[r.url,r.mirror_url].includes(url))||
    results.some((r:any)=>r&&r.kind!=="image"&&r.kind!=="audio"&&[r.url,r.mirror_url].includes(url));
}
const cache=new Map<string,{at:number,body:Buffer}>();
const pending=new Map<string,Promise<Buffer>>();
const runFrame=(tool:string,src:string,out:string,webm:boolean,bright:boolean)=>new Promise<void>((resolve,reject)=>{
  const scale="scale=w='min(320,iw)':h='min(320,ih)':force_original_aspect_ratio=decrease,setsar=1";
  const vf=bright?"fps=2,"+scale+",signalstats,metadata=select:key=lavfi.signalstats.YAVG:value=20:function=greater":scale;
  const args=["-nostdin","-y","-v","error","-threads","1","-protocol_whitelist","file,pipe","-f",webm?"matroska":"mov",...(webm?[]:["-enable_drefs","0"]),...(bright?["-t","8"]:[]),"-i",src,"-map","0:v:0","-map_metadata","-1","-an","-sn","-dn","-frames:v","1","-vf",vf,"-c:v","png",out];
  const child=spawn(tool,args,{stdio:["ignore","ignore","ignore"]});
  const timer=setTimeout(()=>child.kill("SIGKILL"),20_000);
  child.once("error",err=>{clearTimeout(timer);reject(err)});
  child.once("close",code=>{clearTimeout(timer);code===0?resolve():reject(new Error("Video frame unavailable"))});
});
async function make(raw:string,fetcher:typeof fetch):Promise<Buffer>{
  const dir=await fsp.mkdtemp(path.join(os.tmpdir(),"studio-poster-"));
  try{
    const webm=/\.webm$/i.test(new URL(raw).pathname);
    const src=path.join(dir,webm?"source.webm":"source.mp4"),frame=path.join(dir,"frame.png");
    const res=await fetcher(raw,{redirect:"error",signal:AbortSignal.timeout(35_000),headers:{Accept:"video/mp4,video/webm,video/quicktime,application/octet-stream"}});
    if(!res.ok||!res.body||!(/^(video\/(mp4|webm|quicktime|x-m4v)|application\/octet-stream)(;|$)/i.test(res.headers.get("content-type")||""))) {
      await res.body?.cancel().catch(()=>{});throw new Error("Unsupported video source");
    }
    if(Number(res.headers.get("content-length")||"0")>MAX){await res.body.cancel();throw new Error("Video exceeds poster source limit")}
    const reader=res.body.getReader();let total=0;
    const f=await fsp.open(src,"wx",0o600);
    try{
      while(true){const n=await reader.read();if(n.done)break;total+=n.value.byteLength;if(total>MAX)throw new Error("Video exceeds poster source limit");await f.writeFile(n.value)}
    }finally{await f.close();await reader.cancel().catch(()=>{})}
    if(total<12)throw new Error("Empty video");
    const tool=await converter();if(!tool)throw new Error("Poster converter unavailable");
    await runFrame(tool,src,frame,webm,true).catch(()=>{});
    if(!(await fsp.stat(frame).catch(()=>null))?.size)await runFrame(tool,src,frame,webm,false);
    let out=await sharp(frame,{limitInputPixels:320*320}).webp({quality:76,effort:2}).toBuffer();
    if(out.length>MAX_POSTER)out=await sharp(frame,{limitInputPixels:320*320}).webp({quality:55,effort:2}).toBuffer();
    if(!out.length||out.length>MAX_POSTER)throw new Error("Poster exceeds size limit");
    return out;
  }finally{await fsp.rm(dir,{recursive:true,force:true}).catch(()=>{})}
}
export async function makePromptVideoPoster(raw:string,fetcher:typeof fetch=fetch):Promise<Buffer>{
  if(!allowedPromptVideo(raw))throw new Error("Unsupported video source");
  const prior=cache.get(raw);
  if(prior&&Date.now()-prior.at<600_000)return prior.body;
  const same=pending.get(raw);if(same)return same;
  if(pending.size>=2)throw new Error("Poster service busy");
  const work=make(raw,fetcher).then(body=>{
    if(cache.size>=32)cache.delete(cache.keys().next().value!);
    cache.set(raw,{at:Date.now(),body});return body;
  }).finally(()=>pending.delete(raw));
  pending.set(raw,work);return work;
}

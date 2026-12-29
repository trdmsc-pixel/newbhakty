/** Only verified provider image URLs already attached to an accessible prompt. No original is
 * returned to tablet, no arbitrary proxy, no redirects, no persistent media copy. */
import sharp from "sharp";
const PROVIDERS=new Set(["d8j0ntlcm91z4.cloudfront.net","d2ol7oe51mr4n9.cloudfront.net","media.fuser.studio"]);
const MAX_BYTES=32*1024*1024;
export function allowedPromptImage(raw:string): boolean {
  if(typeof raw!=="string"||raw.length>4096)return false;
  try {
    const u=new URL(raw);
    return u.protocol==="https:"&&!u.username&&!u.password&&(!u.port||u.port==="443")&&PROVIDERS.has(u.hostname)&&/[.](png|jpe?g|webp|avif)$/i.test(u.pathname);
  }catch{return false}
}
export function hasSavedImage(row:any,url:string):boolean {
  if(!row||!allowedPromptImage(url))return false;
  const refs=Array.isArray(row.references)?row.references:[];
  const results=Array.isArray(row.results)?row.results:[];
  return refs.some((r:any)=>r&&r.type==="image"&&[r.url,r.mirror_url,r.thumb].includes(url)) ||
    results.some((r:any)=>r&&([r.thumb,r.mirror_url].includes(url)||r.url===url&&r.kind!=="video"&&r.kind!=="audio"));
}
let active=0;
const cached=new Map<string,{at:number,body:Buffer}>();
export async function makePromptImagePreview(raw:string,width:number, fetcher:typeof fetch=fetch):Promise<Buffer>{
  if(!allowedPromptImage(raw))throw new Error("Unsupported image source");
  const w=Math.max(160,Math.min(960,Number.isFinite(width)?Math.round(width):320));
  const key=raw+"|"+w;const previous=cached.get(key);
  if(previous&&Date.now()-previous.at<600_000)return previous.body;
  if(active>=3)throw new Error("Preview service busy");
  active++;
  try {
    const res=await fetcher(raw,{redirect:"error",signal:AbortSignal.timeout(15_000),headers:{Accept:"image/png,image/jpeg,image/webp,image/avif"}});
    if(!res.ok||!res.body||!/^image\/(png|jpeg|webp|avif)(;|$)/i.test(res.headers.get("content-type")||""))throw new Error("Could not read preview source");
    if(Number(res.headers.get("content-length")||"0")>MAX_BYTES){await res.body.cancel();throw new Error("Source is too large")}
    const reader=res.body.getReader();let total=0;const parts:Buffer[]=[];
    try{while(true){const next=await reader.read();if(next.done)break;total+=next.value.byteLength;if(total>MAX_BYTES)throw new Error("Source is too large");parts.push(Buffer.from(next.value));}}finally{await reader.cancel().catch(()=>{});}
    const input=Buffer.concat(parts,total);
    let output=await sharp(input,{limitInputPixels:40_000_000}).rotate().resize({width:w,height:w,fit:"inside",withoutEnlargement:true}).webp({quality:76,effort:3}).toBuffer();
    const bound=w<=480?400_000:1_000_000;
    if(output.length>bound)output=await sharp(input,{limitInputPixels:40_000_000}).rotate().resize({width:w,height:w,fit:"inside",withoutEnlargement:true}).webp({quality:55,effort:3}).toBuffer();
    if(output.length>bound)throw new Error("Preview exceeds size limit");
    if(cached.size>=32)cached.delete(cached.keys().next().value!);
    cached.set(key,{at:Date.now(),body:output});
    return output;
  } finally {active--;}
}

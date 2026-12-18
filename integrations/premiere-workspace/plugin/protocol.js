const MIME = {mp4:"video/mp4",mov:"video/quicktime",png:"image/png",jpg:"image/jpeg",jpeg:"image/jpeg",wav:"audio/wav",mp3:"audio/mpeg"};
const SCOPE = "studio-os-premiere/v1";
const MEDIA_LIMIT = 256 * 1024 * 1024;
const CHUNK_LIMIT = 192 * 1024;
const extension = (name) => (name.split(".").pop() || "").toLowerCase();
const leaf = (name) => name.replace(/[^a-z0-9._-]/gi,"-").replace(/^\.+/,"").slice(0,105);
function dragPayload(file) {
  const content_type = MIME[extension(file.name)];
  let p = file.nativePath;
  if (!content_type || typeof p !== "string") throw Error("Unsupported local media.");
  if (/^[a-z]:\\/i.test(p)) p = "/" + p.replace(/\\/g,"/");
  if (!p.startsWith("/") || p.startsWith("//")) throw Error("A local absolute path is required.");
  const encoded = p.split("/").map((s,i) => i===1 && /^[A-Z]:$/i.test(s) ? s : encodeURIComponent(s)).join("/");
  return JSON.stringify({version:"1.0.0",items:[{name:file.name,content_type,uri:"file://"+encoded}]});
}
function accepts(event, view, origin) {
  try { return event.source === view && new URL(event.origin).origin === origin && event.data?.scope === SCOPE; }
  catch { return false; }
}
function decode64(value) {
  if (typeof value !== "string" || value.length > Math.ceil(CHUNK_LIMIT / 3) * 4 ||
      value.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw Error("Invalid media chunk.");
  const table = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const out = new Uint8Array(value.length / 4 * 3 - (value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0));
  let j=0;
  for (let i=0;i<value.length;i+=4) {
    const w=(table.indexOf(value[i])<<18)|(table.indexOf(value[i+1])<<12)|
      (Math.max(0,table.indexOf(value[i+2]))<<6)|Math.max(0,table.indexOf(value[i+3]));
    if(j<out.length)out[j++]=(w>>16)&255;
    if(j<out.length)out[j++]=(w>>8)&255;
    if(j<out.length)out[j++]=w&255;
  }
  return out;
}
module.exports={SCOPE,MIME,MEDIA_LIMIT,CHUNK_LIMIT,extension,leaf,dragPayload,accepts,decode64};

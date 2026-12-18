const ppro = require("premierepro");
const {storage} = require("uxp");
const fs = storage.localFileSystem;
const {SCOPE,MIME,MEDIA_LIMIT,extension,leaf,dragPayload,accepts,decode64}=require("./protocol.js");
const base="https://www.thechantingstudio.in";
const view=document.getElementById("workspace");
const ui=(id)=>document.getElementById(id);
const say=(s)=>{ui("status").textContent=s;};
let project=null,selected=null,session=null,working=false,reading=false,ready=[];
let bindings={};
try{bindings=JSON.parse(localStorage.getItem("studio-os-projects-v1")||"{}")||{};}catch{}
const save=()=>localStorage.setItem("studio-os-projects-v1",JSON.stringify(bindings));
const binding=()=>project && bindings[project.path];
const send=(type,fields={})=>{try{view.postMessage({scope:SCOPE,type,...fields},base);}catch{}};
const context=()=>send("context",{workspace:binding()?.id||null,auto:!!binding()?.auto});
ui("auto").onchange=()=>{const b=binding();if(b){b.auto=ui("auto").checked;save();context();}};

const control=()=>{
  ui("project").textContent=project ? project.name+(project.sequence?" · "+project.sequence:"")+(binding()?" · "+binding().code:""):"Open a saved Premiere project.";
  ui("link").disabled=working||!project||!selected;
  ui("folder").disabled=working||!binding();
  ui("auto").disabled=!binding();
  ui("auto").checked=!!binding()?.auto;
};
function showTray(){
  const tray=ui("tray");
  tray.innerHTML="";
  for(const card of ready.filter((r)=>r.path===project?.path)){
    const tile=document.createElement("div");tile.className="tile";tile.setAttribute("draggable","true");
    tile.textContent=card.file.name+" · Drag to timeline";
    tile.addEventListener("dragstart",(e)=>{
      if(card.path!==project?.path || !e.dataTransfer){e.preventDefault();return;}
      e.dataTransfer.setData("text/plain",dragPayload(card.file));
      e.dataTransfer.effectAllowed="copyMove";
    });
    tray.appendChild(tile);
  }
}
async function active(){
  const p=await ppro.Project.getActiveProject();
  if(!p?.path)return null;
  const seq=await p.getActiveSequence().catch(()=>null);
  return {path:p.path,name:p.name,sequence:seq?.name};
}
async function refresh(){
  if(reading)return;reading=true;
  try{
    const prev=project?.path;
    project=await active();
    if(prev!==project?.path){showTray();context();}
  } catch {project=null;showTray();}
  finally{reading=false;control();}
}
function keep(file){
  dragPayload(file);
  ready=ready.filter((x)=>x.file.nativePath!==file.nativePath);
  ready.unshift({path:project.path,file}); ready=ready.slice(0,30); showTray();
}
ui("link").onclick=async()=>{
  if(working||!selected)return;
  const p=await active(); if(!p)return say("Open and save a Premiere project first.");
  const s=selected;
  if(bindings[p.path]?.id && bindings[p.path].id!==s.id) return say("This project is already linked to "+bindings[p.path].code+". Open that workspace or use a separate Premiere project.");
  const folder=await fs.getFolder(); if(!folder)return;
  if((await active())?.path!==p.path)return say("Project changed. Link it again.");
  bindings[p.path]={...s,auto:bindings[p.path]?.auto??true,token:await fs.createPersistentToken(folder)}; save(); project=p;control();
  context();say("Linked "+s.code+". Prepare a result in Workspace, then drag it from this tray.");
};
ui("folder").onclick=async()=>{
  if(working)return;
  const p=await active(); if(!p||!bindings[p.path])return;
  const folder=await fs.getFolder(); if(!folder)return;
  if((await active())?.path!==p.path)return say("Project changed; folder not updated.");
  bindings[p.path].token=await fs.createPersistentToken(folder);save();say("Future renders will be saved in "+folder.name+". Existing media stays in place.");
};
ui("pick").onclick=async()=>{
  try{const p=await active();if(!p)return say("Open and save a Premiere project first.");
    const file=await fs.getFileForOpening({types:Object.keys(MIME)});
    if(!file)return;if((await active())?.path!==p.path)return say("Project changed, select the clip again.");
    project=p;keep(file);say("Local clip ready. Drag it to the timeline or Project bin.");
  }catch(e){say(e.message||"Could not open that local clip.");}
};
async function cleanup(){
  const s=session;session=null;
  if(s)try{await s.file.delete();}catch{}
}
function verifyHeader(bytes,name){
  const tag=String.fromCharCode(...bytes.slice(4,8));
  switch(extension(name)){
    case "mp4":case "mov":return ["ftyp","moov","mdat","wide","free"].includes(tag);
    case "png":return bytes[0]===137 && bytes[1]===80 && bytes[2]===78 && bytes[3]===71;
    case "jpg":case "jpeg":return bytes[0]===255 && bytes[1]===216 && bytes[2]===255;
    default:return false;
  }
}
window.addEventListener("message",async(e)=>{
  if(!accepts(e,view,base))return;
  const m=e.data;
  if(m.type==="workspace-app-ready"){view.style.visibility="visible";say("Select the Studio OS project you want to link.");return;}
  if(m.type==="hello"){context();return;}
  if(m.type==="workspace"){
    const id=typeof m.projectId==="string"?m.projectId:"";
    const code=typeof m.code==="string"?m.code:"";
    selected=/^[\w-]{1,80}$/.test(id)&&/^[\w-]{1,32}$/.test(code)?{id,code}:null;
    if(selected){view.style.visibility="visible";say("Select the Studio OS project you want to link.");}
    control();context();return;
  }
  if(!["begin","chunk","end","abort"].includes(m.type)||typeof m.id!=="string"||!/^[-\w]{8,80}$/.test(m.id))return;
  if(working){send("ack",{id:m.id,ok:false,error:"Another transfer is busy."});return;}
  working=true;control();
  try{
    if(m.type==="abort"){if(session?.id===m.id)await cleanup();}
    else if(m.type==="begin"){
      if(session)throw Error("A render is already being prepared.");
      const p=await active(), b=p&&bindings[p.path];
      if(!b || m.projectId!==b.id || selected?.id!==b.id)throw Error("Link this Workspace to the active Premiere project first.");
      if(typeof m.name!=="string")throw Error("Invalid render filename.");
      const suffix=extension(m.name),stem=leaf(m.name.replace(/\.[^.]+$/,""));
      if(!["mp4","mov","png","jpg","jpeg"].includes(suffix)||!stem)throw Error("Unsupported render format.");
      const dir=await fs.getEntryForPersistentToken(b.token).catch(()=>null);
      if(!dir?.isFolder)throw Error("The media folder is unavailable. Choose it again.");
      const file=await dir.createFile(b.code+"-"+stem+"-"+m.id.slice(-12)+"."+suffix,{overwrite:false});
      session={id:m.id,path:p.path,bytes:0,next:0,file,updatedAt:Date.now()};say("Saving render to "+dir.name+"…");
    }else{
      const s=session;if(!s||s.id!==m.id)throw Error("Transfer has expired. Prepare the render again.");
      if(m.type==="chunk"){
        if(m.index!==s.next)throw Error("Unexpected render chunk.");
        const bytes=decode64(m.bytes);
        if((s.next===0&&!verifyHeader(bytes,s.file.name))||s.bytes+bytes.length>MEDIA_LIMIT)throw Error("Unsupported or oversized media.");
        await s.file.write(bytes.buffer,{format:storage.formats.binary,append:s.next>0});
        s.bytes+=bytes.length;s.next++;s.updatedAt=Date.now();
      }else{
        const p=await active();
        if(s.bytes!==m.total||s.bytes<32)throw Error("Incomplete render.");
        if(s.path!==p?.path)throw Error("Premiere project changed, so this render was not added.");
        project=p;keep(s.file);session=null;say("Render saved. Drag it from the tray onto your chosen track.");
      }
    }
    send("ack",{id:m.id,ok:true});
  }catch(error){
    if(session?.id===m.id)await cleanup();
    const msg=String(error?.message||"Transfer failed.");say(msg);send("ack",{id:m.id,ok:false,error:msg});
  }finally{working=false;control();}
});
say("Waiting for the Workspace-only app. The full Studio OS site is not shown here.");
view.addEventListener("loaderror",()=>say("Workspace could not load. Check your connection and reopen the panel."));
view.setAttribute("src",base+"/studio-os/premiere");
void refresh();
setInterval(refresh,1500);
setInterval(()=>{if(!working&&session&&Date.now()-session.updatedAt>30000)void cleanup();},10000);

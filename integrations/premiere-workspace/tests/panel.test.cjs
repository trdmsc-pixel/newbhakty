const test = require("node:test"), assert = require("node:assert/strict");
const vm = require("node:vm"), fs = require("node:fs");
const p = require("../plugin/protocol.js");
test("native Adobe payload encodes local Mac and Windows paths",()=>{
  const path=JSON.parse(p.dragPayload({name:"Té #1.mp4",nativePath:"/a b/Té #1.mp4"}));
  assert.equal(path.version,"1.0.0");
  assert.equal(path.items[0].uri,"file:///a%20b/T%C3%A9%20%231.mp4");
  assert.equal(JSON.parse(p.dragPayload({name:"a.mov",nativePath:"C:\\Export\\a.mov"})).items[0].uri,"file:///C:/Export/a.mov");
  assert.throws(()=>p.dragPayload({name:"a.mp4",nativePath:"https://example.com/a.mp4"}));
  assert.throws(()=>p.dragPayload({name:"a.exe",nativePath:"/a.exe"}));
});
test("binary encoding preserves bytes and enforces chunk cap",()=>{
  const expected=Buffer.from(Array.from({length:p.CHUNK_LIMIT},(_,i)=>i%256));
  assert.deepEqual(Buffer.from(p.decode64(expected.toString("base64"))),expected);
  assert.throws(()=>p.decode64(Buffer.alloc(p.CHUNK_LIMIT+1).toString("base64")));
  assert.throws(()=>p.decode64("abc="+"!!!!"));
});
function harness(){
  const el=()=>({children:[],events:{},classList:new Set(),setAttribute(){},addEventListener(n,cb){this.events[n]=cb;},appendChild(x){this.children.push(x);},set innerHTML(s){this.children=[];}});
  const elements=new Map(), event={}, messages=[], files=[];
  const get=(id)=>{if(!elements.has(id))elements.set(id,el());return elements.get(id);};
  const view=get("workspace");view.postMessage=(m)=>messages.push(m);
  let activePath="/a.prproj";
  const active=()=>({path:activePath,name:"COM4",getActiveSequence:async()=>({name:"V3"})});
  const folder={isFolder:true,name:"Generations",async createFile(name){
    const f={name,nativePath:"/Media/Generations/"+name,data:Buffer.alloc(0),deleted:false,
      async write(buf,o){this.data=o.append?Buffer.concat([this.data,Buffer.from(buf)]):Buffer.from(buf);},
      async delete(){this.deleted=true;}};
    files.push(f);return f;
  }};
  vm.runInNewContext(fs.readFileSync(require.resolve("../plugin/panel.js"),"utf8"),{
    document:{getElementById:get,createElement:el},window:{addEventListener(n,cb){event[n]=cb;}},
    localStorage:{getItem:()=>null,setItem(){}},setInterval(){},console,
    require(n){if(n==="premierepro")return{Project:{getActiveProject:async()=>active()}};
      if(n==="uxp")return{storage:{localFileSystem:{getFolder:async()=>folder,createPersistentToken:async()=>"t",getEntryForPersistentToken:async()=>folder},formats:{binary:"binary"}}};
      return p;}
  });
  return {get,view,files,messages,change:()=>{activePath="/different.prproj";},
    send:async(fields,origin="https://www.thechantingstudio.in",source=view)=>event.message({origin,source,data:{scope:p.SCOPE,...fields}})};
}
test("verified project links and complete transfers only become draggable after end", async()=>{
  const h=harness(), id="request-0123456789";
  await h.send({type:"workspace",projectId:"uuid-1",code:"COM4"});
  await h.get("link").onclick();
  await h.send({type:"begin",id,projectId:"uuid-1",name:"P1.mp4"});
  const data=Buffer.concat([Buffer.from([0,0,0,24]),Buffer.from("ftypisom"),Buffer.alloc(64)]);
  await h.send({type:"chunk",id,index:0,bytes:data.toString("base64")});
  assert.equal(h.get("tray").children.length,0);
  await h.send({type:"end",id,total:data.length});
  assert.deepEqual(h.files[0].data,data);
  assert.equal(h.get("tray").children.length,1);
  let encoded;h.get("tray").children[0].events.dragstart({dataTransfer:{setData:(type,value)=>{assert.equal(type,"text/plain");encoded=JSON.parse(value);}}});
  assert.ok(encoded.items[0].uri.startsWith("file:///Media/Generations/COM4-P1"));
});
test("wrong origin, wrong project, broken transfers and project switches do not expose a clip",async()=>{
  const h=harness();
  await h.send({type:"workspace",projectId:"uuid-1",code:"COM4"});
  await h.get("link").onclick();
  const first={type:"begin",id:"request-000001",projectId:"uuid-1",name:"P1.mp4"};
  await h.send(first,"https://other.example");
  await h.send({...first,projectId:"different"});
  assert.equal(h.files.length,0);
  await h.send(first);
  await h.send({type:"chunk",id:first.id,index:0,bytes:Buffer.alloc(64).toString("base64")});
  assert.equal(h.files[0].deleted,true);
  await h.send({...first,id:"request-000002"});
  const bytes=Buffer.concat([Buffer.alloc(4),Buffer.from("ftyp"),Buffer.alloc(64)]);
  await h.send({type:"chunk",id:"request-000002",index:0,bytes:bytes.toString("base64")});
  h.change();
  await h.send({type:"end",id:"request-000002",total:bytes.length});
  assert.equal(h.files[1].deleted,true);
  assert.equal(h.get("tray").children.length,0);
});

test("unpatched Studio OS never replaces the workspace-only panel",async()=>{
  const h=harness();
  assert.equal(h.view.classList.has("is-app-ready"),false);
  await h.send({type:"workspace-app-ready"},"https://other.example");
  assert.equal(h.view.classList.has("is-app-ready"),false);
  await h.send({type:"workspace-app-ready"});
  assert.equal(h.view.classList.has("is-app-ready"),true);
});

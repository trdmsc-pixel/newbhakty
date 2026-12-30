/** Owner-only Android FCM, independent from the browser notification outbox. Never includes client text, email, or raw content. */
import { sign } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import { ownDatabase, privateWork } from './database.js';
import { privateDir } from './hostSecrets.js';
import { extractBearerToken, verifyOwnerJwt, verifyCronOrOwnerAuth, inQuietHours, isBuiltInOwner } from './studioOsRoutes.js';
import { type Category, type Credential, categoryForKind, credentialOf, envelope, registrationOf, stableId, TOKEN_URL, SEND_URL } from './androidPushPolicy.js';
const D='studio_android_devices', L='studio_android_deliveries';
const work = <R>(fn: Parameters<typeof privateWork<R>>[1]) => privateWork([D,L],fn);
const iso = (ms=Date.now()) => new Date(ms).toISOString();
const DAY=86400000;
const sqlDate=(v:unknown)=>{const t=String(v);return new Date(/^\d{4}-\d{2}-\d{2} \d{2}:/u.test(t)?t.replace(' ','T')+'Z':t).toISOString();};
/** The existing private server directory is outside public_html. A deployment never overwrites this key. */
export function loadAndroidCredential(): Credential | null {
  try {
    if (process.env.STUDIO_ANDROID_FCM_CREDENTIAL) return credentialOf(JSON.parse(process.env.STUDIO_ANDROID_FCM_CREDENTIAL));
    const file=path.join(privateDir(),'android-fcm.json');
    const fd=fs.openSync(file,fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try { const st=fs.fstatSync(fd); if (!st.isFile() || (st.mode & 0o077)!==0 || st.size>8192) return null; return credentialOf(JSON.parse(fs.readFileSync(fd,'utf8'))); } finally { fs.closeSync(fd); }
  } catch { return null; }
}
let access: {token:string;until:number}|null=null;
const b64=(v:unknown)=>Buffer.from(JSON.stringify(v)).toString('base64url');
async function token(c:Credential) {
  if (access && access.until>Date.now()+120000) return access.token;
  const now=Math.floor(Date.now()/1000), claims=`${b64({alg:'RS256',typ:'JWT'})}.${b64({iss:c.client_email,scope:'https://www.googleapis.com/auth/firebase.messaging',aud:TOKEN_URL,iat:now,exp:now+3000})}`;
  const assertion=`${claims}.${sign('RSA-SHA256',Buffer.from(claims),c.private_key).toString('base64url')}`;
  const r=await fetch(TOKEN_URL,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion})});
  if(!r.ok) throw new Error('FCM OAuth refused');
  const j=await r.json() as {access_token?:string;expires_in?:number};
  if(typeof j.access_token!=='string'||!j.expires_in) throw new Error('FCM OAuth invalid response');
  access={token:j.access_token,until:Date.now()+Math.min(j.expires_in,3000)*1000};return access.token;
}
type Device = {id:string;fid:string;registration:string;owner_email:string;categories:Category[];starts_at:string;lease_until:string};
type Event={id:string;category:Category;at:string;chatId?:string};
/** Read only opaque IDs and timestamps, never bodies or subjects. FCM is a nudge, not a data mirror. */
async function events():Promise<Event[]> {
  return work(async tx=>{
    const since=iso(Date.now()-DAY).slice(0,23).replace('T',' ');
    const rows=await tx.ask(`SELECT id, kind, created_at AS at FROM studio_notifications WHERE read_at IS NULL AND created_at > ? ORDER BY created_at DESC LIMIT 150`,since);
    const result:Event[]=rows.flatMap(r=>{const category=categoryForKind(r.kind); return category?[{id:r.id,category,at:sqlDate(r.at)}]:[];});
    const sources:[Category,string][]=[
      ['mail',`SELECT id,last_message_id AS version,last_message_at AS at FROM studio_email_threads WHERE archived_at IS NULL AND last_from='client' AND last_message_at>? AND last_message_id IS NOT NULL ORDER BY last_message_at DESC LIMIT 80`],
      ['projects',`SELECT id,updated_at AS version,updated_at AS at FROM studio_projects WHERE archived_at IS NULL AND updated_at>? ORDER BY updated_at DESC LIMIT 80`],
      ['tasks',`SELECT id,created_at AS version,created_at AS at FROM studio_tasks WHERE archived_at IS NULL AND status<>'done' AND created_at>? ORDER BY created_at DESC LIMIT 80`],
    ];
    if(await tx.has("SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='studio_copilot_turns'")) sources.push(['copilot',`SELECT id,chat_id,id AS version,updated_at AS at FROM studio_copilot_turns WHERE status='answered' AND provider<>'command' AND updated_at>? ORDER BY updated_at DESC LIMIT 80`]);
    for(const [category,query] of sources){for(const row of await tx.ask(query,since)){result.push({id:stableId(category,String(row.id),String(row.version)),category,at:sqlDate(row.at),...(category==='copilot'&&row.chat_id?{chatId:String(row.chat_id)}:{})});}}
    return result.sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
  });
}
/** A claim and re-check both use the locked row. Multiple workers cannot send the same delivery concurrently. */
async function claim(d:Device,e:Event):Promise<string|null>{
  return work(async tx=>{
    const live=await tx.row(D,'WHERE t.id=? FOR UPDATE',d.id);
    if(!live || live.registration!==d.registration || live.fid!==d.fid || Date.parse(live.lease_until)<=Date.now() || !live.categories.includes(e.category) || Date.parse(e.at)<Date.parse(live.starts_at)) return null;
    const id=stableId(d.id,d.registration,e.id), old=await tx.row(L,'WHERE t.id=? FOR UPDATE',id),now=iso();
    if(old && (old.state==='sent'||old.state==='dead'||Number(old.attempts)>=5||Date.parse(old.lease_until)>Date.now()))return null;
    const patch={state:'working',attempts:Number(old?.attempts||0)+1,lease_until:iso(Date.now()+120000),updated_at:now};
    if(old)await tx.change(L,old,patch);else await tx.insert(L,{id,device_id:d.id,event_id:e.id,registration:d.registration,...patch});return id;
  });
}
async function finish(id:string,d:Device,state:'sent'|'retry'|'dead',unregistered:boolean){
  await work(async tx=>{
    const row=await tx.row(L,'WHERE t.id=? FOR UPDATE',id);
    if(row&&row.state==='working') await tx.change(L,row,{state,lease_until:iso(Date.now()+ (state==='retry'? Math.min(Number(row.attempts)*60000,300000):0)),updated_at:iso()});
    if(unregistered){const live=await tx.row(D,'WHERE t.id=? FOR UPDATE',d.id);if(live?.registration===d.registration && live?.fid===d.fid)await tx.change(D,live,{lease_until:iso(),updated_at:iso()});}
  });
}
async function dispatch(c:Credential){
  if(inQuietHours())return {sent:0,quiet:true};
  const devices=await work(async tx=>{
    // Keep only recent delivery receipts (old source events are excluded at 24 hours).
    await tx.db.query(`DELETE FROM ${L} WHERE updated_at < UTC_TIMESTAMP(6)-INTERVAL 7 DAY LIMIT 200`);
    const rows=await tx.rows(D,'WHERE t.lease_until > UTC_TIMESTAMP(6) ORDER BY t.updated_at DESC LIMIT 20') as Device[];
    const valid:Device[]=[];
    for(const d of rows){
      if(isBuiltInOwner(d.owner_email)||await tx.has("SELECT 1 FROM studio_members m JOIN auth_users u ON u.id=m.user_id WHERE LOWER(u.email)=? AND m.role='owner' AND m.is_active=1 AND m.archived_at IS NULL",d.owner_email.toLowerCase())) valid.push(d);
    }
    return valid;
  });
  if(!devices.length)return {sent:0};
  const ev=await events();let sent=0,attempted=0;
  for(const d of devices){let count=0;for(const e of ev){
    if(count>=3 || attempted>=20)break;
    if(!d.categories.includes(e.category)||Date.parse(e.at)<Date.parse(d.starts_at))continue;
    const id=await claim(d,e);if(!id)continue;count++;attempted++;
    let state:'sent'|'retry'|'dead'='retry',unregistered=false;
    try {
      const bearer=await token(c),r=await fetch(SEND_URL,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{'content-type':'application/json',authorization:`Bearer ${bearer}`},body:JSON.stringify(envelope(d.fid,d.registration,e.id,e.category,e.chatId))});
      if(r.ok){state='sent';sent++;}else {const j=await r.json().catch(()=>null) as any;unregistered=r.status===404&&j?.error?.details?.some((x:any)=>x?.errorCode==='UNREGISTERED');if(unregistered)state='dead';else if(r.status===400)state='dead';else if(r.status===401)access=null;}
    }catch{/* retry at next lease; no private payloads or provider errors in logs */}
    await finish(id,d,state,unregistered);if(unregistered)break;
  }}
  return {sent,attempted};
}
export function registerAndroidPushRoutes(app:Express){
  app.post('/api/studio-os/android-push/register',async(req:Request,res:Response)=>{
    const who=await verifyOwnerJwt(extractBearerToken(req)).catch(()=>({ok:false,email:undefined}));
    if(!who.ok||!who.email)return void res.status(401).json({error:'Unauthorized.'});
    if(!ownDatabase()||!loadAndroidCredential())return void res.status(503).json({error:'Android push not configured.'});
    const reg=registrationOf(req.body);if(!reg)return void res.status(400).json({error:'Invalid registration.'});
    try{await work(async tx=>{
      const id=stableId('android-device',reg.fid),old=await tx.row(D,'WHERE t.id=? FOR UPDATE',id),now=iso();
      const patch={fid:reg.fid,registration:reg.registration,owner_email:who.email,categories:reg.categories,starts_at:old&&old.registration===reg.registration&&old.owner_email===who.email&&Date.parse(old.lease_until)>Date.now()?old.starts_at:now,lease_until:reg.categories.length?iso(Date.now()+14*DAY):now,updated_at:now};
      if(old)await tx.change(D,old,patch);else await tx.insert(D,{id,...patch});
    });res.json({ok:true,registered:true});}catch{res.status(503).json({error:'Registration temporarily unavailable.'});}
  });
  app.all('/api/cron/android-push',async(req:Request,res:Response)=>{
    if(!(await verifyCronOrOwnerAuth(req).catch(()=>false)))return void res.status(401).json({error:'Unauthorized.'});
    const credential=loadAndroidCredential();if(!credential||!ownDatabase())return void res.json({sent:0,configured:false});
    try{res.json(await dispatch(credential));}catch{res.status(503).json({error:'Android push temporarily unavailable.'});}
  });
}

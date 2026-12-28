/**
 * Admin Copilot — change anything on the website from one chat.
 * Two modes: AI (Gemini, free-form) and Commands (instant, no AI). Both propose the
 * same plan; you tick, Apply (to the draft) and Undo. "publish" pushes it live.
 * Open with the Copilot button in the admin header (next to Live site) or ⌘/Ctrl+J.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useMotionValue, useReducedMotion, useSpring } from "motion/react";
import { ArrowLeft, ArrowUp, Check, History, Loader2, Maximize2, Mic, MicOff, Minimize2, Plus, Sparkles, SquareTerminal, Undo2, X } from "lucide-react";
import { adminAuthHeaders } from "../../lib/adminAuth";
import { prepare, schemaForAI, type AdminAction, type AdminData } from "./adminActions";
import { HELP, runAdminCommand } from "./adminCommands";
import { recordContext, prepareRecord, type RecordEdit } from "./adminRecords";
import { CopilotPicker, useCopilotDictation } from "../../studio-os/components/StudioCopilotControls";
import { askConfirm } from "../../components/ConfirmDialog";
import "../../studio-os/components/StudioCopilotAura.css";
import "./AdminCopilot.css";

type Engine = "gemini" | "command";
const ADMIN_AIS = [{ key: "gemini", name: "Gemini", state: "ready" as const, reason: null }];
interface Msg {
  id: string;
  role: "user" | "model";
  text: string;
  actions?: AdminAction[];
  plan?: { status: "pending" | "applying" | "applied" | "cancelled" | "undone"; selected: string[]; undo?: UndoStep[]; results?: string[] };
  error?: boolean;
}
export type UndoStep = { kind: "setting"; key: string; prev: string } | { kind: "work"; id: string; prev: any } | { kind: "logo"; id: string; prev: boolean } | { kind: "records"; edits: RecordEdit[] };

export interface AdminCopilotProps {
  data: AdminData;
  activeTab: string;
  identity: string;
  onRecords: (edits:RecordEdit[])=>Promise<unknown>;
  onTab:(tab:string)=>void;
  onSetting: (key: string, value: string) => void;
  onWork: (id: string, patch: any) => Promise<unknown>;
  onLogo: (id: string, visible: boolean) => Promise<unknown>;
  onPublish: () => Promise<unknown>;
}

const STORE = "tcs_admin_copilot_v1";
const ENGINE_KEY = "tcs_admin_copilot_engine";
const uid = () => (crypto as any).randomUUID?.() || Math.random().toString(36).slice(2);
const AI_STARTERS = ["Make the hero headline sharper for brand clients", "Write 3 new FAQs about pricing and timelines", "Turn on the WhatsApp button and hide testimonials", "Give the site a warmer gold accent"];
const CMD_STARTERS = ["set hero headline line 1 to CINEMA AT AI SPEED", "turn on whatsapp bar", "hide project Metal Ticketing", "hero layout cinema", "help"];

function inline(text: string, key: string): React.ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`|_[^_]+_)/g).map((p, i) => {
    if (/^\*\*[^*]+\*\*$/.test(p)) return <strong key={`${key}-${i}`} style={{ color: "var(--a-text)" }}>{p.slice(2, -2)}</strong>;
    if (/^`[^`]+`$/.test(p)) return <code key={`${key}-${i}`} className="px-1 py-0.5 rounded text-[0.85em]" style={{ background: "var(--a-surface-2)" }}>{p.slice(1, -1)}</code>;
    if (/^_[^_]+_$/.test(p)) return <em key={`${key}-${i}`}>{p.slice(1, -1)}</em>;
    return <React.Fragment key={`${key}-${i}`}>{p}</React.Fragment>;
  });
}
const Md: React.FC<{ text: string }> = ({ text }) => (
  <div className="space-y-1.5">
    {text.split("\n").map((l, i) =>
      /^\s*-\s+/.test(l) ? (
        <div key={i} className="flex gap-2 pl-1"><span style={{ color: "var(--a-text-3)" }}>•</span><span>{inline(l.replace(/^\s*-\s+/, ""), `l${i}`)}</span></div>
      ) : l.trim() ? <p key={i}>{inline(l, `l${i}`)}</p> : <div key={i} className="h-1" />
    )}
  </div>
);

export const AdminCopilot: React.FC<AdminCopilotProps> = ({ data, activeTab, identity, onSetting, onWork, onLogo, onPublish, onRecords, onTab }) => {
  const reduce = useReducedMotion();
  const [open, setOpen] = useState<"closed" | "drawer" | "focus">("closed");
  const [engine, setEngineState] = useState<Engine>(() => {
    try {
      const saved=localStorage.getItem(ENGINE_KEY);
      return saved==="command"?"command":"gemini";
    } catch {
      return "gemini";
    }
  });
  const storageKey=STORE+":"+identity.toLowerCase();
  type Chat={id:string;messages:Msg[];draft:string};
  const [chats,setChats]=useState<Chat[]>(()=>{
    try{const rows=JSON.parse(sessionStorage.getItem(storageKey)||"[]");return Array.isArray(rows)?rows.slice(0,12).filter(c=>typeof c.id==="string"&&Array.isArray(c.messages)&&typeof c.draft==="string"):[];}catch{return [];}
  });
  const [activeChat,setActiveChat]=useState(()=>chats[0]?.id||uid());
  const messages=chats.find(x=>x.id===activeChat)?.messages||[];
  const input=chats.find(x=>x.id===activeChat)?.draft||"";
  const updateChat=(update:(c:Chat)=>Chat)=>setChats(rows=>{
    const current=rows.find(c=>c.id===activeChat)||{id:activeChat,messages:[],draft:""};
    return [update(current),...rows.filter(c=>c.id!==activeChat)].slice(0,12);
  });
  const setMessages=(change:Msg[]|((m:Msg[])=>Msg[]))=>updateChat(c=>({...c,messages:typeof change==="function"?change(c.messages):change}));
  const setInput=(draft:string)=>updateChat(c=>({...c,draft}));
  const [historyOpen,setHistoryOpen]=useState(false);
  const [pick,setPick]=useState(false);
  const [access,setAccess]=useState<"checking"|"granted"|"denied">("checking");
  const [voiceError,setVoiceError]=useState("");
  const [file,setFile]=useState<{name:string;mimeType:string;base64:string}|null>(null);
  const fileRef=useRef<HTMLInputElement>(null);
  const attachImage=(f:File|undefined)=>{
    if(!f)return;
    if(!["image/png","image/jpeg","image/webp"].includes(f.type)||f.size>2_000_000){setVoiceError("Attach a PNG, JPG, or WebP image under 2 MB.");return;}
    const reader=new FileReader();
    reader.onload=()=>setFile({name:f.name,mimeType:f.type,base64:String(reader.result).split(",")[1]});
    reader.onerror=()=>setVoiceError("The image could not be read.");
    reader.readAsDataURL(f);
  };
  const [busy, setBusy] = useState(false);
  const [applying,setApplying]=useState(false);
  const lock=useRef(false);
  const dictate=useCopilotDictation(setInput,e=>setVoiceError(e.replace("for Studio OS","for Website Admin")));
  const togglePicker=useCallback(()=>setPick(p=>!p),[]);
  const panel=useRef<HTMLElement>(null);
  const auraX=useMotionValue(0),auraY=useMotionValue(0),auraOpacity=useMotionValue(0);
  const sheenX=useSpring(auraX,{stiffness:205,damping:30,mass:.55});
  const sheenY=useSpring(auraY,{stiffness:205,damping:30,mass:.55});
  const sheenOpacity=useSpring(auraOpacity,{stiffness:170,damping:24});
  const moveAura=(event:React.PointerEvent<HTMLElement>)=>{
    if(reduce||event.pointerType!=="mouse")return;
    const rect=event.currentTarget.getBoundingClientRect();
    auraX.set(event.clientX-rect.left-130);auraY.set(event.clientY-rect.top-130);auraOpacity.set(1);
  };
  async function verifiedAccess(){
    try{return (await fetch("/api/admin/copilot/access",{headers:await adminAuthHeaders(),cache:"no-store"})).status===204;}catch{return false;}
  }
  useEffect(()=>{
    if(open==="closed")return;
    let active=true;
    setAccess("checking");
    void verifiedAccess().then(ok=>{if(active)setAccess(ok?"granted":"denied");});
    return ()=>{active=false;};
  },[open==="closed"]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const dataRef = useRef(data);
  dataRef.current = data;
  // Latest callbacks (publish must see the draft after this plan's own changes).
  const publishRef = useRef(onPublish);
  publishRef.current = onPublish;

  const setEngine = (e: Engine) => {
    setEngineState(e);
    try {
      localStorage.setItem(ENGINE_KEY, e);
    } catch {
      /* ignore */
    }
    setTimeout(() => inputRef.current?.focus(), 60);
  };

  useEffect(() => {
    try {sessionStorage.setItem(storageKey,JSON.stringify(chats.map(c=>({...c,messages:c.messages.slice(-40)}))));}catch{}
  },[chats,storageKey]);
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: reduce ? "auto" : "smooth" });
  }, [messages, busy, reduce]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j") {
        e.preventDefault();
        setOpen((o) => (o === "closed" ? "drawer" : "closed"));
      } else if (e.key === "Escape") setOpen((o) => (o === "focus" ? "drawer" : o === "drawer" ? "closed" : o));
    };
    const toggle = () => setOpen((o) => (o === "closed" ? "drawer" : "closed"));
    window.addEventListener("keydown", onKey);
    window.addEventListener("tcs:admin-copilot", toggle);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("tcs:admin-copilot", toggle);
    };
  }, []);
  useEffect(() => {
    if (open==="closed"){setPick(false);dictate.abort();return;}
    const timer=window.setTimeout(()=>inputRef.current?.focus({preventScroll:true}),120);
    return ()=>window.clearTimeout(timer);
  }, [open]);

  useEffect(()=>{
    if(open!=="drawer")return;
    const outside=(event:PointerEvent)=>{
      const target=event.target;
      if(window.matchMedia("(max-width: 767px)").matches||!(target instanceof Element)||panel.current?.contains(target)||target.closest('[aria-label*="Copilot"],[role="alertdialog"]'))return;
      setOpen("closed");
    };
    document.addEventListener("pointerdown",outside);
    return ()=>document.removeEventListener("pointerdown",outside);
  },[open]);

  const reply = (text: string, raw: { tool: string; args: any }[] = [], extra: string[] = []) => {
    const { actions, errors } = prepare(raw, dataRef.current);
    const notes = [...extra, ...errors];
    setMessages((m) => [
      ...m,
      {
        id: uid(),
        role: "model",
        text: (actions.length ? text : raw.length ? "Nothing to change." : text) + (notes.length ? `\n\n${notes.map((n) => `- ${n}`).join("\n")}` : ""),
        actions: actions.length ? actions : undefined,
        plan: actions.length ? { status: "pending", selected: actions.map((a) => a.id) } : undefined,
      },
    ]);
  };

  const send = async (arg?: string) => {
    const text = (arg ?? input).trim();
    if ((!text&&!file) || busy || applying || access!=="granted" || dictate.listening) return;
    const requestText=text||"Describe the attached visual for this website. Do not edit anything.";
    const attachment=engine!=="command"?file:null;
    setFile(null);
    const history = [...messages, { id: uid(), role: "user" as const, text:requestText }];
    setMessages(history);
    setInput("");
    const jump=text.match(/^open\s+(.+?)\s*$/i);
    if(jump){
      const tabs:Record<string,string>={design:"design",text:"content",copy:"content",media:"media","videos and images":"media",portfolio:"portfolio","selected work":"portfolio",brands:"brand_logos",testimonials:"testimonials",form:"form","lead form":"form",faq:"faq",menu:"footer",footer:"footer",seo:"ads",ads:"ads",inquiries:"submissions",assets:"assets",analytics:"analytics"};
      const tab=Object.hasOwn(tabs,jump[1].trim().toLowerCase())?tabs[jump[1].trim().toLowerCase()]:null;
      if(tab){onTab(tab);setOpen("closed");reply("Opened "+jump[1]+".");return;}
    }
    if (engine === "command") {
      const r = runAdminCommand(text, dataRef.current);
      if (r.kind === "actions") reply("Here's the plan — check it and apply.", r.actions, r.notes);
      else reply(r.text);
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/admin/copilot/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await adminAuthHeaders()) },
        body: JSON.stringify({
          model:engine,
          ...(attachment?{image:{mimeType:attachment.mimeType,base64:attachment.base64}}:{}),
          messages: history.filter((m) => !m.error).slice(-20).map((m) => ({ role: m.role, text: m.text + (m.plan?.status === "applied" ? "\n[Plan applied to draft]" : "") })),
          context: { fields: schemaForAI(dataRef.current.settings), records: recordContext(dataRef.current.records), tab: activeTab },
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `AI request failed (${res.status})`);
      reply(body.text, body.actions || []);
    } catch (e: any) {
      setMessages((m) => [...m, { id: uid(), role: "model", text: `${e?.message || "AI is unavailable."}\n\nCommands mode works without AI — try switching.`, error: true }]);
    } finally {
      setBusy(false);
    }
  };

  const patchPlan = (id: string, plan: Partial<NonNullable<Msg["plan"]>>) => setMessages((l) => l.map((m) => (m.id === id && m.plan ? { ...m, plan: { ...m.plan, ...plan } } : m)));

  const apply = async (msg: Msg) => {
    if(lock.current)return;
    const chosen=(msg.actions||[]).filter(a=>msg.plan?.selected.includes(a.id));
    if(!chosen.length)return;
    lock.current=true;setApplying(true);
    const undo:UndoStep[]=[], results:string[]=[];
    try {
      if(!await verifiedAccess())throw Error("Sign in as Website Admin before applying.");
      const publish=chosen.some(a=>a.tool==="publish");
      const live=chosen.some(a=>["update_work","update_logo","edit_record"].includes(a.tool));
      if(publish&&chosen.length!==1)throw Error("Publish must be reviewed on its own. Apply draft changes first.");
      if(live&&!await askConfirm("Apply the selected record changes to the live website now?"))return;
      patchPlan(msg.id,{status:"applying"});
      const d=dataRef.current;
      const edits:RecordEdit[]=[], reverse:RecordEdit[]=[];
      let faq=d.settings.hp_faq||"";
      for(const a of chosen){
        if(a.tool==="edit_record"||a.tool==="update_work"||a.tool==="update_logo"){
          const {id,title,name,visible,...p}=a.args;
          const args=a.tool==="edit_record"?a.args:{group:a.tool==="update_work"?"works":"logos",id,patch:a.tool==="update_work"?p:{is_visible:visible}};
          const fresh=prepareRecord(d.records||{},args);
          if(!fresh)throw Error("A selected website record changed or is no longer eligible. Ask for a fresh plan.");
          edits.push(fresh.edit);reverse.unshift({...fresh.edit,patch:fresh.previous});
        }
      }
      if(edits.length){
        if(await onRecords(edits)!==true)throw Error("A website record could not be saved. Review current values before retrying.");
        undo.push({kind:"records",edits:reverse});
        results.push(edits.length+" record change(s) saved live");
      }
      for(const a of chosen){
        if(a.tool==="set_settings"){
          const again=prepare([{tool:a.tool,args:a.args}],dataRef.current);
          if(!again.actions.length)continue;
          for(const c of again.actions.flatMap(x=>x.args.changes)){
            undo.push({kind:"setting",key:c.key,prev:d.settings[c.key]??""});onSetting(c.key,c.value);
          }
          results.push("Setting changed in the draft");
        }else if(a.tool==="add_faq"){
          const key="hp_faq";
          const list=JSON.parse(faq||"[]");
          if(!Array.isArray(list))throw Error("Invalid existing FAQ list.");
          undo.push({kind:"setting",key,prev:faq});
          faq=JSON.stringify([...list,{q:a.args.q,a:a.args.a}]);onSetting(key,faq);
          results.push("FAQ added to the draft");
        }else if(a.tool==="publish"){
          const result = await publishRef.current();
          if (result === "review") { results.push("Publish review opened. No live changes made."); setOpen("closed"); }
          else if (result === true) results.push("Published to the live website");
          else throw Error("The website draft was not published.");
        }
      }
      patchPlan(msg.id,{status:"applied",undo,results});
    }catch(e:any){patchPlan(msg.id,{status:"applied",undo,results:[...results,"Stopped: "+(e?.message||"error")]});}
    finally{lock.current=false;setApplying(false);}
  };

  const undoPlan = async (msg:Msg) => {
    if(lock.current)return;
    lock.current=true;setApplying(true);
    try{
      if(!await verifiedAccess())throw Error("Sign in as Website Admin before undoing.");
      const steps=[...(msg.plan?.undo||[])].reverse();
      if(steps.some(u=>u.kind!=="setting")&&!await askConfirm("Undo these edits on the live website now?"))return;
      patchPlan(msg.id,{status:"applying"});
      for(const u of steps){
        if(u.kind==="setting")onSetting(u.key,u.prev);
        else if(u.kind==="records"){if(await onRecords(u.edits)!==true)throw Error("The website records could not all be restored.");}
        else if(u.kind==="work")await onWork(u.id,u.prev);
        else if(u.kind==="logo")await onLogo(u.id,u.prev);
      }
      patchPlan(msg.id,{status:"undone"});
    }catch(e:any){patchPlan(msg.id,{status:"applied",results:[e?.message||"Undo failed."]});}
    finally{lock.current=false;setApplying(false);}
  };

  const focus = open === "focus";
  return (
    <>
      <AnimatePresence>
        {open !== "closed" && (
          <>
            {focus && <motion.div className="fixed inset-0 z-[80] bg-black/40 backdrop-blur-[2px]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{duration:.18}} onClick={() => setOpen("closed")} />}
            <motion.aside
              key={`admin-copilot-${open}`}
              ref={panel}
              role="dialog"
              aria-modal={focus||undefined}
              data-activity={dictate.listening?"listening":busy?"working":"idle"}
              onPointerMove={moveAura}
              onPointerLeave={()=>auraOpacity.set(0)}
              aria-label="Website Copilot"
              className={"studio-ai-pane admin-copilot-pane "+(
                focus
                  ? "fixed z-[81] inset-0 md:inset-auto md:left-1/2 md:top-1/2 md:-translate-x-1/2 md:-translate-y-1/2 md:w-[820px] md:max-w-[calc(100vw-48px)] md:h-[86vh] md:rounded-[18px] flex flex-col border shadow-2xl"
                  : "fixed z-[81] inset-0 md:inset-auto md:right-3 md:top-3 md:bottom-3 md:w-[454px] md:rounded-[18px] flex flex-col border shadow-2xl"
              )}
              style={{borderColor:"var(--studio-ai-line)"}}
              initial={reduce ? { opacity: 0 } : focus ? { opacity: 0, scale: 0.97 } : { opacity: 0, x: 40 }}
              animate={reduce ? { opacity: 1 } : focus ? { opacity: 1, scale: 1 } : { opacity: 1, x: 0 }}
              exit={reduce ? { opacity: 0 } : focus ? { opacity: 0, scale: 0.97 } : { opacity: 0, x: 40 }}
              transition={{ duration: reduce ? .12 : focus ? .20 : .22, ease: [0.22, 1, 0.36, 1] }}
            >
              <div className="studio-ai-cursor-field" aria-hidden="true"><motion.i style={{x:sheenX,y:sheenY,opacity:sheenOpacity}}/></div>
              <div className="studio-ai-cursor-edge" aria-hidden="true"><motion.i style={{x:sheenX,y:sheenY,opacity:sheenOpacity}}/></div>
              <header className="studio-ai-header">
                <button type="button" aria-label="Back to Website Admin" className="studio-ai-icon studio-ai-back" onClick={()=>setOpen("closed")}><ArrowLeft size={18}/><span>Admin</span></button>
                <div className="studio-ai-title"><p>Website Copilot</p><span>{engine==="command"?"Commands · no AI":"Gemini"}</span></div>
                <div className="studio-ai-head-actions">
                  <button type="button" className="studio-ai-icon" aria-label="Saved chats" aria-expanded={historyOpen} onClick={()=>setHistoryOpen(v=>!v)}><History size={17}/></button>
                  <button type="button" className="studio-ai-icon studio-ai-new-chat" disabled={busy||applying} onClick={()=>{dictate.abort();setFile(null);setActiveChat(uid());setHistoryOpen(false);}} aria-label="New chat"><Plus size={18}/></button>
                  <button type="button" className="studio-ai-icon studio-ai-desktop-only" onClick={()=>setOpen(focus?"drawer":"focus")} aria-label={focus?"Dock to side":"Focus mode"}>{focus?<Minimize2 size={17}/>:<Maximize2 size={17}/>}</button>
                  <button type="button" className="studio-ai-icon studio-ai-desktop-only" onClick={()=>setOpen("closed")} aria-label="Close Copilot"><X size={17}/></button>
                </div>
              </header>
              {historyOpen&&<section aria-label="Chat history" className="sos-copilot-sessions admin-copilot-history px-4 py-3">
                <p className="text-xs pb-1">Website chats on this device</p>
                {chats.map(c=><button key={c.id} type="button" aria-pressed={c.id===activeChat} disabled={busy||applying} onClick={()=>{dictate.abort();setFile(null);setActiveChat(c.id);setHistoryOpen(false);}}>
                  {(c.messages.find(m=>m.role==="user")?.text||c.draft||"New website chat").slice(0,90)}
                </button>)}
              </section>}
              {/* Messages */}
              <div ref={scrollRef} className="studio-ai-messages" aria-label="Conversation" role="log" aria-live="polite">
                {access!=="granted"&&<p className="admin-copilot-access" role="status">{access==="checking"?"Checking Website Admin access…":"Use the studio owner sign-in or the configured server admin password to use Copilot."}</p>}
                {access==="granted"&&messages.length===0&&<div className="studio-ai-welcome studio-ai-reveal" key={activeChat}>
                  <div className="studio-ai-orb" aria-hidden="true">
                    <svg viewBox="0 0 80 80" fill="none" focusable="false"><defs><linearGradient id="admin-copilot-orb-core" x1="8" y1="10" x2="77" y2="75" gradientUnits="userSpaceOnUse"><stop stopColor="#d6f7ff"/><stop offset=".43" stopColor="#95abff"/><stop offset="1" stopColor="#d59cf3"/></linearGradient></defs>
                      <circle cx="40" cy="40" r="36" fill="url(#admin-copilot-orb-core)" fillOpacity=".2" stroke="url(#admin-copilot-orb-core)" strokeWidth="1.4"/>
                      <path d="M40 11c1 16 12 27 29 29-17 2-28 13-29 29-2-16-13-27-29-29 16-2 27-13 29-29Z" fill="url(#admin-copilot-orb-core)"/>
                      <circle cx="40" cy="40" r="5" fill="white" fillOpacity=".8"/>
                    </svg>
                  </div>
                  <p className="studio-ai-kicker">THE CHANTING STUDIO</p>
                  <h2>{engine==="command"?"Tell Admin what to do.":<>Hello!<br/>Let’s make something<br/>worth sharing.</>}</h2>
                  <p className="studio-ai-welcome-copy">{engine==="command"?"Run Website Admin commands without an online model.":"Ask about your website, draft copy or review a change."}</p>
                </div>}
                {access==="granted"&&messages.map((m) =>
                  m.role === "user" ? (
                    <div key={m.id} className="flex flex-col items-end gap-1 studio-ai-user-row">
                      <div className="studio-ai-user-message max-w-[85%] px-3.5 py-2.5 rounded-[18px] rounded-br-[6px] text-white whitespace-pre-wrap">{m.text}</div>
                    </div>
                  ) : (
                    <div key={m.id} className="space-y-3 studio-ai-model-row">
                      <div className={m.error ? "px-3.5 py-2.5 rounded-[14px]" : ""} style={m.error ? { background: "var(--a-warn-bg)", color: "var(--a-warn-text)" } : undefined}>
                        {m.error ? <p className="whitespace-pre-wrap">{m.text}</p> : <Md text={m.text} />}
                      </div>
                      {m.actions && m.plan && (
                        <PlanCard
                          msg={m}
                          onToggle={(id) => patchPlan(m.id, { selected: m.plan!.selected.includes(id) ? m.plan!.selected.filter((x) => x !== id) : [...m.plan!.selected, id] })}
                          onApply={() => {if(!applying)void apply(m);}}
                          onCancel={() => patchPlan(m.id, { status: "cancelled" })}
                          onUndo={() => undoPlan(m)}
                        />
                      )}
                    </div>
                  )
                )}
                {busy && (
                  <div className="flex items-center gap-2" style={{ color: "var(--a-text-3)", fontSize: 13 }}>
                    <Loader2 className="w-4 h-4 animate-spin" /> Reading the website settings…
                  </div>
                )}
              </div>

              {/* Composer */}
              <div className="studio-ai-footer admin-copilot-footer">
                <div className="studio-ai-composer" data-listening={dictate.listening}>
                  <textarea
                    ref={inputRef}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        void send();
                      }
                    }}
                    rows={1} maxLength={1600} disabled={access!=="granted"}
                    placeholder={engine !== "command" ? "e.g. make the hero feel more premium…" : "e.g. set hero headline line 1 to …"}
                    aria-label="Message the website Copilot"
                    className="studio-ai-input"
                  />
                  <div className="studio-ai-toolbar">
                  <input ref={fileRef} type="file" className="hidden" accept="image/png,image/jpeg,image/webp" onChange={e=>{attachImage(e.target.files?.[0]);e.currentTarget.value="";}}/>
                  <button type="button" className="studio-ai-icon studio-ai-plus" aria-label="Attach a reference image" disabled={engine==="command"||busy||access!=="granted"} onClick={()=>fileRef.current?.click()}><Plus size={20}/></button>
                  <CopilotPicker ais={ADMIN_AIS} only={["gemini","command"]} value={engine} open={pick} disabled={busy} onToggle={togglePicker} onSelect={value=>{setEngine(value==="command"?"command":"gemini");setPick(false);}}/>
                  <span className="studio-ai-spacer"/>
                  {dictate.supported&&<button type="button" disabled={busy||access!=="granted"} className="studio-ai-icon" aria-label={dictate.listening?"Stop dictation":"Dictate in Hindi"} onClick={()=>{setVoiceError("");if(dictate.listening)dictate.stop();else dictate.start(input,"hi-IN");}}>
                    {dictate.listening?<MicOff size={15}/>:<Mic size={15}/>}</button>}
                  <button type="button" onClick={() => send()} disabled={busy || applying || dictate.listening || access!=="granted" || (!input.trim()&&!file)} aria-label="Send" className="studio-ai-send" data-sending={busy}>
                    <span>{busy?<Loader2 className="animate-spin" size={19}/>:<ArrowUp size={20}/>}</span>
                  </button></div>
                </div>
                {access==="granted"&&!messages.length&&<div className="studio-ai-suggestions" aria-label="Suggested prompts">{(engine==="command"?CMD_STARTERS:AI_STARTERS).map(sample=><button key={sample} type="button" onClick={()=>void send(sample)}>{sample}</button>)}</div>}
                {file&&<button type="button" aria-label="Remove reference image" className="studio-ai-icon" onClick={()=>setFile(null)}>{file.name.slice(0,42)} <X size={14}/></button>}
                {voiceError&&<p role="alert" className="text-xs">{voiceError}</p>}
                <p className="px-1" style={{ color: "var(--a-text-3)", fontSize: 12 }}>
                  {engine !== "command" ? "AI reads your settings to suggest changes. Nothing changes until you apply." : "Commands: instant, no AI. Chain with a new line, “;” or “then”. Say “publish” to open the review."}
                </p>
              </div>
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </>
  );
};

const PlanCard: React.FC<{ msg: Msg; onToggle: (id: string) => void; onApply: () => void; onCancel: () => void; onUndo: () => void }> = ({ msg, onToggle, onApply, onCancel, onUndo }) => {
  const plan = msg.plan!;
  const pending = plan.status === "pending";
  return (
    <div className="rounded-[18px] border overflow-hidden" style={{ borderColor: "var(--a-line)", background: "var(--a-surface-1)" }}>
      <div className="px-3.5 py-2.5 border-b flex items-center justify-between" style={{ borderColor: "var(--a-line)", background: "var(--a-surface-2)" }}>
        <span className="font-semibold" style={{ color: "var(--a-text)", fontSize: 12 }}>Plan</span>
        <span style={{ color: "var(--a-text-3)", fontSize: 12.5 }}>
          {plan.status === "applied" ? "Applied" : plan.status === "undone" ? "Undone" : plan.status === "cancelled" ? "Cancelled" : plan.status === "applying" ? "Working…" : `${plan.selected.length} of ${msg.actions!.length} selected`}
        </span>
      </div>
      <div className="divide-y" style={{ borderColor: "var(--a-line)" }}>
        {msg.actions!.map((a) => (
          <label key={a.id} className={`flex gap-3 px-3.5 py-3 ${pending ? "cursor-pointer" : ""}`}>
            <input type="checkbox" className="mt-1" disabled={!pending} checked={plan.selected.includes(a.id)} onChange={() => onToggle(a.id)} />
            <span className="min-w-0">
              <span className="block font-semibold" style={{ color: "var(--a-text)", fontSize: 13 }}>{a.title}{a.tool === "update_work" || a.tool === "update_logo" || a.tool === "edit_record" ? <span className="font-normal" style={{ color: "var(--a-text-3)" }}> · saves immediately</span> : null}</span>
              {a.lines.map((l, i) => (
                <span key={i} className="block break-words" style={{ color: "var(--a-text-2)", fontSize: 12 }}>{l}</span>
              ))}
            </span>
          </label>
        ))}
      </div>
      {plan.results?.length ? <div className="px-3.5 py-2 border-t" style={{ borderColor: "var(--a-line)", color: "var(--a-text-3)", fontSize: 12 }}>{plan.results.join(" · ")}</div> : null}
      <div className="px-3.5 py-2.5 border-t flex justify-end gap-2" style={{ borderColor: "var(--a-line)" }}>
        {pending && (
          <>
            <button type="button" onClick={onCancel} className="h-9 px-4 rounded-full font-medium" style={{ color: "var(--a-text-2)", fontSize: 13 }}>Cancel</button>
            <button type="button" onClick={onApply} disabled={!plan.selected.length} className="a-shine h-9 px-4 rounded-full font-semibold text-white inline-flex items-center gap-1.5 disabled:opacity-40" style={{ background: "var(--a-accent)", fontSize: 13 }}>
              <Check className="w-4 h-4" /> Apply
            </button>
          </>
        )}
        {plan.status === "applying" && <Loader2 className="w-4 h-4 animate-spin" />}
        {plan.status === "applied" && plan.undo?.length ? (
          <button type="button" onClick={onUndo} className="h-9 px-4 rounded-full font-semibold inline-flex items-center gap-1.5 border" style={{ borderColor: "var(--a-line)", color: "var(--a-text)", fontSize: 13 }}>
            <Undo2 className="w-4 h-4" /> Undo
          </button>
        ) : null}
      </div>
    </div>
  );
};

export { HELP as ADMIN_COPILOT_HELP };

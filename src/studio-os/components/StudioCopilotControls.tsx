import {romanHindi} from "../../../lib/ai/romanHindi";
import React,{useEffect,useRef} from "react";
import {AnimatePresence,motion,useReducedMotion} from "motion/react";
import {Asterisk,Check,ChevronDown,Command,Orbit,Sparkle} from "lucide-react";

/** An AI that can be called, with its real state. */
export interface CopilotAi{key:string;name:string;state:"ready"|"away"|"setup"|"blocked";reason:string|null}
const MARKS:Record<string,React.ComponentType<{size?:number;strokeWidth?:number}>>={claude:Asterisk,chatgpt:Orbit,gemini:Sparkle,command:Command};
const KNOWN=[["claude","Claude"],["chatgpt","Nova"],["gemini","Gemini"]] as const;
const SAYS={ready:"Ready",away:"Its Mac is not on. It comes when it is back",setup:"Needs set-up in Settings",blocked:"Switched off"} as const;
export function CopilotPicker({ais,only,value,open,disabled,onToggle,onSelect}:{ais:CopilotAi[];only?:string[];value:string;open:boolean;disabled?:boolean;onToggle:()=>void;onSelect:(value:string)=>void}){
 const reduce=useReducedMotion(),root=useRef<HTMLDivElement>(null),first=useRef<HTMLButtonElement>(null),trigger=useRef<HTMLButtonElement>(null);
 const items=[
  ...KNOWN.map(([id,name])=>{const a=ais.find(x=>x.key===id);return {id:id as string,label:a?.name||name,state:a?.state||"setup",description:a?(a.state==="blocked"&&a.reason)||SAYS[a.state]:"Not connected yet"};}),
  ...ais.filter(a=>!KNOWN.some(([id])=>id===a.key)).map(a=>({id:a.key,label:a.name,state:a.state,description:SAYS[a.state] as string})),
  {id:"command",label:"Commands",state:"none",description:"Direct requests, no AI"},
 ].map(x=>({...x,icon:MARKS[x.id]||Sparkle})).filter(x=>!only||only.includes(x.id));
 const current=items.find(x=>x.id===value)||items[0];
 useEffect(()=>{
  if(!open)return;
  first.current?.focus({preventScroll:true});
  const outside=(event:PointerEvent)=>{if(!root.current?.contains(event.target as Node))onToggle();};
  const keys=(event:KeyboardEvent)=>{
   if(event.key==="Escape"){event.preventDefault();event.stopImmediatePropagation();onToggle();trigger.current?.focus();return;}
   if(!["ArrowUp","ArrowDown","Home","End"].includes(event.key))return;
   const buttons=Array.from(root.current?.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]")??[]) as HTMLButtonElement[];
   if(!buttons.length)return;
   event.preventDefault();
   const at=buttons.indexOf(document.activeElement as HTMLButtonElement);
   const next=event.key==="Home"?0:event.key==="End"?buttons.length-1:(at+(event.key==="ArrowDown"?1:-1)+buttons.length)%buttons.length;
   buttons[next]?.focus();
  };
  document.addEventListener("pointerdown",outside);
  document.addEventListener("keydown",keys,true);
  return()=>{document.removeEventListener("pointerdown",outside);document.removeEventListener("keydown",keys,true);};
 },[open,onToggle]);
 return <div className="studio-ai-picker" ref={root}>
   <button ref={trigger} type="button" disabled={disabled} className="studio-ai-model-pill" aria-haspopup="menu" aria-expanded={open} aria-label={"Choose who to call: "+current.label} onClick={onToggle}><current.icon size={14}/><span>{current.label}</span><ChevronDown size={12}/></button>
   <AnimatePresence>{open&&<motion.div key="models" className="studio-ai-model-menu" role="menu" aria-label="Who to call"
     initial={reduce?{opacity:0}:{opacity:0,y:8,scale:.965}} animate={{opacity:1,y:0,scale:1}} exit={reduce?{opacity:0}:{opacity:0,y:5,scale:.98}} transition={{duration:reduce?.12:.20}}>
     <span className="studio-ai-menu-heading">Who should come</span>
     {items.map((item,i)=><button ref={i===0?first:undefined} type="button" key={item.id} role="menuitemradio" aria-checked={value===item.id} onClick={()=>{onSelect(item.id);trigger.current?.focus({preventScroll:true});}}>
       <span className="studio-ai-model-icon" data-state={item.state}><item.icon size={17} strokeWidth={1.6}/></span>
       <span className="studio-ai-model-text"><b>{item.label}</b><small>{item.description}</small></span>
       {value===item.id&&<Check size={16} className="studio-ai-model-check" aria-hidden="true"/>}
     </button>)}
   </motion.div>}</AnimatePresence>
 </div>;
}
type Rec={lang:string;interimResults:boolean;continuous:boolean;start:()=>void;stop:()=>void;abort:()=>void;onresult:any;onend:any;onerror:any};
export function useCopilotDictation(setDraft:(value:string)=>void,onError:(message:string)=>void){
 const [listening,setListening]=React.useState(false),ref=React.useRef<Rec|null>(null);
 const current=React.useRef({setDraft,onError});current.current={setDraft,onError};
 const Constructor=typeof window!=="undefined"?((window as any).SpeechRecognition||(window as any).webkitSpeechRecognition):undefined;
 const stop=()=>{if(ref.current){try{ref.current.stop();}catch{}setListening(false);}};
 const abort=()=>{if(ref.current){const r=ref.current;ref.current=null;try{r.abort();}catch{}setListening(false);}};
 useEffect(()=>()=>{const r=ref.current;ref.current=null;if(r)try{r.abort();}catch{}},[]);
 function start(base:string,language:"hi-IN"|"en-IN"="hi-IN"){
  if(!Constructor){current.current.onError("Dictation isn't supported in this browser.");return;}
  if(ref.current){stop();return;}
  const rec:Rec=new Constructor();ref.current=rec;
  rec.lang=language;rec.interimResults=true;rec.continuous=true;
  rec.onresult=(event:any)=>{
   if(rec!==ref.current)return;
   const spoken=Array.from(event.results as ArrayLike<any>).map(result=>romanHindi(String(result[0]?.transcript||"")).trim()).filter(Boolean).join(" ");
   if(spoken)current.current.setDraft((base.trimEnd()+(base?" ":"")+spoken).slice(0,1600));
  };
  rec.onend=()=>{if(ref.current===rec){ref.current=null;setListening(false);}};
  rec.onerror=(event:any)=>{
   if(ref.current!==rec)return;
   if(event.error!=="aborted")current.current.onError(event.error==="not-allowed"?"Microphone access is off for Studio OS.":event.error==="no-speech"?"No speech was detected. Try again.":"Dictation couldn’t start. Try again or type your message.");
   ref.current=null;setListening(false);
  };
  try{rec.start();setListening(true);}catch{ref.current=null;setListening(false);current.current.onError("Microphone could not start.");}
 }
 return {supported:Boolean(Constructor),listening,start,stop,abort};
}

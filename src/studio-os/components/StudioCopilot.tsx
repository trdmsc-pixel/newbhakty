import { useTag } from "../connectors/Tag";
import { Back } from "../flow/Back";
import {romanHindi} from "../../../lib/ai/romanHindi";
/**
 * Studio OS Copilot — owner-only workspace assistant.
 * Collapsed (top-bar trigger, ⌘/Ctrl+J) → docked drawer (420px, full sheet on
 * mobile) → focus mode (820px centered). Chat sessions are saved per signed-in owner on this device.
 * Attachments are ephemeral context: ≤3 MB inline for one request, larger
 * files stream browser → Gemini File API and are deleted after the turn.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useMotionValue, useSpring, useReducedMotion } from "motion/react";
import { ArrowUp, Check, FileText, Loader2, Maximize2, Minimize2, Plus, Sparkles, SquareTerminal, Undo2, X, Trash2, MessageSquare, Mic, Square } from "lucide-react";
import { studioApi, studioGemmaProgress } from "../api";
import "./StudioCopilotGemma.css";
import {CopilotPicker,useCopilotDictation,type CopilotChoice} from "./StudioCopilotControls";
import "./StudioCopilotAura.css";
import { useStudioOS } from "../StudioOSContext";
import { useInbox } from "../InboxContext";
import { EASE } from "../motion";
import { HELP as COMMAND_HELP, runCommand } from "../copilotCommands";

const COMMAND_STARTERS = [
  "add task send storyboard to client #COM friday !high",
  "COM first draft approved",
  "invoice CompoSecure $2500 for Tokenisation extended cut, tds 10%",
  "fetch new mail",
  "help",
];

type Mode = "closed" | "drawer" | "focus";

interface PlanAction {
  id: string;
  tool: string;
  args: any;
  title: string;
  lines: string[];
}
interface ActionResult {
  id: string;
  ok: boolean;
  message: string;
  undo?: any[];
}
interface Msg {
  id: string;
  role: "user" | "model";
  text: string;
  files?: string[];
  actions?: PlanAction[];
  plan?: { status: "pending" | "applying" | "applied" | "cancelled" | "undone"; selected: string[]; results?: ActionResult[] };
  error?: boolean;
  enteredAt?: number;
  sources?: string[];
  scopeNotes?: string[];
  invoiceDraftQuestion?: string;
}
type Attachment =
  | { id: string; kind: "inline"; name: string; mime: string; size: number; data: string }
  | { id: string; kind: "file"; name: string; mime: string; size: number; uri: string; file_name: string }
  | { id: string; kind: "uploading"; name: string; mime: string; size: number };

type CopilotThread={id:string;updatedAt:number;messages:Msg[];title?:string;choice?:CopilotChoice};
type ThreadState={key:string;active:string;threads:CopilotThread[]};
const CHAT_LIMIT=25;
function cleanNotes(value:unknown):string[]|undefined{
  return Array.isArray(value)?value.filter((v):v is string=>typeof v==="string").slice(0,20).map(v=>v.slice(0,400)):undefined;
}
function emptyThread():CopilotThread{return {id:uid(),messages:[],updatedAt:Date.now()};}
function restoreThreads(key:string):ThreadState{
 const fresh=emptyThread();
 if(!key)return {key,active:fresh.id,threads:[fresh]};
 try{
  const saved=JSON.parse(localStorage.getItem(key)||"null");
  const threads:CopilotThread[]=(Array.isArray(saved?.threads)?saved.threads:[]).slice(0,CHAT_LIMIT).flatMap((c:any)=>{
    if(typeof c?.id!=="string"||!Array.isArray(c.messages))return [];
    const messages=c.messages.slice(-60).flatMap((m:any)=>typeof m?.id==="string"&&(m.role==="user"||m.role==="model")&&typeof m.text==="string"?[{id:m.id,role:m.role,text:m.text.slice(0,14000),error:Boolean(m.error),sources:cleanNotes(m.sources),scopeNotes:cleanNotes(m.scopeNotes),invoiceDraftQuestion:typeof m.invoiceDraftQuestion==="string"?m.invoiceDraftQuestion.slice(0,1500):undefined}]:[]);
    return [{id:c.id,updatedAt:Number(c.updatedAt)||0,messages,choice:["gemma","gemini","command"].includes(c.choice)?c.choice:undefined,title:typeof c.title==="string"?c.title.slice(0,70):undefined}];
  });
  if(threads.length)return {key,active:threads.some(c=>c.id===saved.active)?saved.active:threads[0].id,threads};
 }catch{}
 return {key,active:fresh.id,threads:[fresh]};
}
const INLINE_MAX = 3 * 1024 * 1024; // base64 inflates ~33%; Vercel caps request bodies at 4.5 MB
const FILE_MAX = 50 * 1024 * 1024;
const OPEN_EVENT = "sos:copilot-toggle";

const STARTERS = [
  "What should I focus on right now?",
  "Analyze late/at-risk projects",
  "Check unread important emails & draft replies",
  "Rebalance my next 7 days",
];

export function toggleCopilot() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

const uid = () => (crypto as any).randomUUID?.() || Math.random().toString(36).slice(2);

const EXT_MIME: Record<string, string> = {
  pdf: "application/pdf",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  json: "application/json",
  html: "text/html",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  heic: "image/heic",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
};
function mimeOf(f: File) {
  if (f.type) return f.type;
  const ext = f.name.split(".").pop()?.toLowerCase() || "";
  return EXT_MIME[ext] || "text/plain";
}
const fmtSize = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

function readBase64(f: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] || "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(f);
  });
}

// --- tiny safe markdown (no innerHTML) --------------------------------------
function inline(text: string, key: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    if (t.startsWith("**")) out.push(<strong key={`${key}-${i++}`} style={{ color: "var(--sos-text-1)" }}>{t.slice(2, -2)}</strong>);
    else if (t.startsWith("`")) out.push(<code key={`${key}-${i++}`} className="px-1 py-0.5 rounded text-[12px]" style={{ background: "var(--sos-surface-2)" }}>{t.slice(1, -1)}</code>);
    else out.push(<em key={`${key}-${i++}`}>{t.slice(1, -1)}</em>);
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
const Markdown: React.FC<{ text: string; reveal?:boolean }> = ({ text,reveal }) => {
  let order=0;
  const lineProps=()=>({className:"studio-ai-answer-line",style:{"--studio-ai-line-delay":Math.min(order++,9)*33+"ms"} as React.CSSProperties});
  const blocks: React.ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const L = list.ordered ? "ol" : "ul";
    blocks.push(
      <L key={`l${blocks.length}`} className={`${list.ordered ? "list-decimal" : "list-disc"} pl-5 space-y-1`}>
        {list.items.map((it, i) => (
          <li key={i} {...lineProps()}>{inline(it, `li${blocks.length}-${i}`)}</li>
        ))}
      </L>
    );
    list = null;
  };
  text.split("\n").forEach((raw, idx) => {
    const line = raw.trimEnd();
    const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
    const num = line.match(/^\s*\d+[.)]\s+(.*)$/);
    const head = line.match(/^#{1,4}\s+(.*)$/);
    if (bullet || num) {
      const ordered = Boolean(num);
      if (!list || list.ordered !== ordered) {
        flush();
        list = { ordered, items: [] };
      }
      list.items.push((bullet || num)![1]);
      return;
    }
    flush();
    if (!line.trim()) return;
    if (head) blocks.push(<p key={idx} {...lineProps()} data-heading>{inline(head[1], `h${idx}`)}</p>);
    else blocks.push(<p key={idx} {...lineProps()}>{inline(line, `p${idx}`)}</p>);
  });
  flush();
  return <div className="studio-ai-answer space-y-2" data-reveal={reveal||undefined}>{blocks}</div>;
};

// --- component ---------------------------------------------------------------
export const StudioCopilot: React.FC = () => {
  const { route, selectedProjectId, projects, clients, gates, tasks, reloadFromCloud, pushToast, setRoute, settings, viewer } = useStudioOS();
  const storageKey=viewer?.isOwner&&viewer?.email?"sos_copilot_sessions_v2:"+viewer.email.toLowerCase():"";
  const { refresh: refreshInbox } = useInbox();
  const reduce = useReducedMotion();
  const [mode, setMode] = useState<Mode>("closed");
  const [threadState,setThreadState]=useState<ThreadState>(()=>restoreThreads(storageKey));
  useEffect(()=>{if(threadState.key!==storageKey)setThreadState(restoreThreads(storageKey));},[threadState.key,storageKey]);
  const activeThread=threadState.key===storageKey?threadState.threads.find(t=>t.id===threadState.active):undefined;
  const defaultChoice:CopilotChoice=settings.ai_provider==="gemma"?"gemma":"gemini";
  const choice:CopilotChoice=activeThread?.choice||defaultChoice;
  const isGemma=choice==="gemma",engine=choice==="command"?"command":"ai",modelLabel=isGemma?"Gemma":"Gemini";
  const [modelMenu,setModelMenu]=useState(false);
  const toggleModelMenu=useCallback(()=>setModelMenu(s=>!s),[]);
  const chooseModel=(value:CopilotChoice)=>{
    if(busy)return;
    setThreadState(s=>s.key===storageKey?{...s,threads:s.threads.map(t=>t.id===s.active?{...t,choice:value}:t)}:s);
    setModelMenu(false);pendingCmd.current=undefined;setGemmaConfidential(false);
  };
  const messages=useMemo(()=>activeThread?.messages??[],[activeThread]);
  const setMessages=useCallback((update:Msg[]|((messages:Msg[])=>Msg[]))=>{
    setThreadState(s=>{
      if(s.key!==storageKey)return s;
      return {...s,threads:s.threads.map(t=>{
        if(t.id!==s.active)return t;
        const oldIds=new Set(t.messages.map(m=>m.id));
        const now=Date.now();
        const next=(typeof update==="function"?update(t.messages):update).slice(-60).map(m=>oldIds.has(m.id)?m:{...m,enteredAt:now});
        return {...t,messages:next,updatedAt:Date.now(),title:t.title&&t.title!=="New chat"?t.title:next.find(m=>m.role==="user")?.text.slice(0,70)||t.title};
      })};
    });
  },[storageKey]);
  const [sessionList,setSessionList]=useState(false);
  const [gemmaConfidential,setGemmaConfidential]=useState(false);
  const [progress,setProgress]=useState("");
  const [input, setInput] = useState("");
  const tag=useTag(input,setInput,()=>inputRef.current?.focus());
  const dictate=useCopilotDictation(setInput,error=>pushToast(error,"warn"));
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const pointerBounds=useRef<DOMRect|null>(null);
  const auraX=useMotionValue(0),auraY=useMotionValue(0);
  const sheenX=useSpring(auraX,{stiffness:205,damping:30,mass:.55}),sheenY=useSpring(auraY,{stiffness:205,damping:30,mass:.55});
  const auraOpacity=useMotionValue(0),sheenOpacity=useSpring(auraOpacity,{stiffness:170,damping:24});
  function moveAura(event:React.PointerEvent<HTMLElement>){
    if(reduce||event.pointerType!=="mouse"||!window.matchMedia("(hover:hover) and (pointer:fine)").matches)return;
    const rect=pointerBounds.current??event.currentTarget.getBoundingClientRect();
    pointerBounds.current=rect;
    auraX.set(event.clientX-rect.left-130);auraY.set(event.clientY-rect.top-130);auraOpacity.set(1);
  }
  const attachRef = useRef<Attachment[]>([]);
  // Command mode: the command a follow-up question is waiting to complete.
  const pendingCmd = useRef<string | undefined>(undefined);
  attachRef.current = attachments;

  useEffect(()=>{
    if(!storageKey||threadState.key!==storageKey)return;
    try{
      localStorage.setItem(storageKey,JSON.stringify({...threadState,threads:threadState.threads.map(t=>({...t,messages:t.messages.slice(-60).map(m=>({id:m.id,role:m.role,text:m.text.slice(0,14000),error:m.error,sources:m.sources,scopeNotes:m.scopeNotes,invoiceDraftQuestion:m.invoiceDraftQuestion}))}))}));
    }catch{}
  },[threadState,storageKey]);
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: reduce ? "auto" : "smooth" });
  }, [messages, busy, reduce]);

  // ⌘/Ctrl+J + top-bar trigger + Esc
  useEffect(() => {
    const toggle = () => setMode((m) => (m === "closed" ? "drawer" : "closed"));
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j") {
        e.preventDefault();
        toggle();
      } else if (e.key === "Escape") {
        setMode((m) => (m === "focus" ? "drawer" : m === "drawer" ? "closed" : m));
      }
    };
    window.addEventListener(OPEN_EVENT, toggle);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener(OPEN_EVENT, toggle);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  useEffect(() => {
    if (mode === "closed") return;
    const desktop = window.matchMedia("(min-width: 768px) and (pointer: fine)");
    const dismissOutside = (event: MouseEvent) => {
      if (!desktop.matches || !panelRef.current || event.composedPath().includes(panelRef.current)) return;
      // The top-bar launcher toggles the panel itself; don't close then reopen it.
      if (event.target instanceof Element && event.target.closest('button[aria-label="Open Studio Copilot (Ctrl+J)"]')) return;
      // Don't cancel the event: the underlying Studio action should still run.
      setMode("closed");
    };
    document.addEventListener("click", dismissOutside, true);
    return () => document.removeEventListener("click", dismissOutside, true);
  }, [mode]);

  useEffect(()=>{
    if(mode==="closed"){dictate.abort();setModelMenu(false);return;}
    const touch=window.matchMedia("(pointer:coarse)").matches;
    if(!touch){const timer=window.setTimeout(()=>inputRef.current?.focus(),120);return()=>window.clearTimeout(timer);}
  },[mode]);

  // Never leave uploaded files behind on Gemini if the tab closes.
  useEffect(() => {
    const cleanup = () => {
      for (const a of attachRef.current) if (a.kind === "file") void deleteRemote(a.file_name);
    };
    window.addEventListener("pagehide", cleanup);
    return () => window.removeEventListener("pagehide", cleanup);
  }, []);

  const deleteRemote = (name: string) => studioApi("/api/studio-os/copilot/file", { method: "DELETE", body: { name } }).catch(() => null);

  const removeAttachment = (a: Attachment) => {
    if (a.kind === "file") void deleteRemote(a.file_name);
    setAttachments((list) => list.filter((x) => x.id !== a.id));
  };

  const addFiles = async (files: FileList | File[]) => {
    if(engine==="command")return pushToast("Choose Gemma or Gemini to attach a file.","info");
    if(isGemma){
      const f=Array.from(files)[0];if(!f)return;
      const mime=mimeOf(f);
      if(!["image/png","image/jpeg","image/webp"].includes(mime)||f.size>900000||attachRef.current.length)
        return pushToast("Gemma accepts one PNG, JPEG or WebP image under 900 KB. Use Gemini for larger files.","info");
      const id=uid();setAttachments([{id,kind:"uploading",name:f.name,mime,size:f.size}]);
      try{
        const data=await readBase64(f);
        setAttachments(list=>list.map(a=>a.id===id?{id,kind:"inline",name:f.name,mime,size:f.size,data}:a));
      }catch{setAttachments(list=>list.filter(a=>a.id!==id));pushToast("Could not read the image.","warn");}
      return;
    }
    for (const f of Array.from(files)) {
      if (f.size > FILE_MAX) {
        pushToast(`${f.name} is over 50 MB`, "warn");
        continue;
      }
      if (attachRef.current.length >= 6) {
        pushToast("Up to 6 files per message", "warn");
        break;
      }
      const id = uid();
      const mime = mimeOf(f);
      const inlineUsed = attachRef.current.reduce((s, a) => s + (a.kind === "inline" ? a.size : 0), 0);
      setAttachments((l) => [...l, { id, kind: "uploading", name: f.name, mime, size: f.size }]);
      try {
        if (f.size + inlineUsed <= INLINE_MAX) {
          const data = await readBase64(f);
          setAttachments((l) => l.map((a) => (a.id === id ? { id, kind: "inline", name: f.name, mime, size: f.size, data } : a)));
        } else {
          const { upload_url } = await studioApi<{ upload_url: string }>("/api/studio-os/copilot/upload-session", { body: { name: f.name, mime, size: f.size } });
          const up = await fetch(upload_url, { method: "POST", headers: { "X-Goog-Upload-Offset": "0", "X-Goog-Upload-Command": "upload, finalize" }, body: f });
          const j: any = await up.json().catch(() => ({}));
          if (!up.ok || !j?.file?.name) throw new Error("Upload to Gemini failed");
          let state = j.file.state;
          let uri = j.file.uri;
          for (let i = 0; state === "PROCESSING" && i < 60; i++) {
            await new Promise((r) => setTimeout(r, 2000));
            const s = await studioApi<{ state: string; uri: string }>(`/api/studio-os/copilot/file-status?name=${encodeURIComponent(j.file.name)}`);
            state = s.state;
            uri = s.uri || uri;
          }
          if (state !== "ACTIVE") {
            void deleteRemote(j.file.name);
            throw new Error("Gemini couldn't process this file");
          }
          // If the user removed it meanwhile, clean up immediately.
          if (!attachRef.current.some((a) => a.id === id)) {
            void deleteRemote(j.file.name);
            continue;
          }
          setAttachments((l) => l.map((a) => (a.id === id ? { id, kind: "file", name: f.name, mime: j.file.mimeType || mime, size: f.size, uri, file_name: j.file.name } : a)));
        }
      } catch (err: any) {
        setAttachments((l) => l.filter((a) => a.id !== id));
        pushToast(err?.message || `Couldn't attach ${f.name}`, "warn");
      }
    }
  };

  const viewCode = useMemo(() => projects.find((p) => p.id === selectedProjectId)?.code, [projects, selectedProjectId]);

  const send = useCallback(
    async (textArg?: string) => {
      const rawText = (textArg ?? input).trim();
      const text = isGemma ? romanHindi(rawText) : rawText;
      const ready = attachments.filter((a) => a.kind !== "uploading") as Exclude<Attachment, { kind: "uploading" }>[];
      if (busy || dictate.listening || (!text && !ready.length)||!storageKey||threadState.key!==storageKey) return;
      const image=isGemma&&engine==="ai"&&ready[0]?.kind==="inline"?ready[0]:undefined;
      if(isGemma&&engine==="ai"&&ready.length&&(!image||ready.length>1||!["image/png","image/jpeg","image/webp"].includes(image.mime)||image.size>900000))return pushToast("Gemma accepts one small image. Remove the files or switch to Gemini.","info");
      if (attachments.some((a) => a.kind === "uploading")) return pushToast("Still uploading…", "info");
      const userMsg: Msg = { id: uid(), role: "user", text: text || "Please analyse the attachment.", files: ready.map((a) => a.name) };
      const history = [...messages, userMsg];
      setMessages(history);
      setInput("");
      if (engine === "command") {
        if (ready.length) setAttachments([]);
        const r = runCommand(text, { projects, clients, gates, tasks }, pendingCmd.current);
        pendingCmd.current = r.kind === "answer" ? r.pending : undefined;
        if (r.kind !== "actions") {
          setMessages((m) => [...m, { id: uid(), role: "model", text: (ready.length ? "_Attachments need AI mode — switch to AI to analyse files._\n\n" : "") + r.text }]);
          return;
        }
        setBusy(true);
        try {
          const res = await studioApi<{ actions: PlanAction[]; errors: string[] }>("/api/studio-os/copilot/preview", { body: { actions: r.actions.map((a) => ({ id: uid(), tool: a.tool, args: a.args })) } });
          const extra = [...r.notes, ...res.errors.map((e) => `Couldn't use: ${e}`)];
          setMessages((m) => [
            ...m,
            {
              id: uid(),
              role: "model",
              text: (res.actions.length ? "Here's the plan — check it and apply." : "Nothing to apply.") + (extra.length ? `\n\n${extra.map((x) => `- ${x}`).join("\n")}` : ""),
              actions: res.actions.length ? res.actions : undefined,
              plan: res.actions.length ? { status: "pending", selected: res.actions.map((a) => a.id) } : undefined,
            },
          ]);
        } catch (err: any) {
          setMessages((m) => [...m, { id: uid(), role: "model", text: err?.message || "Couldn't prepare that command.", error: true }]);
        } finally {
          setBusy(false);
        }
        return;
      }
      if(isGemma){
        setAttachments([]);setBusy(true);setProgress("Connecting to Gemma…");
        try{
          const pendingInvoice=messages.at(-1)?.invoiceDraftQuestion;
          const answersDraft=!!pendingInvoice&&!image&&text.length<350&&!/[?]/u.test(text)&&!/\b(?:cancel|never mind|forget|instead|send|issue|approve|update|delete|show|find|summary|projects?|tasks?)\b/i.test(text)
            &&!(/\binvoice\b/i.test(text)&&/\b(?:draft|create|make|banao|bana)\b/i.test(text));
          const requestText=answersDraft?pendingInvoice+"\nInvoice details: "+text:text||"Please analyze the attached image.";
          const r=await studioGemmaProgress({question:requestText.slice(0,1600),detailed:true,includeConfidential:gemmaConfidential,...(image?{attachment:{mime:image.mime,data:image.data}}:{}),...(route==="project_detail"&&viewCode?{projectCode:viewCode}:{})},stage=>{
            if(stage.stage==="reading_records")setProgress("Reading Studio records you can access…");
            else {
              const sections=stage.sections?.slice(0,4).join(", ");
              setProgress((stage.rows?stage.rows+" records found"+(sections?" across "+sections:"")+". ":"")+"Gemma is analyzing them…");
            }
          });
          const sources=r.sources?.map(s=>s.source.replace(/^studio_/,"").replaceAll("_"," ")+" ("+s.rows+")");
          const scopeNotes=[...(r.partial?["This answer uses a limited set of records. For a deeper check, ask about one project or section."]:[]),
            ...(r.missing?.length?["Unavailable sections: "+r.missing.join(", ")+"."]:[])];
          const actions=r.actions||[],regular=actions.filter(a=>a.tool!=="invoice_review"),invoiceReviews=actions.filter(a=>a.tool==="invoice_review");
          setMessages(m=>[...m,{id:uid(),role:"model",text:r.answer,sources,scopeNotes,invoiceDraftQuestion:r.invoiceDraftFollowup?requestText.slice(0,1500):undefined,actions:regular.length?regular:undefined,plan:regular.length?{status:"pending",selected:regular.map(a=>a.id)}:undefined},
            ...invoiceReviews.map((action):Msg=>({id:uid(),role:"model",text:"",actions:[action],plan:{status:"pending",selected:[action.id]}}))]);
        }catch(e){setMessages(m=>[...m,{id:uid(),role:"model",text:e instanceof Error?e.message:"Gemma could not answer.",error:true}]);}
        finally{setBusy(false);setProgress("");setGemmaConfidential(false);}
        return;
      }
      setAttachments([]); // files are per-turn; the server deletes Gemini uploads after this request
      setBusy(true);
      try {
        const res = await studioApi<{ text: string; actions: PlanAction[] }>("/api/studio-os/copilot/chat", {
          body: {
            messages: history
              .filter((m) => !m.error)
              .slice(-20)
              .map((m) => ({ role: m.role, text: m.text + (m.plan?.status === "applied" ? "\n[Action plan applied]" : "") })),
            attachments: ready.map((a) =>
              a.kind === "inline" ? { kind: "inline", name: a.name, mime: a.mime, data: a.data } : { kind: "file", name: a.name, mime: a.mime, uri: a.uri, file_name: a.file_name }
            ),
            view: { route, project_code: route === "project_detail" ? viewCode : undefined },
          },
        });
        setMessages((m) => [
          ...m,
          {
            id: uid(),
            role: "model",
            text: res.text,
            actions: res.actions?.length ? res.actions : undefined,
            plan: res.actions?.length ? { status: "pending", selected: res.actions.map((a) => a.id) } : undefined,
          },
        ]);
      } catch (err: any) {
        setMessages((m) => [...m, { id: uid(), role: "model", text: err?.message || "Copilot is unavailable right now.", error: true }]);
      } finally {
        setBusy(false);
      }
    },
    [attachments, busy, input, messages, pushToast, route, viewCode, engine, projects, clients, gates, tasks, isGemma, gemmaConfidential, storageKey, threadState.key, setMessages, dictate.listening]
  );

  const patchPlan = (msgId: string, plan: Partial<NonNullable<Msg["plan"]>>) =>
    setMessages((list) => list.map((m) => (m.id === msgId && m.plan ? { ...m, plan: { ...m.plan, ...plan } } : m)));

  const refreshAll = async () => {
    await Promise.all([reloadFromCloud().catch(() => null), refreshInbox().catch(() => null)]);
  };

  const apply = async (msg: Msg, ids: string[]) => {
    const chosen = (msg.actions || []).filter((a) => ids.includes(a.id));
    if (!chosen.length) return;
    patchPlan(msg.id, { status: "applying" });
    try {
      const { results } = await studioApi<{ results: ActionResult[] }>("/api/studio-os/copilot/apply", { body: { actions: chosen.map(({ id, tool, args }) => ({ id, tool, args })) } });
      patchPlan(msg.id, { status: "applied", results, selected: ids });
      const failed = results.filter((r) => !r.ok).length;
      pushToast(failed ? `Applied with ${failed} issue${failed > 1 ? "s" : ""}` : "Applied", failed ? "warn" : "success");
      await refreshAll();
    } catch (err: any) {
      patchPlan(msg.id, { status: "pending" });
      pushToast(err?.message || "Couldn't apply", "warn");
    }
  };

  const undo = async (msg: Msg) => {
    const steps = (msg.plan?.results || []).flatMap((r) => r.undo || []);
    if (!steps.length) return;
    patchPlan(msg.id, { status: "applying" });
    try {
      await studioApi("/api/studio-os/copilot/undo", { body: { undo: steps } });
      patchPlan(msg.id, { status: "undone" });
      pushToast("Undone", "success");
      await refreshAll();
    } catch (err: any) {
      patchPlan(msg.id, { status: "applied" });
      pushToast(err?.message || "Couldn't undo", "warn");
    }
  };

  const applying=messages.some(m=>m.plan?.status==="applying");
  const lockSessions=busy||applying||attachments.some(a=>a.kind==="uploading");
  const clearComposer=()=>{
    pendingCmd.current=undefined;dictate.abort();setModelMenu(false);
    for(const a of attachments)if(a.kind==="file")void deleteRemote(a.file_name);
    setAttachments([]);setInput("");setGemmaConfidential(false);
  };
  const newChat=()=>{
    if(lockSessions)return;
    clearComposer();
    const next=emptyThread();next.title="New chat";
    setThreadState(s=>({...s,active:next.id,threads:[next,...s.threads.filter(t=>t.messages.length)].slice(0,CHAT_LIMIT)}));
    setSessionList(false);window.setTimeout(()=>inputRef.current?.focus(),40);
  };
  const openThread=(id:string)=>{
    if(lockSessions)return;
    clearComposer();setThreadState(s=>s.threads.some(t=>t.id===id)?{...s,active:id}:s);setSessionList(false);
  };
  const deleteThread=(id:string)=>{
    if(lockSessions||!window.confirm("Delete this chat from this device? Studio records and other chats will not change."))return;
    if(id===threadState.active)clearComposer();
    setThreadState(s=>{
      const rest=s.threads.filter(t=>t.id!==id),threads=rest.length?rest:[emptyThread()];
      return {...s,threads,active:s.active===id?threads[0].id:s.active};
    });
  };

  const focus = mode === "focus";
  const statusText=engine==="command"?"Preparing the plan…":isGemma?progress||"Connecting to Gemma…":"Gemini is preparing a reply…";
  const wave=[.44,.72,.95,.58,.82,1,.65,.78,.46];
  const panelMotion = reduce
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: { duration: 0.12 } }
    : focus
    ? { initial: { opacity: 0, scale: 0.97 }, animate: { opacity: 1, scale: 1 }, exit: { opacity: 0, scale: 0.97 }, transition: { duration: 0.2, ease: EASE } }
    : { initial: { x: 40, opacity: 0 }, animate: { x: 0, opacity: 1 }, exit: { x: 40, opacity: 0 }, transition: { duration: 0.22, ease: EASE } };

  return (
    <AnimatePresence>
      {mode !== "closed" && (
        <>
          {focus && (
            <motion.div
              key="copilot-backdrop"
              className="fixed inset-0 z-[60] bg-black/40 backdrop-blur-[2px]"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={() => setMode("closed")}
            />
          )}
          <motion.aside
            key={`copilot-${mode}`}
            ref={panelRef}
            role="dialog"
            aria-label="Studio Copilot"
            aria-modal={focus || undefined}
            data-activity={dictate.listening?"listening":busy?"working":"idle"}
            onPointerEnter={e=>{pointerBounds.current=null;moveAura(e);}}
            onPointerMove={moveAura}
            onPointerLeave={()=>{pointerBounds.current=null;auraOpacity.set(0);}}
            className={
              focus
                ? "fixed z-[61] inset-0 md:inset-auto md:left-1/2 md:top-1/2 md:-translate-x-1/2 md:-translate-y-1/2 md:w-[820px] md:max-w-[calc(100vw-48px)] md:h-[86vh] md:rounded-[28px] flex flex-col border shadow-2xl studio-ai-pane"
                : "fixed z-[61] inset-0 md:inset-auto md:right-3 md:top-3 md:bottom-3 md:w-[454px] md:rounded-[24px] flex flex-col border shadow-2xl studio-ai-pane"
            }
            style={{ background: "var(--sos-surface)", borderColor: "var(--sos-border)" }}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              if (e.dataTransfer.files?.length) void addFiles(e.dataTransfer.files);
            }}
            {...panelMotion}
          >
            <div className="studio-ai-cursor-field" aria-hidden="true"><motion.i style={{x:sheenX,y:sheenY,opacity:sheenOpacity}}/></div>
            <div className="studio-ai-cursor-edge" aria-hidden="true"><motion.i style={{x:sheenX,y:sheenY,opacity:sheenOpacity}}/></div>
            <header className="studio-ai-header">
              <Back className="studio-ai-back" to="Studio OS" onClick={()=>setMode("closed")} />
              <div className="studio-ai-title">
                <p>Studio Copilot</p>
                <span>{engine==="command"?"Commands · no AI":modelLabel}</span>
              </div>
              <div className="studio-ai-head-actions">
                <button type="button" className="studio-ai-icon" aria-label="Saved chats" aria-expanded={sessionList} onClick={()=>setSessionList(v=>!v)} title="Saved chats"><MessageSquare size={17}/></button>
                <button type="button" className="studio-ai-icon studio-ai-new-chat" disabled={lockSessions} onClick={newChat} title="New chat" aria-label="New chat"><Plus size={18}/></button>
                <button type="button" className="studio-ai-icon studio-ai-desktop-only" onClick={()=>setMode(focus?"drawer":"focus")} title={focus?"Dock to side":"Focus mode"} aria-label={focus?"Dock to side":"Focus mode"}>{focus?<Minimize2 size={17}/>:<Maximize2 size={17}/>}</button>
                <button type="button" className="studio-ai-icon studio-ai-desktop-only" onClick={()=>setMode("closed")} title="Close (Esc)" aria-label="Close Copilot"><X size={17}/></button>
              </div>
            </header>
            {sessionList&&<section className="sos-copilot-sessions px-4 py-3 border-b" aria-label="Chat history" style={{borderColor:"var(--sos-border)"}}>
              <p className="text-xs pb-2" style={{color:"var(--sos-text-3)"}}>Chats on this device</p>
              {threadState.key===storageKey&&[...threadState.threads].sort((a,b)=>b.updatedAt-a.updatedAt).map(chat=>(
                <div key={chat.id} className="sos-copilot-thread flex gap-2 items-center py-1" data-active={chat.id===threadState.active}>
                  <button type="button" onClick={()=>openThread(chat.id)} disabled={lockSessions} className="min-w-0 flex-1 px-2 text-left">
                    <span className="block truncate text-[13px] font-medium">{chat.title||"New chat"}</span>
                    <span className="block text-[11px] opacity-65">{chat.messages.length?new Date(chat.updatedAt).toLocaleString(): "No messages yet"}</span>
                  </button>
                  {chat.messages.length>0&&<button type="button" onClick={()=>deleteThread(chat.id)} disabled={lockSessions} aria-label={"Delete "+(chat.title||"chat")} className="w-9 h-9 grid place-items-center rounded-full"><Trash2 className="w-4 h-4"/></button>}
                </div>
              ))}
            </section>}
            <div ref={scrollRef} className="studio-ai-messages" aria-label="Conversation" role="log" aria-live="polite">
              {messages.length===0&&<div className="studio-ai-welcome studio-ai-reveal" key={activeThread?.id}>
                <div className="studio-ai-orb" aria-hidden="true">
                  <svg viewBox="0 0 80 80" fill="none" focusable="false">
                    <defs><linearGradient id="copilot-orb-core" x1="8" y1="10" x2="77" y2="75" gradientUnits="userSpaceOnUse"><stop stopColor="#d6f7ff"/><stop offset=".43" stopColor="#95abff"/><stop offset="1" stopColor="#d59cf3"/></linearGradient></defs>
                    <circle cx="40" cy="40" r="36" fill="url(#copilot-orb-core)" fillOpacity=".2" stroke="url(#copilot-orb-core)" strokeWidth="1.4"/>
                    <path d="M40 11c1 16 12 27 29 29-17 2-28 13-29 29-2-16-13-27-29-29 16-2 27-13 29-29Z" fill="url(#copilot-orb-core)"/>
                    <circle cx="40" cy="40" r="5" fill="white" fillOpacity=".8"/>
                  </svg>
                </div>
                <p className="studio-ai-kicker">THE CHANTING STUDIO</p>
                <h2>{engine==="command"?"Tell Studio what to do.":<>Hello!<br/>Let’s make something<br/>worth sharing.</>}</h2>
                <p className="studio-ai-welcome-copy">{engine==="command"?"Run clear Studio commands without an online model.":"Ask about your projects, prepare a plan, or pick up where you left off."}</p>
              </div>}
              {messages.map((m) =>
                m.role === "user" ? (
                  <div key={m.id} className="flex flex-col items-end gap-1 studio-ai-user-row" data-fresh={Date.now()-(m.enteredAt??0)<1500}>
                    {m.files?.length ? (
                      <div className="flex flex-wrap justify-end gap-1">
                        {m.files.map((f) => (
                          <span key={f} className="text-[11px] px-2 py-0.5 rounded-full inline-flex items-center gap-1" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-3)" }}>
                            <FileText className="w-3 h-3" /> {f}
                          </span>
                        ))}
                      </div>
                    ) : null}
                    <div className="studio-ai-user-message max-w-[85%] px-3.5 py-2.5 rounded-[18px] rounded-br-[6px] text-white whitespace-pre-wrap">
                      {m.text}
                    </div>
                  </div>
                ) : (
                  <div key={m.id} className="space-y-3 sos-copilot-reply studio-ai-model-row" data-fresh={Date.now()-(m.enteredAt??0)<1500}>
                    <div className={m.error ? "px-3.5 py-2.5 rounded-[14px]" : ""} style={m.error ? { background: "#FFF1E6", color: "#9A3412" } : undefined}>
                      {m.text&&<Markdown text={m.text} reveal={Date.now()-(m.enteredAt??0)<1500} />}
                    </div>
                    {!!(m.sources?.length||m.scopeNotes?.length)&&<details className="studio-ai-answer-sources">
                      <summary>{m.sources?.length?"Sources & scope":"Scope of this answer"}</summary>
                      {!!m.sources?.length&&<ul aria-label="Sources">{m.sources.map((s,i)=><li key={i}>{s}</li>)}</ul>}
                      {m.scopeNotes?.map((s,i)=><p key={i}>{s}</p>)}
                    </details>}
                    {m.plan?.status === "applied" && m.actions?.some((a) => a.tool === "create_invoice" || a.tool === "record_payment") && (
                      <button type="button" onClick={() => { setRoute("invoices"); setMode("closed"); }} className="sos-pill-btn h-9 px-4 text-[12.5px] font-semibold border inline-flex items-center gap-1.5" style={{ borderColor: "var(--sos-border)", color: "var(--sos-primary)" }}>
                        <FileText className="w-3.5 h-3.5" /> Open Invoices to review & issue
                      </button>
                    )}
                    {m.actions && m.plan && <PlanCard msg={m} onToggle={(id) => patchPlan(m.id, { selected: m.plan!.selected.includes(id) ? m.plan!.selected.filter((x) => x !== id) : [...m.plan!.selected, id] })} onApply={(ids) => apply(m, ids)} onCancel={() => patchPlan(m.id, { status: "cancelled" })} onUndo={() => undo(m)} />}
                  </div>
                )
              )}

              <AnimatePresence initial={false}>
                {busy&&<motion.div key="copilot-progress" className="studio-ai-activity" role="status" aria-live="polite" aria-atomic="true"
                  initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} transition={{duration:reduce?0:.16}}>
                  <span className="studio-ai-progress-rail" aria-hidden="true"><i /></span>
                  <AnimatePresence initial={false} mode="wait">
                    <motion.span className="studio-ai-progress-copy" key={statusText}
                      initial={{opacity:0,y:reduce?0:4}} animate={{opacity:1,y:0}} exit={{opacity:0,y:reduce?0:-4}}
                      transition={{duration:reduce?0:.15,ease:"easeOut"}}>{statusText}</motion.span>
                  </AnimatePresence>
                </motion.div>}
              </AnimatePresence>
            </div>

            <footer className="studio-ai-footer">
              <div className={`studio-ai-composer ${dragOver?"is-dragging":""}`} data-listening={dictate.listening}>
                {attachments.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {attachments.map((a) => (
                    <span key={a.id} className="inline-flex items-center gap-1.5 pl-2.5 pr-1 h-8 rounded-full border text-[12px] max-w-full" style={{ borderColor: "var(--sos-border)", background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }}>
                      {a.kind === "uploading" ? <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" /> : <FileText className="w-3.5 h-3.5 shrink-0" />}
                      <span className="truncate max-w-[140px]">{a.name}</span>
                      <span className="shrink-0" style={{ color: "var(--sos-text-3)" }}>{a.kind === "uploading" ? `Uploading ${fmtSize(a.size)}` : "Context only · Not saved"}</span>
                      <button type="button" onClick={() => removeAttachment(a)} className="w-6 h-6 rounded-full flex items-center justify-center shrink-0" aria-label={`Remove ${a.name}`} style={{ color: "var(--sos-text-3)" }}>
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              {tag.list}
              <textarea ref={inputRef} value={input} onChange={e=>setInput(e.target.value.slice(0,1600))}
                  onKeyDown={e=>{if(tag.key(e))return;if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send();}}}
                  rows={2} maxLength={1600} aria-label="Message Studio Copilot"
                  placeholder={dictate.listening?"Listening…":engine==="command"?"Tell Studio what to do…":"Ask, make a change, or type @ for a connector…"}
                  className="studio-ai-input"/>
                <div className="studio-ai-toolbar">
                  <input type="file" ref={fileRef} multiple={!isGemma} accept={isGemma?"image/png,image/jpeg,image/webp":undefined} hidden onChange={e=>{if(e.target.files?.length)void addFiles(e.target.files);e.target.value="";}}/>
                  <button type="button" className="studio-ai-icon studio-ai-plus" disabled={busy||choice==="command"} title={choice==="command"?"Switch to Gemini or Gemma to attach files":choice==="gemma"?"Attach a small image":"Attach a file"} aria-label="Attach a file" onClick={()=>fileRef.current?.click()}><Plus size={20}/></button>
                  <CopilotPicker value={choice} open={modelMenu} onToggle={toggleModelMenu} onSelect={chooseModel} disabled={busy||dictate.listening}/>
                  <span className="studio-ai-spacer"/>
                  <AnimatePresence initial={false}>
                    {dictate.listening&&<motion.span key="voice" className="studio-ai-wave" aria-hidden="true"
                      initial={{opacity:0,scale:reduce?1:.85}} animate={{opacity:1,scale:1}} exit={{opacity:0,scale:reduce?1:.85}}
                      transition={{duration:reduce?0:.18}}>{wave.map((height,n)=><i key={n} style={{height:100*height+"%",animationDelay:-.11*n+"s",animationDuration:.56+.09*(n%4)+"s"}} />)}</motion.span>}
                  </AnimatePresence>
                  <button type="button" className="studio-ai-icon" disabled={busy} aria-label={dictate.listening?"Stop dictation":"Dictate message"} title={dictate.listening?"Stop dictation":dictate.supported?"Dictate message":"Dictation not available in this browser"} onClick={()=>dictate.listening?dictate.stop():dictate.start(input,choice==="command"?"en-IN":"hi-IN")}>{dictate.listening?<Square size={15}/>:<Mic size={17}/>}</button>
                  <button type="button" onClick={()=>void send()} disabled={busy||dictate.listening||(!input.trim()&&!attachments.some(a=>a.kind!=="uploading"))} aria-label="Send" className="studio-ai-send" data-sending={busy}><span>{busy?<Loader2 className="animate-spin" size={19}/>:<ArrowUp size={20}/>}</span></button>
                </div>
              </div>
              {!messages.length&&!activeThread?.title&&<div className="studio-ai-suggestions" aria-label="Suggested prompts">
                  {(engine==="command"?COMMAND_STARTERS:STARTERS).map(t=><button key={t} type="button" onClick={()=>void send(t)}>{t}</button>)}
              </div>}
              {isGemma&&<label className="studio-ai-privacy"><input type="checkbox" checked={gemmaConfidential} onChange={e=>setGemmaConfidential(e.target.checked)} disabled={busy}/> Include confidential records for this question</label>}
            </footer>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
};

const PlanCard: React.FC<{
  msg: Msg;
  onToggle: (id: string) => void;
  onApply: (ids: string[]) => void;
  onCancel: () => void;
  onUndo: () => void;
}> = ({ msg, onToggle, onApply, onCancel, onUndo }) => {
  const plan = msg.plan!;
  const actions = msg.actions!;
  const pending = plan.status === "pending";
  const resultFor = (id: string) => plan.results?.find((r) => r.id === id);
  const canUndo = plan.status === "applied" && (plan.results || []).some((r) => r.undo?.length);
  return (
    <div className="rounded-[18px] border overflow-hidden" style={{ borderColor: "var(--sos-border)", background: "var(--sos-surface)" }}>
      <div className="px-3.5 py-2.5 flex items-center justify-between border-b" style={{ borderColor: "var(--sos-border)", background: "var(--sos-surface-2)" }}>
        <p className="text-[12px] font-semibold uppercase tracking-wide" style={{ color: "var(--sos-text-2)" }}>Action plan</p>
        <span className="text-[11px]" style={{ color: "var(--sos-text-3)" }}>
          {plan.status === "pending" ? `${plan.selected.length}/${actions.length} selected` : plan.status === "applying" ? "Working…" : plan.status === "applied" ? "Applied" : plan.status === "undone" ? "Undone" : "Cancelled"}
        </span>
      </div>
      <ul className="divide-y" style={{ borderColor: "var(--sos-border)" }}>
        {actions.map((a) => {
          const r = resultFor(a.id);
          const on = plan.selected.includes(a.id);
          return (
            <li key={a.id} className="px-3.5 py-2.5 flex gap-2.5" style={{ borderColor: "var(--sos-border)", opacity: !pending && !on ? 0.5 : 1 }}>
              {pending ? (
                <input type="checkbox" checked={on} onChange={() => onToggle(a.id)} className="mt-1 w-4 h-4 shrink-0 accent-[var(--sos-primary)]" aria-label={`Select: ${a.title}`} />
              ) : (
                <span className="mt-0.5 w-4 h-4 shrink-0 flex items-center justify-center" style={{ color: r ? (r.ok ? "var(--sos-green)" : "#B42318") : "var(--sos-text-3)" }}>
                  {r ? r.ok ? <Check className="w-4 h-4" /> : <X className="w-4 h-4" /> : null}
                </span>
              )}
              <div className="min-w-0">
                <p className="text-[13px] font-semibold" style={{ color: "var(--sos-text-1)" }}>{a.title}</p>
                {a.lines.filter(Boolean).slice(0, 10).map((l, i) => (
                  <p key={i} className="text-[12px] whitespace-pre-wrap break-words" style={{ color: "var(--sos-text-2)" }}>{l}</p>
                ))}
                {r && <p className="text-[12px] mt-0.5" style={{ color: r.ok ? "var(--sos-green)" : "#B42318" }}>{r.message}</p>}
              </div>
            </li>
          );
        })}
      </ul>
      {(pending || canUndo || plan.status === "applying") && (
        <div className="px-3.5 py-2.5 flex flex-wrap gap-2 justify-end border-t" style={{ borderColor: "var(--sos-border)" }}>
          {plan.status === "applying" && <Loader2 className="w-4 h-4 animate-spin self-center" style={{ color: "var(--sos-text-3)" }} />}
          {pending && (
            <>
              <button type="button" onClick={onCancel} className="sos-pill-btn h-9 px-3.5 text-[12px] font-medium" style={{ color: "var(--sos-text-2)" }}>Cancel</button>
              {actions.length > 1 && (
                <button type="button" disabled={!plan.selected.length} onClick={() => onApply(plan.selected)} className="sos-pill-btn h-9 px-3.5 text-[12px] font-semibold border disabled:opacity-40" style={{ borderColor: "var(--sos-border)", color: "var(--sos-text-1)" }}>
                  Apply selected
                </button>
              )}
              <button type="button" onClick={() => onApply(actions.map((a) => a.id))} className="sos-pill-btn h-9 px-4 text-[12px] font-semibold text-white" style={{ background: "var(--sos-primary-fill)" }}>
                {actions.length===1&&actions[0].tool==="invoice_review"?(actions[0].args?.action==="send"?"Approve & send":"Approve & issue"):actions.length===1?"Apply change":"Apply all"}
              </button>
            </>
          )}
          {canUndo && (
            <button type="button" onClick={onUndo} className="sos-pill-btn h-9 px-3.5 text-[12px] font-semibold border inline-flex items-center gap-1.5" style={{ borderColor: "var(--sos-border)", color: "var(--sos-text-1)" }}>
              <Undo2 className="w-3.5 h-3.5" /> Undo
            </button>
          )}
        </div>
      )}
    </div>
  );
};

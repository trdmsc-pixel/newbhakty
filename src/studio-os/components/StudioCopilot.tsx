/**
 * Studio OS Copilot — owner-only workspace assistant.
 * Collapsed (top-bar trigger, ⌘/Ctrl+J) → docked drawer (420px, full sheet on
 * mobile) → focus mode (820px centered). Chat sessions are saved per signed-in owner on this device.
 * Attachments are ephemeral context: ≤3 MB inline for one request, larger
 * files stream browser → Gemini File API and are deleted after the turn.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowUp, Check, FileText, Loader2, Maximize2, Minimize2, Paperclip, Plus, Sparkles, SquareTerminal, Undo2, X, Trash2, MessageSquare } from "lucide-react";
import { studioApi, studioGemmaProgress } from "../api";
import "./StudioCopilotGemma.css";
import { useStudioOS } from "../StudioOSContext";
import { useInbox } from "../InboxContext";
import { ActivePill, EASE } from "../motion";
import { HELP as COMMAND_HELP, runCommand } from "../copilotCommands";

type Engine = "ai" | "command";
const ENGINE_KEY = "sos_copilot_engine";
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
}
type Attachment =
  | { id: string; kind: "inline"; name: string; mime: string; size: number; data: string }
  | { id: string; kind: "file"; name: string; mime: string; size: number; uri: string; file_name: string }
  | { id: string; kind: "uploading"; name: string; mime: string; size: number };

type CopilotThread={id:string;updatedAt:number;messages:Msg[];title?:string};
type ThreadState={key:string;active:string;threads:CopilotThread[]};
const CHAT_LIMIT=25;
function emptyThread():CopilotThread{return {id:uid(),messages:[],updatedAt:Date.now()};}
function restoreThreads(key:string):ThreadState{
 const fresh=emptyThread();
 if(!key)return {key,active:fresh.id,threads:[fresh]};
 try{
  const saved=JSON.parse(localStorage.getItem(key)||"null");
  const threads:CopilotThread[]=(Array.isArray(saved?.threads)?saved.threads:[]).slice(0,CHAT_LIMIT).flatMap((c:any)=>{
    if(typeof c?.id!=="string"||!Array.isArray(c.messages))return [];
    const messages=c.messages.slice(-60).flatMap((m:any)=>typeof m?.id==="string"&&(m.role==="user"||m.role==="model")&&typeof m.text==="string"?[{id:m.id,role:m.role,text:m.text.slice(0,14000),error:Boolean(m.error)}]:[]);
    return [{id:c.id,updatedAt:Number(c.updatedAt)||0,messages,title:typeof c.title==="string"?c.title.slice(0,70):undefined}];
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
const Markdown: React.FC<{ text: string }> = ({ text }) => {
  const blocks: React.ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const L = list.ordered ? "ol" : "ul";
    blocks.push(
      <L key={`l${blocks.length}`} className={`${list.ordered ? "list-decimal" : "list-disc"} pl-5 space-y-1`}>
        {list.items.map((it, i) => (
          <li key={i}>{inline(it, `li${blocks.length}-${i}`)}</li>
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
    if (head) blocks.push(<p key={idx} className="text-[13px] font-semibold pt-1" style={{ color: "var(--sos-text-1)" }}>{inline(head[1], `h${idx}`)}</p>);
    else blocks.push(<p key={idx}>{inline(line, `p${idx}`)}</p>);
  });
  flush();
  return <div className="space-y-2">{blocks}</div>;
};

// --- component ---------------------------------------------------------------
export const StudioCopilot: React.FC = () => {
  const { route, selectedProjectId, projects, clients, gates, tasks, reloadFromCloud, pushToast, setRoute, settings, viewer } = useStudioOS();
  const isGemma=settings.ai_provider==="gemma",modelLabel=isGemma?"Gemma":"Gemini";
  const storageKey=viewer?.isOwner&&viewer?.email?"sos_copilot_sessions_v2:"+viewer.email.toLowerCase():"";
  // AI (Gemini, free-form) or Command (instant, rule-based, no AI) — both propose the same approvable plans.
  const [engine, setEngineState] = useState<Engine>(() => {
    try {
      return (localStorage.getItem(ENGINE_KEY) as Engine) === "command" ? "command" : "ai";
    } catch {
      return "ai";
    }
  });
  const setEngine = (e: Engine) => {
    setEngineState(e);
    try {
      localStorage.setItem(ENGINE_KEY, e);
    } catch {
      /* ignore */
    }
    window.setTimeout(() => inputRef.current?.focus(), 60);
  };
  const { refresh: refreshInbox } = useInbox();
  const reduce = useReducedMotion();
  const [mode, setMode] = useState<Mode>("closed");
  const [threadState,setThreadState]=useState<ThreadState>(()=>restoreThreads(storageKey));
  useEffect(()=>{if(threadState.key!==storageKey)setThreadState(restoreThreads(storageKey));},[threadState.key,storageKey]);
  const activeThread=threadState.key===storageKey?threadState.threads.find(t=>t.id===threadState.active):undefined;
  const messages=useMemo(()=>activeThread?.messages??[],[activeThread]);
  const setMessages=useCallback((update:Msg[]|((messages:Msg[])=>Msg[]))=>{
    setThreadState(s=>{
      if(s.key!==storageKey)return s;
      return {...s,threads:s.threads.map(t=>{
        if(t.id!==s.active)return t;
        const next=(typeof update==="function"?update(t.messages):update).slice(-60);
        return {...t,messages:next,updatedAt:Date.now(),title:t.title&&t.title!=="New chat"?t.title:next.find(m=>m.role==="user")?.text.slice(0,70)||t.title};
      })};
    });
  },[storageKey]);
  const [sessionList,setSessionList]=useState(false);
  const [gemmaConfidential,setGemmaConfidential]=useState(false);
  const [progress,setProgress]=useState("");
  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const attachRef = useRef<Attachment[]>([]);
  // Command mode: the command a follow-up question is waiting to complete.
  const pendingCmd = useRef<string | undefined>(undefined);
  attachRef.current = attachments;

  useEffect(()=>{
    if(!storageKey||threadState.key!==storageKey)return;
    try{
      localStorage.setItem(storageKey,JSON.stringify({...threadState,threads:threadState.threads.map(t=>({...t,messages:t.messages.slice(-60).map(m=>({id:m.id,role:m.role,text:m.text.slice(0,14000),error:m.error}))}))}));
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
    if (mode !== "closed") window.setTimeout(() => inputRef.current?.focus(), 120);
  }, [mode]);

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
    if(isGemma&&engine==="ai")return pushToast("Gemma uses Studio records. Use Gemini for attachments.","info");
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
      const text = (textArg ?? input).trim();
      const ready = attachments.filter((a) => a.kind !== "uploading") as Exclude<Attachment, { kind: "uploading" }>[];
      if (busy || (!text && !ready.length)||!storageKey||threadState.key!==storageKey) return;
      if(isGemma&&engine==="ai"&&ready.length)return pushToast("Remove attachments or choose Gemini for files.","info");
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
        setBusy(true);setProgress("Connecting to Gemma…");
        try{
          const r=await studioGemmaProgress({question:text,detailed:true,includeConfidential:gemmaConfidential,...(route==="project_detail"&&viewCode?{projectCode:viewCode}:{})},stage=>{
            if(stage.stage==="reading_records")setProgress("Reading Studio records you can access…");
            else {
              const sections=stage.sections?.slice(0,4).join(", ");
              setProgress((stage.rows?stage.rows+" records found"+(sections?" across "+sections:"")+". ":"")+"Gemma is analyzing them…");
            }
          });
          const sources=r.sources?.length?"\n\nSources: "+r.sources.map(s=>s.source.replace(/^studio_/,"").replaceAll("_"," ")+" ("+s.rows+")").join(" · "):"";
          const limited=r.partial?"\n\nThis review uses a bounded set of records. Use a project or section for a narrower review.":"";
          const missing=r.missing?.length?"\n\nUnavailable sections: "+r.missing.join(", ")+".":"";
          setMessages(m=>[...m,{id:uid(),role:"model",text:r.answer+sources+limited+missing}]);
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
    [attachments, busy, input, messages, pushToast, route, viewCode, engine, projects, clients, gates, tasks, isGemma, gemmaConfidential, storageKey, threadState.key, setMessages]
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
    pendingCmd.current=undefined;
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
              onClick={() => setMode("drawer")}
            />
          )}
          <motion.aside
            key={`copilot-${mode}`}
            role="dialog"
            aria-label="Studio Copilot"
            aria-modal={focus}
            className={
              focus
                ? "fixed z-[61] inset-0 md:inset-auto md:left-1/2 md:top-1/2 md:-translate-x-1/2 md:-translate-y-1/2 md:w-[820px] md:max-w-[calc(100vw-48px)] md:h-[86vh] md:rounded-[28px] flex flex-col border shadow-2xl"
                : "fixed z-[61] inset-0 md:inset-auto md:right-3 md:top-3 md:bottom-3 md:w-[420px] md:rounded-[24px] flex flex-col border shadow-2xl"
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
            {/* Header: title row + engine switch (nothing overflows at 420px) */}
            <div className="px-4 pt-3 pb-3 border-b shrink-0 space-y-3" style={{ borderColor: "var(--sos-border)" }}>
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-9 h-9 rounded-[12px] flex items-center justify-center shrink-0 text-white" style={{ background: "var(--sos-grad)", boxShadow: "0 6px 16px -8px color-mix(in srgb, var(--sos-primary-fill) 80%, transparent)" }}>
                  {engine === "ai" ? <Sparkles className="w-4 h-4" /> : <SquareTerminal className="w-4 h-4" />}
                </span>
                <div className="flex-1 min-w-0 leading-tight">
                  <p className="text-[15px] font-semibold truncate" style={{ color: "var(--sos-text-1)" }}>Studio Copilot</p>
                  <p className="text-[11.5px] truncate" style={{ color: "var(--sos-text-3)" }}>{engine==="command"?"Commands · no AI":modelLabel+(isGemma?" · read only":" · you approve changes")}</p>
                </div>
                <div className="flex items-center shrink-0">
                  <button type="button" aria-label="Saved chats" aria-expanded={sessionList} onClick={()=>setSessionList(v=>!v)} title="Saved chats" className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-[var(--sos-surface-2)]"><MessageSquare className="w-4 h-4"/></button>
                  <button type="button" disabled={lockSessions} onClick={newChat} title="New chat" className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-[var(--sos-surface-2)]" style={{ color: "var(--sos-text-2)" }} aria-label="New chat">
                    <Plus className="w-4 h-4" />
                  </button>
                  <button type="button" onClick={() => setMode(focus ? "drawer" : "focus")} title={focus ? "Dock to side" : "Focus mode"} className="hidden md:flex w-9 h-9 rounded-full items-center justify-center hover:bg-[var(--sos-surface-2)]" style={{ color: "var(--sos-text-2)" }} aria-label={focus ? "Dock to side" : "Focus mode"}>
                    {focus ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                  </button>
                  <button type="button" onClick={() => setMode("closed")} title="Close (Esc)" className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-[var(--sos-surface-2)]" style={{ color: "var(--sos-text-2)" }} aria-label="Close Copilot">
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-2 p-1 rounded-full" style={{ background: "var(--sos-surface-2)" }} role="tablist" aria-label="Copilot mode">
                {(
                  [
                    { id: "ai", label: "AI", sub: modelLabel, icon: <Sparkles className="w-3.5 h-3.5" /> },
                    { id: "command", label: "Commands", sub: "Instant", icon: <SquareTerminal className="w-3.5 h-3.5" /> },
                  ] as const
                ).map((o) => (
                  <button key={o.id} type="button" role="tab" aria-selected={engine === o.id} onClick={() => setEngine(o.id)} className="relative h-10 rounded-full flex items-center justify-center gap-1.5 min-w-0 px-2" style={{ color: engine === o.id ? "#fff" : "var(--sos-text-2)" }}>
                    {engine === o.id && <ActivePill layoutId="copilot-engine" style={{ background: "var(--sos-primary-fill)", boxShadow: "0 6px 16px -8px color-mix(in srgb, var(--sos-primary-fill) 80%, transparent)" }} />}
                    <span className="relative z-[1] inline-flex items-center gap-1.5 min-w-0">
                      {o.icon}
                      <span className="text-[13px] font-semibold">{o.label}</span>
                      <span className="text-[11px] opacity-75 truncate hidden min-[380px]:inline">· {o.sub}</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>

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
            {/* Messages */}
            <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4 space-y-4 text-[13.5px] leading-relaxed" style={{ color: "var(--sos-text-2)" }} aria-live="polite">
              {messages.length === 0 && (
                <div className="pt-6 space-y-4">
                  <div>
                    <p className="sos-display text-[20px] font-semibold" style={{ color: "var(--sos-text-1)" }}>{engine === "ai" ? "What can I take off your plate?" : "Tell Studio OS what to do."}</p>
                    <p className="text-[13px] mt-1" style={{ color: "var(--sos-text-3)" }}>
                      {engine === "ai"
                        ? (isGemma?"I can analyze Studio projects, clients, production, approvals and money records. I do not change anything.":"I read your projects, gates, tasks, clients and mail. I only propose changes for you to approve.")
                        : "Plain sentences become actions instantly — tasks, projects, stages, clients, invoices, payments, mail. No AI, nothing leaves Studio OS. Type “help” for everything."}
                    </p>
                  </div>
                  <div className="flex flex-col gap-2">
                    {(!activeThread?.title?(engine === "ai" ? STARTERS : COMMAND_STARTERS):[]).map((s) => (
                      <button key={s} type="button" onClick={() => send(s)} className="sos-pill-btn text-left px-4 py-3 rounded-[16px] border text-[13px] font-medium" style={{ borderColor: "var(--sos-border)", color: "var(--sos-text-1)", background: "var(--sos-surface)" }}>
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {messages.map((m) =>
                m.role === "user" ? (
                  <div key={m.id} className="flex flex-col items-end gap-1">
                    {m.files?.length ? (
                      <div className="flex flex-wrap justify-end gap-1">
                        {m.files.map((f) => (
                          <span key={f} className="text-[11px] px-2 py-0.5 rounded-full inline-flex items-center gap-1" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-3)" }}>
                            <FileText className="w-3 h-3" /> {f}
                          </span>
                        ))}
                      </div>
                    ) : null}
                    <div className="max-w-[85%] px-3.5 py-2.5 rounded-[18px] rounded-br-[6px] text-white whitespace-pre-wrap" style={{ background: "var(--sos-primary-fill)" }}>
                      {m.text}
                    </div>
                  </div>
                ) : (
                  <div key={m.id} className="space-y-3 sos-copilot-reply">
                    <div className={m.error ? "px-3.5 py-2.5 rounded-[14px]" : ""} style={m.error ? { background: "#FFF1E6", color: "#9A3412" } : undefined}>
                      <Markdown text={m.text} />
                    </div>
                    {m.plan?.status === "applied" && m.actions?.some((a) => a.tool === "create_invoice" || a.tool === "record_payment") && (
                      <button type="button" onClick={() => { setRoute("invoices"); setMode("closed"); }} className="sos-pill-btn h-9 px-4 text-[12.5px] font-semibold border inline-flex items-center gap-1.5" style={{ borderColor: "var(--sos-border)", color: "var(--sos-primary)" }}>
                        <FileText className="w-3.5 h-3.5" /> Open Invoices to review & issue
                      </button>
                    )}
                    {m.actions && m.plan && <PlanCard msg={m} onToggle={(id) => patchPlan(m.id, { selected: m.plan!.selected.includes(id) ? m.plan!.selected.filter((x) => x !== id) : [...m.plan!.selected, id] })} onApply={(ids) => apply(m, ids)} onCancel={() => patchPlan(m.id, { status: "cancelled" })} onUndo={() => undo(m)} />}
                  </div>
                )
              )}

              {busy && (
                <div className="flex items-center gap-2 text-[12px]" role="status" aria-live="polite" style={{ color: "var(--sos-text-2)" }}>
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span className={engine==="ai"&&isGemma?"sos-gemma-progress":""}>{engine==="command"?"Preparing the plan…":isGemma?progress||"Connecting to Gemma…":"Gemini is preparing a reply…"}</span>
                </div>
              )}
            </div>

            {/* Composer */}
            <div className="border-t px-3 pt-2.5 pb-3 shrink-0 space-y-2" style={{ borderColor: "var(--sos-border)", paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}>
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
              <div data-prism-composer className={`flex items-end gap-1.5 rounded-[20px] border px-2 py-1.5 transition-shadow focus-within:shadow-[0_0_0_3px_color-mix(in srgb, var(--sos-primary-fill) 18%, transparent)] ${dragOver ? "sos-drop-active" : ""}`} style={{ borderColor: "var(--sos-border)", background: "var(--sos-surface-2)" }}>
                <button type="button" onClick={() => fileRef.current?.click()} disabled={engine==="ai"&&isGemma} className="disabled:hidden w-9 h-9 rounded-full flex items-center justify-center shrink-0" style={{ color: "var(--sos-text-2)" }} aria-label="Attach a file (not saved)">
                  <Paperclip className="w-4 h-4" />
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  multiple
                  hidden
                  onChange={(e) => {
                    if (e.target.files?.length) void addFiles(e.target.files);
                    e.target.value = "";
                  }}
                />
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
                  rows={1}
                  placeholder={engine === "ai" ? (isGemma?"Ask Gemma about Studio OS…":"Ask, or drop a brief/PDF/video…") : "e.g. COM first draft approved · invoice CompoSecure $2500…"}
                  aria-label="Message Studio Copilot"
                  className="flex-1 bg-transparent outline-none focus-visible:!outline-none resize-none text-[14px] py-2 max-h-40"
                  style={{ color: "var(--sos-text-1)", fieldSizing: "content" } as React.CSSProperties}
                />
                <button
                  type="button"
                  onClick={() => send()}
                  disabled={busy || (!input.trim() && !attachments.some((a) => a.kind !== "uploading"))}
                  className="w-9 h-9 rounded-full flex items-center justify-center text-white shrink-0 disabled:opacity-40"
                  style={{ background: "var(--sos-primary-fill)" }}
                  aria-label="Send"
                >
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowUp className="w-4 h-4" />}
                </button>
              </div>
              {engine==="ai"&&isGemma&&<label className="flex items-center gap-2 px-1 text-[11px]"><input type="checkbox" checked={gemmaConfidential} onChange={e=>setGemmaConfidential(e.target.checked)} disabled={busy}/> Include confidential client or project records for this question</label>}
              <p className="text-[11px] px-1" style={{ color: "var(--sos-text-3)" }}>
                {engine === "ai" ? (isGemma?"Uses relevant Studio records. Does not edit or send anything.":"Files are used for this message only. Emails are saved as drafts, never sent.") : "Command mode: runs on Studio OS itself, no AI. Chain commands with a new line, “;” or “then”."}
              </p>
            </div>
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
                  <p key={i} className="text-[12px] break-words" style={{ color: "var(--sos-text-2)" }}>{l}</p>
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
                Apply all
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

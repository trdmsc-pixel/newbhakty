/**
 * Studio Copilot: write a message, choose Claude, Nova or Gemini, and that AI comes, works in Studio OS and answers here.
 * Collapsed (top bar, ⌘/Ctrl+J), docked at the side (full screen on phones) or in focus mode.
 * Chats are kept on the server, so every device and every called AI sees the same history.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useMotionValue, useSpring, useReducedMotion } from "motion/react";
import { ArrowUp, Check, FileText, Loader2, Maximize2, MessageSquare, Mic, Minimize2, Plus, RotateCw, Square, Trash2, Undo2, X } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { studioApi } from "../api";
import { useTag } from "../connectors/Tag";
import { runCommand } from "../copilotCommands";
import { Back } from "../flow/Back";
import { useInbox } from "../InboxContext";
import { EASE } from "../motion";
import { useStudioOS } from "../StudioOSContext";
import { CopilotPicker, useCopilotDictation, type CopilotAi } from "./StudioCopilotControls";
import "./StudioCopilotAura.css";
import "./StudioCopilotLive.css";

const COMMAND_STARTERS = ["add task send storyboard to client friday !high", "fetch new mail", "help"];
const STARTERS = ["What should I focus on right now?", "Which projects are late or at risk?", "Check unread mail and draft the replies", "Plan my next 7 days"];
const FILE_MAX = 200 * 1024 * 1024;
const OPEN_EVENT = "sos:copilot-toggle";
const API = "/api/studio-os/copilot-chat";

type Mode = "closed" | "drawer" | "focus";
interface PlanAction { id: string; tool: string; args: any; title: string; lines: string[] }
interface ActionResult { id: string; ok: boolean; message: string; undo?: any[] }
interface Plan { status: "pending" | "applying" | "applied" | "cancelled" | "undone"; selected: string[]; results?: ActionResult[] }
interface Msg { id: string; actions?: PlanAction[]; plan?: Plan }
interface Turn {
  id: string; chat_id: string; ai_key: string; ai_name: string; status: "called" | "reading" | "answered" | "failed" | "cancelled"; ask: string; files: { name: string; path: string; mime: string }[];
  answer: string | null; note: string | null; steps: { id: string; text: string; kind: string; state: "doing" | "done" | "failed" }[]; buttons: { label: string; open?: string; say?: string }[]; actions: PlanAction[]; plan: Plan | null;
  done: { message: string; undo: any[]; undone?: boolean }[]; called_at: string | null; last_seen_at: string | null; error: string | null; created_at: string;
}
interface Chat { id: string; title: string; ai_key: string | null; updated_at: string }
interface Attachment { id: string; name: string; mime: string; size: number; path?: string }

export function toggleCopilot() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}
const uid = () => (crypto as any).randomUUID?.() || Math.random().toString(36).slice(2);
const isOpen = (t?: Turn) => t?.status === "called" || t?.status === "reading";
const saved = (k: string) => { try { return localStorage.getItem(k) || ""; } catch { return ""; } };
const save = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private window */ } };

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

// --- tiny safe markdown (no innerHTML) --------------------------------------
/** A link in an answer: a Studio OS address opens here, anything else in a new tab. */
const Go: React.FC<{ to: string; className?: string; children: React.ReactNode }> = ({ to, className = "studio-ai-link", children }) => (
  <a href={to} className={className} target={to.startsWith("/") ? undefined : "_blank"} rel="noopener noreferrer" onClick={(e) => { if (to.startsWith("/") && !e.metaKey && !e.ctrlKey) { e.preventDefault(); openHere(to); } }}>{children}</a>
);
function openHere(path: string) {
  window.history.pushState(null, "", path); window.dispatchEvent(new PopStateEvent("popstate"));
  if (window.matchMedia("(max-width: 767px)").matches) window.dispatchEvent(new Event(OPEN_EVENT));
}
function inline(text: string, key: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /(\[[^\]\n]+\]\((?:https:\/\/|\/studio-os)[^\s)]*\)|https:\/\/[^\s<>"`*]+[^\s<>"`*.,;:!?)\]]|\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    const link = /^\[([^\]]+)\]\((.+)\)$/.exec(t);
    if (link || t.startsWith("https://")) out.push(<Go key={`${key}-${i++}`} to={link ? link[2] : t}>{link ? link[1] : t.replace(/^https:\/\/(www\.)?/, "").slice(0, 60)}</Go>);
    else if (t.startsWith("**")) out.push(<strong key={`${key}-${i++}`} style={{ color: "var(--sos-text-1)" }}>{t.slice(2, -2)}</strong>);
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


/** What the AI is doing, step by step, while the owner waits. */
const Working: React.FC<{ turn: Turn; onAgain: () => void; onStop: () => void }> = ({ turn: t, onAgain, onStop }) => {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const i = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(i); }, []);
  const secs = Math.max(0, Math.round((now - Date.parse(t.called_at || t.created_at)) / 1000)), quiet = t.status === "reading" && now - Date.parse(t.last_seen_at || t.created_at) > 90_000;
  const late = t.status === "called" && secs > 75, typing = t.note === "writing", steps = t.steps || [], running = steps.some((s) => s.state === "doing");
  const now_ = t.status === "called" ? (late ? `${t.ai_name} has not come yet` : `Calling ${t.ai_name}`) : quiet ? `${t.ai_name} has been quiet for a while` : typing ? `${t.ai_name} is typing` : running ? "" : steps.length ? `${t.ai_name} is thinking` : `${t.ai_name} is here and reading your message`;
  return (
    <div className="cp-live" role="status" aria-live="polite" data-state={typing ? "typing" : t.status}>
      <div className="cp-live-head"><span className="cp-live-dot" aria-hidden="true" /><b>{t.ai_name}</b><time>{secs < 60 ? `${secs}s` : `${Math.floor(secs / 60)}m ${secs % 60}s`}</time></div>
      {steps.length > 0 && <ol className="cp-steps">{steps.slice(-7).map((s) => (
        <li key={s.id} data-state={s.state} data-kind={s.kind}><i aria-hidden="true">{s.state === "doing" ? <span className="cp-ring" /> : s.state === "failed" ? <X size={12} strokeWidth={1.8} /> : <Check size={12} strokeWidth={1.8} />}</i><span>{s.text}</span></li>
      ))}</ol>}
      {now_ && <p className="cp-now" key={now_}><span>{now_}</span>{!late && !quiet && <span className="cp-dots" aria-hidden="true"><i /><i /><i /></span>}</p>}
      <div className="cp-row">{(late || quiet) && <button type="button" onClick={onAgain}><RotateCw size={14} strokeWidth={1.6} />Call again</button>}<button type="button" onClick={onStop}><Square size={12} strokeWidth={1.6} />Stop</button></div>
    </div>
  );
};

/** An answer that has just arrived is written out; older ones simply stand there. */
const Answer: React.FC<{ text: string; fresh: boolean; onGrow: () => void }> = ({ text, fresh, onGrow }) => {
  const [n, setN] = useState(fresh ? 0 : text.length), grow = useRef(onGrow); grow.current = onGrow;
  useEffect(() => {
    if (n >= text.length) return;
    const pace = Math.max(3, Math.ceil(text.length / 110)), id = window.setTimeout(() => { let to = Math.min(text.length, n + pace); while (to < text.length && !/\s/.test(text[to])) to++; setN(to); grow.current(); }, 28);
    return () => window.clearTimeout(id);
  }, [n, text]);
  return <div className={n < text.length ? "cp-typing" : undefined} onClick={() => setN(text.length)}><Markdown text={text.slice(0, n)} /></div>;
};

// --- component ---------------------------------------------------------------
export const StudioCopilot: React.FC = () => {
  const { route, selectedProjectId, projects, clients, gates, tasks, reloadFromCloud, pushToast, setRoute, viewer } = useStudioOS();
  const who = viewer?.isOwner && viewer?.email ? viewer.email.toLowerCase() : "";
  const { refresh: refreshInbox } = useInbox();
  const reduce = useReducedMotion();
  const [mode, setMode] = useState<Mode>(() => (/[?&]copilot=1/.test(window.location.search) ? "drawer" : "closed"));
  const [ais, setAis] = useState<CopilotAi[]>([]);
  const [chats, setChats] = useState<Chat[]>([]);
  const [chatId, setChatId] = useState<string | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [choice, setChoice] = useState(() => saved("sos_copilot_ai"));
  const [error, setError] = useState("");
  const [modelMenu, setModelMenu] = useState(false);
  const toggleModelMenu = useCallback(() => setModelMenu((v) => !v), []);
  const [sessionList, setSessionList] = useState(false);
  const [input, setInput] = useState("");
  const tag = useTag(input, setInput, () => inputRef.current?.focus());
  const dictate = useCopilotDictation(setInput, (e) => pushToast(e, "warn"));
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [sending, setSending] = useState(false);
  const [applying, setApplying] = useState("");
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
  const pendingCmd = useRef<string | undefined>(undefined);
  /** Answers that arrive while this window is watching are written out. */
  const watching = useRef(new Set<string>());
  const chatRef = useRef(chatId); chatRef.current = chatId;
  const attachRef = useRef(attachments); attachRef.current = attachments;

  const last = turns[turns.length - 1], working = isOpen(last), busy = sending || working;
  const ready = ais.filter((a) => a.state === "ready"), picked = choice === "command" ? "command" : ais.some((a) => a.key === choice) ? choice : ready[0]?.key || ais[0]?.key || "claude";
  const ai = ais.find((a) => a.key === picked), command = picked === "command", label = command ? "Commands" : ai?.name || "Copilot";
  const viewCode = useMemo(() => projects.find((p) => p.id === selectedProjectId)?.code, [projects, selectedProjectId]);
  const refreshAll = useCallback(() => Promise.all([reloadFromCloud().catch(() => null), refreshInbox().catch(() => null)]), [reloadFromCloud, refreshInbox]);
  const toEnd = useCallback(() => { const e = scrollRef.current; if (e) e.scrollTop = e.scrollHeight; }, []);
  const show = useCallback((t: Turn | null) => { if (!t) return; if (isOpen(t)) watching.current.add(t.id); setTurns((l) => (t.chat_id !== chatRef.current ? l : l.some((x) => x.id === t.id) ? l.map((x) => (x.id === t.id ? t : x)) : [...l, t])); }, []);

  const load = useCallback(async (id: string, quiet = false) => {
    const { turns: list } = await studioApi<{ turns: Turn[] }>(`${API}/${id}${quiet ? "?quiet=1" : ""}`);
    if (chatRef.current !== id) return list;
    for (const t of list) if (isOpen(t)) watching.current.add(t.id);
    setTurns(list);
    return list;
  }, []);
  const refresh = useCallback(async () => {
    const r = await studioApi<{ chats: Chat[]; ais: CopilotAi[] }>(API);
    setChats(r.chats); setAis(r.ais); return r.chats;
  }, []);

  // Opening: the chats, the AIs with their real state, and the chat that was open last.
  useEffect(() => {
    if (mode === "closed" || !who) return;
    let off = false;
    void (async () => {
      try {
        await bringOver(who);
        const list = await refresh();
        if (off) return;
        const id = chatRef.current || saved(`sos_copilot_chat:${who}`);
        if (id && list.some((c) => c.id === id)) { chatRef.current = id; setChatId(id); await load(id); }
        setError("");
      } catch (e: any) { if (!off) setError(e?.message || "Copilot could not be opened. Try again."); }
    })();
    return () => { off = true; };
  }, [mode === "closed", who, load, refresh]);

  // While an AI is at work: every step as it happens. With the panel closed only now and then, to say when the answer is here.
  useEffect(() => {
    if (!working || !chatId) return;
    const closed = mode === "closed"; let timer = 0, off = false;
    const look = async () => {
      if (closed || document.visibilityState === "visible") try {
        const list = await load(chatId, closed), t = list.find((x) => x.id === last?.id);
        if (off) return;
        if (t && !isOpen(t)) {
          if (t.done.length) void refreshAll();
          if (closed && t.status === "answered") pushToast(`${t.ai_name} answered in Copilot`, "success");
          return;
        }
      } catch { /* the next look tries again */ }
      if (!off) timer = window.setTimeout(look, closed ? 8000 : 1500);
    };
    timer = window.setTimeout(look, closed ? 4000 : 900);
    return () => { off = true; window.clearTimeout(timer); };
  }, [working, chatId, last?.id, mode === "closed", load, refreshAll, pushToast]);
  useEffect(() => { if (who && chatId) save(`sos_copilot_chat:${who}`, chatId); }, [who, chatId]);
  useEffect(() => { scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: reduce ? "auto" : "smooth" }); }, [turns.length, last?.status, last?.steps?.length, last?.note, reduce]);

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

  const addFiles = async (files: FileList | File[]) => {
    if (command) return pushToast("Choose an AI to attach a file", "info");
    for (const f of Array.from(files)) {
      if (f.size > FILE_MAX) { pushToast(`${f.name} is over 200 MB`, "warn"); continue; }
      if (attachRef.current.length >= 6) { pushToast("Up to 6 files per message", "warn"); break; }
      const a: Attachment = { id: uid(), name: f.name, mime: mimeOf(f), size: f.size };
      attachRef.current = [...attachRef.current, a]; setAttachments(attachRef.current);
      try {
        const path = `${uid()}/${f.name.replace(/[^\w.-]+/g, "_").replace(/^\.+/, "").slice(-120) || "file"}`;
        const up = await supabase!.storage.from("copilot-files").upload(path, f, { contentType: a.mime });
        if (up.error) throw up.error;
        setAttachments((l) => l.map((x) => (x.id === a.id ? { ...x, path } : x)));
      } catch (e: any) { setAttachments((l) => l.filter((x) => x.id !== a.id)); pushToast(e?.message || `Could not attach ${f.name}`, "warn"); }
    }
  };
  const openFile = async (path: string) => { const { data } = await supabase!.storage.from("copilot-files").createSignedUrl(path, 600); if (data?.signedUrl) window.open(data.signedUrl, "_blank", "noopener"); else pushToast("This file could not be opened", "warn"); };

  const arrived = (t: Turn) => {
    if (!chatRef.current) { chatRef.current = t.chat_id; setChatId(t.chat_id); }
    show(t); void refresh().catch(() => null);
  };
  const send = async (given?: string) => {
    const text = (given ?? input).trim(), files = attachments.filter((a) => a.path);
    if (busy || dictate.listening || (!text && !files.length)) return;
    if (attachments.some((a) => !a.path)) return pushToast("Still uploading", "info");
    if (!command && ai && (ai.state === "setup" || ai.state === "blocked")) return pushToast(ai.reason || `${ai.name} needs set-up in Settings first`, "warn");
    setSending(true); setError("");
    try {
      if (command) {
        const r = runCommand(text, { projects, clients, gates, tasks }, pendingCmd.current);
        pendingCmd.current = r.kind === "answer" ? r.pending : undefined;
        let answer = r.kind === "actions" ? "" : r.text, actions: PlanAction[] = [];
        if (r.kind === "actions") {
          const res = await studioApi<{ actions: PlanAction[]; errors: string[] }>("/api/studio-os/copilot/preview", { body: { actions: r.actions.map((a) => ({ id: uid(), tool: a.tool, args: a.args })) } });
          const extra = [...r.notes, ...res.errors.map((e) => `Couldn't use: ${e}`)]; actions = res.actions;
          answer = (actions.length ? "Here is the plan. Check it and apply" : "Nothing to apply") + (extra.length ? `\n\n${extra.map((x) => `- ${x}`).join("\n")}` : "");
        }
        const { turn } = await studioApi<{ turn: Turn }>(`${API}/record`, { body: { chat_id: chatRef.current, ask: text, answer, actions } });
        watching.current.add(turn.id); arrived(turn);
      } else {
        const { turn } = await studioApi<{ turn: Turn }>(`${API}/send`, { body: { chat_id: chatRef.current, ai_key: picked, text, files: files.map(({ name, mime, size, path }) => ({ name, mime, size, path })), view: { route, project: route === "project_detail" || route === "workspace" ? viewCode : undefined } } });
        arrived(turn);
      }
      if (given === undefined) { setInput(""); setAttachments([]); }
    } catch (e: any) { setError(e?.message || "This could not be sent. Try again."); }
    finally { setSending(false); }
  };
  const act = async (t: Turn, action: "again" | "stop") => { try { show((await studioApi<{ turn: Turn | null }>(`${API}/${t.id}/${action}`, { body: {} })).turn); } catch (e: any) { pushToast(e?.message || "That did not work", "warn"); } };

  const setPlan = (t: Turn, plan: Plan, keep = true) => { show({ ...t, plan }); if (keep) void studioApi(`${API}/${t.id}/plan`, { body: { plan } }).catch(() => null); };
  const apply = async (t: Turn, ids: string[]) => {
    const chosen = t.actions.filter((a) => ids.includes(a.id));
    if (!chosen.length || applying) return;
    setApplying(t.id); setPlan(t, { status: "applying", selected: ids }, false);
    try {
      const { results } = await studioApi<{ results: ActionResult[] }>("/api/studio-os/copilot/apply", { body: { actions: chosen.map(({ id, tool, args }) => ({ id, tool, args })) } });
      const failed = results.filter((r) => !r.ok).length;
      setPlan(t, { status: "applied", results, selected: ids });
      pushToast(failed ? `Applied with ${failed} issue${failed > 1 ? "s" : ""}` : "Applied", failed ? "warn" : "success");
      await refreshAll();
    } catch (e: any) { setPlan(t, { status: "pending", selected: ids }, false); pushToast(e?.message || "Couldn't apply", "warn"); }
    finally { setApplying(""); }
  };
  const undo = async (t: Turn, direct = false) => {
    const steps = direct ? t.done.flatMap((d) => d.undo || []) : (t.plan?.results || []).flatMap((r) => r.undo || []);
    if (!steps.length || applying) return;
    setApplying(t.id);
    try {
      await studioApi("/api/studio-os/copilot/undo", { body: { undo: steps } });
      if (direct) show((await studioApi<{ turn: Turn }>(`${API}/${t.id}/undone`, { body: {} })).turn); else setPlan(t, { ...t.plan!, status: "undone" });
      pushToast("Undone", "success"); await refreshAll();
    } catch (e: any) { pushToast(e?.message || "Couldn't undo", "warn"); }
    finally { setApplying(""); }
  };

  const clearComposer = () => { pendingCmd.current = undefined; dictate.abort(); setModelMenu(false); setAttachments([]); setInput(""); setError(""); };
  const newChat = () => { clearComposer(); chatRef.current = null; setChatId(null); setTurns([]); setSessionList(false); if (who) save(`sos_copilot_chat:${who}`, ""); window.setTimeout(() => inputRef.current?.focus(), 40); };
  const openThread = (c: Chat) => { clearComposer(); chatRef.current = c.id; setChatId(c.id); setTurns([]); setSessionList(false); if (c.ai_key) setChoice(c.ai_key); void load(c.id).catch((e) => setError(e?.message || "This chat could not be opened.")); };
  const deleteThread = async (c: Chat) => {
    if (!window.confirm("Delete this chat? Studio records do not change.")) return;
    try { await studioApi(`${API}/${c.id}/remove`, { body: {} }); if (c.id === chatRef.current) newChat(); await refresh(); } catch (e: any) { pushToast(e?.message || "Could not delete", "warn"); }
  };
  const choose = (key: string) => {
    setModelMenu(false);
    const a = ais.find((x) => x.key === key);
    if (key !== "command" && (!a || a.state === "setup")) { pushToast(`Set up ${a?.name || "this AI"} in Settings first`, "info"); setMode("closed"); setRoute("settings"); return; }
    setChoice(key); save("sos_copilot_ai", key); pendingCmd.current = undefined;
  };

  const focus = mode === "focus";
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
                <span>{label}</span>
              </div>
              <div className="studio-ai-head-actions">
                <button type="button" className="studio-ai-icon" aria-label="Saved chats" aria-expanded={sessionList} onClick={()=>setSessionList(v=>!v)} title="Saved chats"><MessageSquare size={17}/></button>
                <button type="button" className="studio-ai-icon studio-ai-new-chat" onClick={newChat} title="New chat" aria-label="New chat"><Plus size={18}/></button>
                <button type="button" className="studio-ai-icon studio-ai-desktop-only" onClick={()=>setMode(focus?"drawer":"focus")} title={focus?"Dock to side":"Focus mode"} aria-label={focus?"Dock to side":"Focus mode"}>{focus?<Minimize2 size={17}/>:<Maximize2 size={17}/>}</button>
                <button type="button" className="studio-ai-icon studio-ai-desktop-only" onClick={()=>setMode("closed")} title="Close (Esc)" aria-label="Close Copilot"><X size={17}/></button>
              </div>
            </header>
            {sessionList && <section className="sos-copilot-sessions px-4 py-3 border-b" aria-label="Chat history" style={{ borderColor: "var(--sos-border)" }}>
              {!chats.length && <p className="text-xs" style={{ color: "var(--sos-text-3)" }}>No chats yet</p>}
              {chats.map((c) => (
                <div key={c.id} className="sos-copilot-thread flex gap-2 items-center py-1" data-active={c.id === chatId}>
                  <button type="button" onClick={() => openThread(c)} className="min-w-0 flex-1 px-2 py-1 text-left">
                    <span className="block truncate text-[13px] font-medium">{c.title || "New chat"}</span>
                    <span className="block text-[11px] opacity-65">{new Date(c.updated_at).toLocaleString()}</span>
                  </button>
                  <button type="button" onClick={() => void deleteThread(c)} aria-label={`Delete ${c.title || "chat"}`} className="w-11 h-11 grid place-items-center rounded-full"><Trash2 size={16} strokeWidth={1.6} /></button>
                </div>
              ))}
            </section>}
            <div ref={scrollRef} className="studio-ai-messages" aria-label="Conversation" role="log">
              {!turns.length && !chatId && <div className="studio-ai-welcome studio-ai-reveal">
                <div className="studio-ai-orb" aria-hidden="true">
                  <svg viewBox="0 0 80 80" fill="none" focusable="false">
                    <defs><linearGradient id="copilot-orb-core" x1="8" y1="10" x2="77" y2="75" gradientUnits="userSpaceOnUse"><stop stopColor="#d6f7ff"/><stop offset=".43" stopColor="#95abff"/><stop offset="1" stopColor="#d59cf3"/></linearGradient></defs>
                    <circle cx="40" cy="40" r="36" fill="url(#copilot-orb-core)" fillOpacity=".2" stroke="url(#copilot-orb-core)" strokeWidth="1.4"/>
                    <path d="M40 11c1 16 12 27 29 29-17 2-28 13-29 29-2-16-13-27-29-29 16-2 27-13 29-29Z" fill="url(#copilot-orb-core)"/>
                    <circle cx="40" cy="40" r="5" fill="white" fillOpacity=".8"/>
                  </svg>
                </div>
                <h2>{command ? "Tell Studio what to do" : `Ask ${ai?.name || "your AI"}`}</h2>
                <p className="studio-ai-welcome-copy">{command ? "Clear commands, without an AI" : "It comes here, looks through your studio, does the work and answers you"}</p>
              </div>}
              {turns.map((t) => (
                <React.Fragment key={t.id}>
                  <div className="flex flex-col items-end gap-1 studio-ai-user-row" data-fresh={Date.now() - Date.parse(t.created_at) < 2500}>
                    {t.files.length > 0 && <div className="flex flex-wrap justify-end gap-1">{t.files.map((f) => <button type="button" key={f.path} onClick={() => void openFile(f.path)} className="cp-file"><FileText size={13} strokeWidth={1.6} /><span>{f.name}</span></button>)}</div>}
                    {t.ask && <div className="studio-ai-user-message max-w-[85%] px-3.5 py-2.5 rounded-[18px] rounded-br-[6px] text-white whitespace-pre-wrap">{t.ask}</div>}
                  </div>
                  {isOpen(t) ? <Working turn={t} onAgain={() => void act(t, "again")} onStop={() => void act(t, "stop")} />
                    : t.status !== "answered" ? <div className="cp-live" data-state={t.status}><p className="cp-now"><span>{t.status === "cancelled" ? "Stopped" : t.error || `${t.ai_name} could not answer`}</span></p>{t.status === "failed" && t.id === last?.id && <div className="cp-row"><button type="button" onClick={() => void act(t, "again")}><RotateCw size={14} strokeWidth={1.6} />Call again</button></div>}</div>
                    : <div className="space-y-3 sos-copilot-reply studio-ai-model-row">
                      <p className="cp-by">{t.ai_name}{t.steps.length > 0 && <details><summary>{t.steps.length} step{t.steps.length > 1 ? "s" : ""}</summary><ol className="cp-steps">{t.steps.map((s) => <li key={s.id} data-state={s.state}><i aria-hidden="true">{s.state === "failed" ? <X size={12} strokeWidth={1.8} /> : <Check size={12} strokeWidth={1.8} />}</i><span>{s.text}</span></li>)}</ol></details>}</p>
                      <Answer text={t.answer || ""} fresh={!reduce && watching.current.has(t.id)} onGrow={toEnd} />
                      {t.done.length > 0 && <div className="cp-done"><ul>{t.done.map((d, i) => <li key={i} data-undone={d.undone || undefined}><Check size={13} strokeWidth={1.8} aria-hidden="true" /><span>{d.message}</span></li>)}</ul>{t.done.some((d) => d.undo?.length) ? <button type="button" disabled={!!applying} onClick={() => void undo(t, true)}><Undo2 size={14} strokeWidth={1.6} />Undo</button> : t.done.some((d) => d.undone) ? <small>Undone</small> : null}</div>}
                      {t.buttons.length > 0 && <div className="cp-row">{t.buttons.map((b, i) => (b.open ? <Go key={i} to={b.open} className="cp-button">{b.label}</Go> : <button key={i} type="button" className="cp-button" disabled={busy} onClick={() => void send(b.say)}>{b.label}</button>))}</div>}
                      {t.plan?.status === "applied" && t.actions.some((a) => a.tool === "create_invoice" || a.tool === "record_payment") && <div className="cp-row"><button type="button" className="cp-button" onClick={() => { setRoute("invoices"); setMode("closed"); }}>Open Invoices</button></div>}
                      {t.actions.length > 0 && t.plan && <PlanCard msg={{ id: t.id, actions: t.actions, plan: t.plan }} onToggle={(id) => setPlan(t, { ...t.plan!, selected: t.plan!.selected.includes(id) ? t.plan!.selected.filter((x) => x !== id) : [...t.plan!.selected, id] })} onApply={(ids) => void apply(t, ids)} onCancel={() => setPlan(t, { ...t.plan!, status: "cancelled" })} onUndo={() => void undo(t)} />}
                    </div>}
                </React.Fragment>
              ))}
              {error && <p className="cp-error" role="alert">{error}</p>}
            </div>

            <footer className="studio-ai-footer">
              <div className={`studio-ai-composer ${dragOver ? "is-dragging" : ""}`} data-listening={dictate.listening}>
                {attachments.length > 0 && <div className="flex flex-wrap gap-1.5">{attachments.map((a) => (
                  <span key={a.id} className="cp-file">{a.path ? <FileText size={13} strokeWidth={1.6} /> : <Loader2 size={13} className="animate-spin" />}<span>{a.name}</span><small>{fmtSize(a.size)}</small>
                    <button type="button" onClick={() => setAttachments((l) => l.filter((x) => x.id !== a.id))} aria-label={`Remove ${a.name}`}><X size={14} strokeWidth={1.6} /></button></span>
                ))}</div>}
                {tag.list}
                <textarea ref={inputRef} value={input} onChange={(e) => setInput(e.target.value.slice(0, 8000))}
                  onPaste={(e) => { const f: File[] = Array.from(e.clipboardData.files); if (f.length) { e.preventDefault(); void addFiles(f); } }}
                  onKeyDown={(e) => { if (tag.key(e)) return; if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }}
                  rows={2} maxLength={8000} aria-label="Message Studio Copilot" className="studio-ai-input"
                  placeholder={dictate.listening ? "Listening" : command ? "Tell Studio what to do" : `Message ${label}, or type @ for a connector`} />
                <div className="studio-ai-toolbar">
                  <input type="file" ref={fileRef} multiple hidden onChange={(e) => { if (e.target.files?.length) void addFiles(e.target.files); e.target.value = ""; }} />
                  <button type="button" className="studio-ai-icon studio-ai-plus" disabled={command} title="Attach a file" aria-label="Attach a file" onClick={() => fileRef.current?.click()}><Plus size={20} /></button>
                  <CopilotPicker ais={ais} value={picked} open={modelMenu} onToggle={toggleModelMenu} onSelect={choose} disabled={sending || dictate.listening} />
                  <span className="studio-ai-spacer" />
                  <AnimatePresence initial={false}>
                    {dictate.listening && <motion.span key="voice" className="studio-ai-wave" aria-hidden="true" initial={{ opacity: 0, scale: reduce ? 1 : .85 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: reduce ? 1 : .85 }} transition={{ duration: reduce ? 0 : .18 }}>{wave.map((height, n) => <i key={n} style={{ height: 100 * height + "%", animationDelay: -.11 * n + "s", animationDuration: .56 + .09 * (n % 4) + "s" }} />)}</motion.span>}
                  </AnimatePresence>
                  <button type="button" className="studio-ai-icon" aria-label={dictate.listening ? "Stop dictation" : "Dictate message"} title={dictate.supported ? "Dictate message" : "Dictation not available in this browser"} onClick={() => (dictate.listening ? dictate.stop() : dictate.start(input, command ? "en-IN" : "hi-IN"))}>{dictate.listening ? <Square size={15} /> : <Mic size={17} />}</button>
                  <button type="button" onClick={() => void send()} disabled={busy || dictate.listening || (!input.trim() && !attachments.some((a) => a.path))} aria-label="Send" className="studio-ai-send" data-sending={busy}><span>{sending ? <Loader2 className="animate-spin" size={19} /> : <ArrowUp size={20} />}</span></button>
                </div>
              </div>
              {!turns.length && !chatId && <div className="studio-ai-suggestions" aria-label="Suggested messages">{(command ? COMMAND_STARTERS : STARTERS).map((t) => <button key={t} type="button" disabled={busy} onClick={() => void send(t)}>{t}</button>)}</div>}
            </footer>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
};

/** Chats from before, which lived only on this device, are copied into the shared history once. */
async function bringOver(who: string) {
  const old = saved(`sos_copilot_sessions_v2:${who}`), mark = `sos_copilot_moved:${who}`;
  if (!old || saved(mark)) return;
  save(mark, "1");
  try {
    const chats = (JSON.parse(old)?.threads || []).flatMap((t: any) => {
      const pairs: { ask: string; answer: string }[] = [];
      for (const m of t.messages || []) { if (m.role === "user") pairs.push({ ask: String(m.text), answer: "" }); else if (pairs.length && !m.error) { const p = pairs[pairs.length - 1]; p.answer = p.answer ? `${p.answer}\n\n${m.text}` : String(m.text); } }
      const full = pairs.filter((p) => p.answer);
      return full.length ? [{ title: t.title || full[0].ask, at: t.updatedAt, pairs: full }] : [];
    });
    if (chats.length) await studioApi(`${API}/import`, { body: { chats } });
  } catch { save(mark, ""); }
}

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
        <p className="text-[12px] font-medium" style={{ color: "var(--sos-text-2)" }}>Waiting for you</p>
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

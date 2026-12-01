/**
 * Admin Copilot — change anything on the website from one chat.
 * Two modes: AI (Gemini, free-form) and Commands (instant, no AI). Both propose the
 * same plan; you tick, Apply (to the draft) and Undo. "publish" pushes it live.
 * Open with the floating button or ⌘/Ctrl+J.
 */
import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowUp, Check, Loader2, Maximize2, Minimize2, Plus, Sparkles, SquareTerminal, Undo2, X } from "lucide-react";
import { adminAuthHeaders } from "../../lib/adminAuth";
import { prepare, schemaForAI, type AdminAction, type AdminData } from "./adminActions";
import { HELP, runAdminCommand } from "./adminCommands";

type Engine = "ai" | "command";
interface Msg {
  id: string;
  role: "user" | "model";
  text: string;
  actions?: AdminAction[];
  plan?: { status: "pending" | "applying" | "applied" | "cancelled" | "undone"; selected: string[]; undo?: UndoStep[]; results?: string[] };
  error?: boolean;
}
export type UndoStep = { kind: "setting"; key: string; prev: string } | { kind: "work"; id: string; prev: any } | { kind: "logo"; id: string; prev: boolean };

export interface AdminCopilotProps {
  data: AdminData;
  activeTab: string;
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

export const AdminCopilot: React.FC<AdminCopilotProps> = ({ data, activeTab, onSetting, onWork, onLogo, onPublish }) => {
  const reduce = useReducedMotion();
  const [open, setOpen] = useState<"closed" | "drawer" | "focus">("closed");
  const [engine, setEngineState] = useState<Engine>(() => {
    try {
      return localStorage.getItem(ENGINE_KEY) === "ai" ? "ai" : "command";
    } catch {
      return "command";
    }
  });
  const [messages, setMessages] = useState<Msg[]>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(STORE) || "[]");
    } catch {
      return [];
    }
  });
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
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
    try {
      sessionStorage.setItem(STORE, JSON.stringify(messages.slice(-50)));
    } catch {
      /* ignore */
    }
  }, [messages]);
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
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    if (open !== "closed") setTimeout(() => inputRef.current?.focus(), 120);
  }, [open]);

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
    if (!text || busy) return;
    const history = [...messages, { id: uid(), role: "user" as const, text }];
    setMessages(history);
    setInput("");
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
          messages: history.filter((m) => !m.error).slice(-20).map((m) => ({ role: m.role, text: m.text + (m.plan?.status === "applied" ? "\n[Plan applied to draft]" : "") })),
          context: { fields: schemaForAI(dataRef.current.settings), works: dataRef.current.works, logos: dataRef.current.logos, tab: activeTab },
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
    const chosen = (msg.actions || []).filter((a) => msg.plan?.selected.includes(a.id));
    if (!chosen.length) return;
    patchPlan(msg.id, { status: "applying" });
    const undo: UndoStep[] = [];
    const results: string[] = [];
    const d = dataRef.current;
    try {
      for (const a of chosen) {
        if (a.tool === "set_settings") {
          for (const c of a.args.changes) {
            undo.push({ kind: "setting", key: c.key, prev: d.settings[c.key] ?? "" });
            onSetting(c.key, c.value);
          }
          results.push(`${a.args.changes.length} setting${a.args.changes.length > 1 ? "s" : ""} changed in the draft`);
        } else if (a.tool === "update_work") {
          const w = d.works.find((x) => x.id === a.args.id);
          const { id, title, ...patch } = a.args;
          undo.push({ kind: "work", id, prev: Object.fromEntries(Object.keys(patch).map((k) => [k, (w as any)?.[k] ?? false])) });
          await onWork(id, patch);
          results.push(`${title} saved`);
        } else if (a.tool === "update_logo") {
          const l = d.logos.find((x) => x.id === a.args.id);
          undo.push({ kind: "logo", id: a.args.id, prev: l?.is_visible !== false });
          await onLogo(a.args.id, a.args.visible);
          results.push(`${a.args.name} ${a.args.visible ? "shown" : "hidden"}`);
        } else if (a.tool === "add_faq") {
          const key = "hp_faq";
          const prev = d.settings[key] ?? "";
          let list: any[] = [];
          try {
            list = JSON.parse(prev || "[]");
          } catch {
            list = [];
          }
          undo.push({ kind: "setting", key, prev });
          onSetting(key, JSON.stringify([...list, { q: a.args.q, a: a.args.a }]));
          results.push("FAQ added to the draft");
        } else if (a.tool === "publish") {
          await new Promise((res) => setTimeout(res, 80)); // let the draft update render first
          await publishRef.current();
          results.push("Published to the live website");
        }
      }
      patchPlan(msg.id, { status: "applied", undo, results });
    } catch (e: any) {
      patchPlan(msg.id, { status: "applied", undo, results: [...results, `Stopped: ${e?.message || "error"}`] });
    }
  };

  const undoPlan = async (msg: Msg) => {
    const steps = [...(msg.plan?.undo || [])].reverse();
    patchPlan(msg.id, { status: "applying" });
    for (const u of steps) {
      if (u.kind === "setting") onSetting(u.key, u.prev);
      else if (u.kind === "work") await onWork(u.id, u.prev);
      else if (u.kind === "logo") await onLogo(u.id, u.prev);
    }
    patchPlan(msg.id, { status: "undone" });
  };

  const focus = open === "focus";
  return (
    <>
      <AnimatePresence>
        {open === "closed" && (
          <motion.button
            type="button"
            initial={{ opacity: 0, scale: 0.8, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.8, y: 10 }}
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.92 }}
            transition={{ type: "spring", stiffness: 480, damping: 18 }}
            onClick={() => setOpen("drawer")}
            className="a-shine fixed z-[70] right-5 bottom-5 md:right-7 md:bottom-7 h-12 pl-4 pr-5 rounded-full text-white font-semibold inline-flex items-center gap-2 shadow-xl"
            style={{ background: "var(--a-accent-grad, var(--a-accent))", fontSize: 14 }}
            aria-label="Open website Copilot (Ctrl+J)"
            title="Website Copilot (⌘/Ctrl+J)"
          >
            <Sparkles className="w-4 h-4" /> Copilot
          </motion.button>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {open !== "closed" && (
          <>
            {focus && <motion.div className="fixed inset-0 z-[80] bg-black/40 backdrop-blur-[2px]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setOpen("drawer")} />}
            <motion.aside
              key={`admin-copilot-${open}`}
              role="dialog"
              aria-label="Website Copilot"
              className={
                focus
                  ? "fixed z-[81] inset-0 md:inset-auto md:left-1/2 md:top-1/2 md:-translate-x-1/2 md:-translate-y-1/2 md:w-[860px] md:max-w-[calc(100vw-48px)] md:h-[86vh] md:rounded-[28px] flex flex-col border shadow-2xl"
                  : "fixed z-[81] inset-0 md:inset-auto md:right-3 md:top-3 md:bottom-3 md:w-[440px] md:rounded-[24px] flex flex-col border shadow-2xl"
              }
              style={{ background: "var(--a-surface-1)", borderColor: "var(--a-line)", color: "var(--a-text-2)", fontSize: 14 }}
              initial={reduce ? { opacity: 0 } : focus ? { opacity: 0, scale: 0.97 } : { opacity: 0, x: 40 }}
              animate={reduce ? { opacity: 1 } : focus ? { opacity: 1, scale: 1 } : { opacity: 1, x: 0 }}
              exit={reduce ? { opacity: 0 } : focus ? { opacity: 0, scale: 0.97 } : { opacity: 0, x: 40 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            >
              {/* Header */}
              <div className="px-4 pt-3 pb-3 border-b shrink-0 space-y-3" style={{ borderColor: "var(--a-line)" }}>
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-9 h-9 rounded-[12px] flex items-center justify-center shrink-0 text-white" style={{ background: "var(--a-accent-grad, var(--a-accent))" }}>
                    {engine === "ai" ? <Sparkles className="w-4 h-4" /> : <SquareTerminal className="w-4 h-4" />}
                  </span>
                  <div className="flex-1 min-w-0 leading-tight">
                    <p className="font-semibold truncate" style={{ color: "var(--a-text)", fontSize: 15 }}>Website Copilot</p>
                    <p className="truncate" style={{ color: "var(--a-text-3)", fontSize: 12 }}>Edits go to the draft</p>
                  </div>
                  <button type="button" onClick={() => setMessages([])} title="New chat" aria-label="New chat" className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-[var(--a-surface-2)]"><Plus className="w-4 h-4" /></button>
                  <button type="button" onClick={() => setOpen(focus ? "drawer" : "focus")} title={focus ? "Dock" : "Focus"} aria-label={focus ? "Dock" : "Focus mode"} className="hidden md:flex w-9 h-9 rounded-full items-center justify-center hover:bg-[var(--a-surface-2)]">
                    {focus ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                  </button>
                  <button type="button" onClick={() => setOpen("closed")} title="Close (Esc)" aria-label="Close" className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-[var(--a-surface-2)]"><X className="w-4 h-4" /></button>
                </div>
                <div className="grid grid-cols-2 p-1 rounded-full" style={{ background: "var(--a-surface-2)" }} role="tablist">
                  {(
                    [
                      { id: "ai", label: "AI", sub: "Gemini", icon: <Sparkles className="w-3.5 h-3.5" /> },
                      { id: "command", label: "Commands", sub: "Instant", icon: <SquareTerminal className="w-3.5 h-3.5" /> },
                    ] as const
                  ).map((o) => (
                    <button key={o.id} type="button" role="tab" aria-selected={engine === o.id} onClick={() => setEngine(o.id)} className="relative h-10 rounded-full flex items-center justify-center gap-1.5 px-2" style={{ color: engine === o.id ? "#fff" : "var(--a-text-2)" }}>
                      {engine === o.id && <motion.span layoutId="admin-copilot-engine" className="absolute inset-0 rounded-full" style={{ background: "var(--a-accent)" }} transition={{ duration: 0.22 }} />}
                      <span className="relative z-[1] inline-flex items-center gap-1.5">
                        {o.icon}
                        <span className="font-semibold" style={{ fontSize: 13 }}>{o.label}</span>
                        <span className="opacity-75" style={{ fontSize: 11 }}>· {o.sub}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Messages */}
              <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4 space-y-4 leading-relaxed" aria-live="polite" style={{ fontSize: 13.5 }}>
                {messages.length === 0 && (
                  <div className="pt-4 space-y-4">
                    <div>
                      <p className="font-semibold" style={{ color: "var(--a-text)", fontSize: 20 }}>{engine === "ai" ? "What should change on the website?" : "Tell the admin what to change."}</p>
                      <p className="mt-1" style={{ color: "var(--a-text-3)", fontSize: 13 }}>
                        {engine === "ai" ? "Describe it in your words — I'll find the right settings, write the copy and show you a plan." : "Plain sentences change any text, colour, switch, option, project or logo — instantly, no AI. Type “help” for everything."}
                      </p>
                    </div>
                    <div className="flex flex-col gap-2">
                      {(engine === "ai" ? AI_STARTERS : CMD_STARTERS).map((s) => (
                        <button key={s} type="button" onClick={() => send(s)} className="text-left px-4 py-3 rounded-[16px] border font-medium hover:bg-[var(--a-surface-2)]" style={{ borderColor: "var(--a-line)", color: "var(--a-text)", fontSize: 13 }}>
                          {s}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {messages.map((m) =>
                  m.role === "user" ? (
                    <div key={m.id} className="flex justify-end">
                      <div className="max-w-[85%] px-3.5 py-2.5 rounded-[18px] rounded-br-[6px] text-white whitespace-pre-wrap" style={{ background: "var(--a-accent)" }}>{m.text}</div>
                    </div>
                  ) : (
                    <div key={m.id} className="space-y-3">
                      <div className={m.error ? "px-3.5 py-2.5 rounded-[14px]" : ""} style={m.error ? { background: "var(--a-warn-bg)", color: "var(--a-warn-text)" } : undefined}>
                        {m.error ? <p className="whitespace-pre-wrap">{m.text}</p> : <Md text={m.text} />}
                      </div>
                      {m.actions && m.plan && (
                        <PlanCard
                          msg={m}
                          onToggle={(id) => patchPlan(m.id, { selected: m.plan!.selected.includes(id) ? m.plan!.selected.filter((x) => x !== id) : [...m.plan!.selected, id] })}
                          onApply={() => apply(m)}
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
              <div className="border-t px-3 pt-2.5 pb-3 shrink-0 space-y-2" style={{ borderColor: "var(--a-line)" }}>
                <div className="flex items-end gap-1.5 rounded-[20px] border px-2 py-1.5 transition-shadow focus-within:shadow-[0_0_0_3px_var(--a-accent-soft)]" style={{ borderColor: "var(--a-line)", background: "var(--a-surface-2)" }}>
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
                    placeholder={engine === "ai" ? "e.g. make the hero feel more premium…" : "e.g. set hero headline line 1 to …"}
                    aria-label="Message the website Copilot"
                    className="flex-1 bg-transparent outline-none focus-visible:!outline-none focus:!outline-none resize-none py-2 px-2 max-h-40"
                    style={{ color: "var(--a-text)", fontSize: 14, fieldSizing: "content" } as React.CSSProperties}
                  />
                  <button type="button" onClick={() => send()} disabled={busy || !input.trim()} aria-label="Send" className="w-9 h-9 rounded-full flex items-center justify-center text-white shrink-0 disabled:opacity-40" style={{ background: "var(--a-accent)" }}>
                    {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowUp className="w-4 h-4" />}
                  </button>
                </div>
                <p className="px-1" style={{ color: "var(--a-text-3)", fontSize: 11 }}>
                  {engine === "ai" ? "AI reads your settings to suggest changes. Nothing changes until you apply." : "Commands: instant, no AI. Chain with a new line, “;” or “then”. Say “publish” to go live."}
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
        <span className="font-semibold" style={{ color: "var(--a-text)", fontSize: 12.5 }}>Plan</span>
        <span style={{ color: "var(--a-text-3)", fontSize: 11.5 }}>
          {plan.status === "applied" ? "Applied" : plan.status === "undone" ? "Undone" : plan.status === "cancelled" ? "Cancelled" : plan.status === "applying" ? "Working…" : `${plan.selected.length} of ${msg.actions!.length} selected`}
        </span>
      </div>
      <div className="divide-y" style={{ borderColor: "var(--a-line)" }}>
        {msg.actions!.map((a) => (
          <label key={a.id} className={`flex gap-3 px-3.5 py-3 ${pending ? "cursor-pointer" : ""}`}>
            <input type="checkbox" className="mt-1" disabled={!pending} checked={plan.selected.includes(a.id)} onChange={() => onToggle(a.id)} />
            <span className="min-w-0">
              <span className="block font-semibold" style={{ color: "var(--a-text)", fontSize: 13 }}>{a.title}{a.tool === "update_work" || a.tool === "update_logo" ? <span className="font-normal" style={{ color: "var(--a-text-3)" }}> · saves immediately</span> : null}</span>
              {a.lines.map((l, i) => (
                <span key={i} className="block break-words" style={{ color: "var(--a-text-2)", fontSize: 12.5 }}>{l}</span>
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

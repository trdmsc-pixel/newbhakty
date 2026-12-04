/**
 * Studios — the generation MCP servers the studio works with (PixVerse, Higgsfield, …).
 * Studio OS signs in to each OAuth MCP itself (Sign in → the MCP's own consent screen → approve),
 * so prompts can run on that exact account from here. Claude can also use them as connectors.
 */
import React, { useCallback, useEffect, useState } from "react";
import { askConfirm } from "../../components/ConfirmDialog";
import { AnimatePresence, motion } from "motion/react";
import { Check, ChevronDown, Coins, Copy, ExternalLink, KeyRound, LogIn, LogOut, Pause, Pencil, Play, Plug, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { fmtCredits, useMcpBalances } from "./mcpBalance";
import { formatDistanceToNowStrict } from "date-fns";
import { studioApi } from "../api";
import { supabase } from "../../lib/supabase";
import { EASE } from "../motion";
import { Btn } from "./PromptComposer";

interface Studio { id: string; name: string; url: string; transport: "streamable_http" | "sse"; auth: "oauth" | "none" | "api_key"; capabilities: string[]; website: string | null; notes: string | null; enabled: boolean; position: number }

const GRADIENTS = ["linear-gradient(135deg,#8B6CFF,#5B3FE4 55%,#4338CA)", "linear-gradient(135deg,#34D399,#0EA5E9)", "linear-gradient(135deg,#FBBF24,#F97316)", "linear-gradient(135deg,#F472B6,#8B5CF6)", "linear-gradient(135deg,#60A5FA,#2563EB)"];
const inputCls = "w-full rounded-xl px-3.5 py-2.5 text-[13.5px] outline-none border transition-shadow focus:shadow-[0_0_0_4px_color-mix(in srgb, var(--sos-primary-fill) 12%, transparent)]";
const inputStyle: React.CSSProperties = { background: "var(--sos-surface)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" };
const TRANSPORT = { streamable_http: "Streamable HTTP", sse: "SSE" };
const AUTH = { oauth: "OAuth", none: "No auth", api_key: "API key" };
type Conn = { server_id: string; signed_in: boolean; expired: boolean; account: string | null; connected_at: string | null; last_error: string | null; api_key?: { hint: string | null; header: string; set_at: string | null } | null };
type Health = { state: "online" | "auth" | "degraded" | "down"; http: number; ms: number; error?: string; checked_at: string };
const HEALTH: Record<Health["state"] | "checking" | "unknown", { label: string; bg: string; fg: string; hint: string }> = {
  online: { label: "Online", bg: "var(--sos-ok-bg)", fg: "var(--sos-ok-text)", hint: "Server answered." },
  auth: { label: "Online", bg: "var(--sos-ok-bg)", fg: "var(--sos-ok-text)", hint: "Server is up and asks for OAuth — normal." },
  degraded: { label: "Unexpected reply", bg: "var(--sos-warn-bg)", fg: "var(--sos-warn-text)", hint: "Reachable, but the reply wasn't MCP-like. Check the URL." },
  down: { label: "Down", bg: "var(--sos-danger-bg)", fg: "var(--sos-danger-text)", hint: "Couldn't reach the server." },
  checking: { label: "Checking…", bg: "var(--sos-surface-2)", fg: "var(--sos-text-2)", hint: "" },
  unknown: { label: "Not checked", bg: "var(--sos-surface-2)", fg: "var(--sos-text-3)", hint: "" },
};
const EMPTY = { name: "", url: "", transport: "streamable_http" as Studio["transport"], auth: "oauth" as Studio["auth"], caps: "video, image", website: "" };

export const StudiosPanel: React.FC<{ isOwner: boolean; pushToast?: (m: string, t?: "success" | "info" | "warn") => void; vertical?: boolean }> = ({ isOwner, pushToast, vertical }) => {
  const [list, setList] = useState<Studio[]>([]);
  const [open, setOpen] = useState(() => { try { return localStorage.getItem("sos-studios-open") !== "0"; } catch { return true; } });
  const [adding, setAdding] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [editId, setEditId] = useState<string | null>(null);
  const [health, setHealth] = useState<Record<string, Health>>({});
  const [checking, setChecking] = useState(false);
  const [conns, setConns] = useState<Record<string, Conn>>({});
  const { balances, refresh: refreshBal } = useMcpBalances(isOwner ? (Object.values(conns) as Conn[]).filter((c) => c.signed_in).map((c) => c.server_id) : []);
  const [signing, setSigning] = useState<string | null>(null);
  const [modelCount, setModelCount] = useState<Record<string, number>>({});
  const [syncing, setSyncing] = useState<string | null>(null);
  const loadCounts = useCallback(async () => {
    const { data } = await supabase.from("studio_mcp_models").select("server_id").eq("enabled", true);
    const c: Record<string, number> = {};
    (data || []).forEach((r: any) => { c[r.server_id] = (c[r.server_id] || 0) + 1; });
    setModelCount(c);
  }, []);
  useEffect(() => { loadCounts(); }, [loadCounts]);
  const syncModels = async (s: Studio) => {
    setSyncing(s.id);
    try {
      const r = await studioApi<{ found: number; added: number; priced: number; tools: number }>("/api/studio-os/mcp-models/sync", { body: { server_id: s.id } });
      await loadCounts();
      pushToast?.(r.found ? `${s.name}: ${r.found} models synced${r.added ? ` (${r.added} new)` : ""}${r.priced ? ` · ${r.priced} priced` : ""}` : `${s.name} doesn't list its models (${r.tools} tools) — ask Claude to sync them`, r.found ? "success" : "warn");
    } catch (e: any) {
      pushToast?.(`${s.name}: ${e.message || "sync failed"}`, "warn");
    }
    setSyncing(null);
  };

  const loadConns = useCallback(async () => {
    try {
      const r = await studioApi<{ connections: Conn[] }>("/api/studio-os/mcp-auth/status");
      setConns(Object.fromEntries(r.connections.map((c) => [c.server_id, c])));
    } catch { /* not owner / offline */ }
  }, []);
  useEffect(() => { if (isOwner) loadConns(); }, [isOwner, loadConns]);
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.data?.type !== "studio-mcp-auth") return;
      setSigning(null);
      loadConns();
      pushToast?.(e.data.ok ? "Signed in — Studio OS can now run prompts on this account" : `Sign-in failed — ${e.data.error || "try again"}`, e.data.ok ? "success" : "warn");
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [loadConns, pushToast]);

  const signIn = async (s: Studio) => {
    // Open the popup synchronously (before await) so browsers don't block it.
    const w = window.open("about:blank", "studio-mcp-auth", "width=520,height=720");
    setSigning(s.id);
    try {
      const { url } = await studioApi<{ url: string }>("/api/studio-os/mcp-auth/start", { body: { server_id: s.id } });
      if (w) w.location.href = url; else window.location.href = url;
      const t = setInterval(() => { if (!w || w.closed) { clearInterval(t); setSigning((x) => (x === s.id ? null : x)); loadConns(); } }, 800);
    } catch (e: any) {
      w?.close();
      setSigning(null);
      pushToast?.(e.message || "Couldn't start sign-in", "warn");
    }
  };
  const [keyFor, setKeyFor] = useState<string | null>(null);
  const signOut = async (s: Studio) => {
    if (!await askConfirm(`Disconnect ${s.name}? Studio OS will stop running prompts on that account.`)) return;
    await studioApi("/api/studio-os/mcp-auth/disconnect", { body: { server_id: s.id } }).catch(() => {});
    loadConns();
  };

  const check = useCallback(async () => {
    setChecking(true);
    try {
      const r = await studioApi<{ results: (Health & { id: string })[] }>("/api/studio-os/mcp-status");
      setHealth(Object.fromEntries(r.results.map((x) => [x.id, x])));
    } catch { /* offline or not owner */ }
    setChecking(false);
  }, []);
  useEffect(() => { if (isOwner) check(); }, [isOwner, check]);

  const load = useCallback(async () => {
    const { data } = await supabase.from("studio_mcp_servers").select("*").eq("purpose", "generate").order("position").order("created_at");
    if (data) setList(data as Studio[]);
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { try { localStorage.setItem("sos-studios-open", open ? "1" : "0"); } catch { /* */ } }, [open]);

  const copy = async (k: string, t: string) => { try { await navigator.clipboard.writeText(t); setCopied(k); setTimeout(() => setCopied(null), 1400); } catch { /* */ } };
  const startEdit = (st: Studio) => { setEditId(st.id); setAdding(true); setOpen(true); setForm({ name: st.name, url: st.url, transport: st.transport, auth: st.auth, caps: st.capabilities.join(", "), website: st.website || "" }); };
  const closeForm = () => { setAdding(false); setEditId(null); setForm(EMPTY); };
  const add = async () => {
    const url = form.url.trim();
    if (!form.name.trim() || !/^https:\/\/\S+$/.test(url)) { pushToast?.("Name and an https URL are needed", "warn"); return; }
    const row = {
      name: form.name.trim(), url, transport: form.transport, auth: form.auth, website: /^https:\/\/\S+$/.test(form.website.trim()) ? form.website.trim() : null,
      capabilities: form.caps.split(",").map((c) => c.trim().toLowerCase()).filter(Boolean).slice(0, 8),
    };
    const q = editId ? supabase.from("studio_mcp_servers").update(row).eq("id", editId) : supabase.from("studio_mcp_servers").insert({ ...row, position: list.length + 1 });
    const { data, error } = await q.select("*").single();
    if (error) { pushToast?.(error.message.includes("duplicate") ? "That server is already listed" : "Couldn't save — " + error.message, "warn"); return; }
    setList((l) => (editId ? l.map((x) => (x.id === editId ? (data as Studio) : x)) : [...l, data as Studio]));
    pushToast?.(editId ? `${row.name} updated` : `${row.name} added — sign in to connect it`, "success");
    closeForm();
    check();
  };
  const toggle = async (s: Studio) => {
    setList((l) => l.map((x) => (x.id === s.id ? { ...x, enabled: !x.enabled } : x)));
    await supabase.from("studio_mcp_servers").update({ enabled: !s.enabled }).eq("id", s.id);
  };
  const remove = async (s: Studio) => {
    if (!await askConfirm(`Remove ${s.name} from Studios? (It stays connected in Claude until you remove it there.)`)) return;
    setList((l) => l.filter((x) => x.id !== s.id));
    await supabase.from("studio_mcp_servers").delete().eq("id", s.id);
  };

  return (
    <section className={vertical ? "sos-card p-3" : "sos-card p-4 md:p-5"}>
      <div className={vertical ? "flex flex-col gap-2.5" : "flex items-center justify-between gap-3"}>
        <button type="button" onClick={() => setOpen((o) => !o)} className={`flex items-center gap-3 text-left min-w-0 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-[var(--sos-primary)] ${vertical ? "w-full px-1 pt-1" : ""}`}>
          <span className={`${vertical ? "w-9 h-9 rounded-xl" : "w-10 h-10 rounded-2xl"} grid place-items-center shrink-0`} style={{ background: "var(--sos-soft-grad)", color: "var(--sos-primary)" }}><Plug className={vertical ? "w-4 h-4" : "w-5 h-5"} /></span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2 text-[15px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
              MCP Connectors <span className="text-[12px] font-semibold px-2 py-0.5 rounded-full sos-tabular" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }}>{list.filter((s) => s.enabled).length}</span>
            </span>
            <span className={`block truncate ${vertical ? "text-[11.5px]" : "text-[12.5px]"}`} style={{ color: "var(--sos-text-2)" }}>{vertical ? "Sign in once, generate here" : "Generation MCPs · sign in once, run prompts on your account"}</span>
          </span>
          <motion.span animate={{ rotate: open ? 180 : 0 }} transition={{ duration: 0.25, ease: EASE }} style={{ color: "var(--sos-text-3)" }}><ChevronDown className="w-4 h-4" /></motion.span>
        </button>
        {isOwner && (
          <div className={vertical ? "grid grid-cols-2 gap-1.5" : "flex items-center gap-2 shrink-0"}>
            <Btn size="sm" icon={<RefreshCw className={`w-3.5 h-3.5 ${checking ? "animate-spin" : ""}`} />} disabled={checking} onClick={() => { setOpen(true); check(); }}>{checking ? "Checking" : vertical ? "Status" : "Check status"}</Btn>
            <button type="button" onClick={() => { setOpen(true); if (adding && !editId) closeForm(); else { setEditId(null); setForm(EMPTY); setAdding(true); } }} className={`sos-jelly inline-flex items-center justify-center gap-1.5 h-9 px-3.5 text-[12.5px]`}><Plus className="w-4 h-4" /> Add MCP</button>
          </div>
        )}
      </div>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.28, ease: EASE }} className="overflow-hidden">
            <div className={vertical ? "pt-3 grid grid-cols-[minmax(0,1fr)] gap-2.5 sos-stagger" : "pt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3 sos-stagger"}>
              {list.map((s, i) => (
                <div key={s.id} className={`sos-row group relative min-w-0 rounded-2xl border ${vertical ? "p-3" : "p-3.5"}`} style={{ borderColor: "var(--sos-border)", background: "var(--sos-surface)", opacity: s.enabled ? 1 : 0.55 }}>
                  <div className="flex items-start gap-3">
                    <span className={`sos-row-thumb ${vertical ? "w-9 h-9 text-[14px]" : "w-11 h-11 text-[16px]"} rounded-xl grid place-items-center text-white font-bold shrink-0`} style={{ background: GRADIENTS[i % GRADIENTS.length], boxShadow: "0 8px 18px -10px color-mix(in srgb, var(--sos-primary-fill) 70%, transparent)" }}>{s.name.slice(0, 1).toUpperCase()}</span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="text-[14px] font-semibold truncate" style={{ color: "var(--sos-text-1)" }}>{s.name}</p>
                        {(() => {
                          const h = health[s.id];
                          const key = !s.enabled ? "unknown" : checking && !h ? "checking" : h ? h.state : "unknown";
                          const m = HEALTH[key];
                          return (
                            <span className="ml-auto inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full text-[10.5px] font-semibold whitespace-nowrap" style={{ background: m.bg, color: m.fg }}
                              title={h ? `${m.hint} HTTP ${h.http || "—"} · ${h.ms} ms · ${formatDistanceToNowStrict(new Date(h.checked_at))} ago` : !s.enabled ? "Paused" : m.hint}>
                              {(key === "online" || key === "auth") && <span className="sos-live-dot" />}
                              {!s.enabled ? "Paused" : m.label}{h && !vertical && (key === "online" || key === "auth") ? <span className="sos-tabular opacity-70">{h.ms}ms</span> : null}
                            </span>
                          );
                        })()}
                      </div>
                      <button type="button" onClick={() => copy(s.id, s.url)} className="mt-0.5 max-w-full inline-flex items-center gap-1 text-[11.5px] font-mono truncate hover:underline" style={{ color: "var(--sos-text-3)" }} title="Copy server URL">
                        <span className="truncate">{s.url.replace(/^https:\/\//, "")}</span>{copied === s.id ? <Check className="w-3 h-3 shrink-0" /> : <Copy className="w-3 h-3 shrink-0" />}
                      </button>
                      <div className="flex flex-wrap gap-1 mt-2">
                        {(vertical ? s.capabilities : [TRANSPORT[s.transport], AUTH[s.auth], ...s.capabilities]).map((c) => (
                          <span key={c} className="h-5 px-2 rounded-full text-[10.5px] font-semibold inline-flex items-center capitalize" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }}>{c}</span>
                        ))}
                      </div>
                    </div>
                  </div>
                  {s.auth !== "none" && isOwner && (() => {
                    const c = conns[s.id];
                    const busy = signing === s.id;
                    if (c?.signed_in) return (
                      <div className={`mt-3 flex items-center gap-2 rounded-xl px-2.5 py-2 ${vertical ? "flex-wrap gap-y-1.5" : ""}`} style={{ background: "var(--sos-ok-bg)" }}>
                        <KeyRound className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--sos-ok-text)" }} />
                        <span className={`text-[11.5px] font-semibold truncate ${vertical ? "flex-1 min-w-0" : ""}`} style={{ color: "var(--sos-ok-text)" }} title={c.connected_at ? `Since ${new Date(c.connected_at).toLocaleString()}` : ""}>
                          {c.account || !c.api_key ? `Signed in${c.account ? ` · ${c.account}` : ""}` : `API key ••••${c.api_key.hint || ""}`}
                        </span>
                        {vertical && <span className="basis-full h-0" />}
                        <button type="button" onClick={() => syncModels(s)} disabled={syncing === s.id} className={`${vertical ? "" : "ml-auto "} inline-flex items-center gap-1 h-6 px-2 rounded-full text-[11px] font-semibold`} style={{ background: "color-mix(in srgb, var(--sos-ok-text) 14%, transparent)", color: "var(--sos-ok-text)" }} title="Read this MCP's model list and prices">
                          <RefreshCw className={`w-3 h-3 ${syncing === s.id ? "animate-spin" : ""}`} /> {syncing === s.id ? "Syncing" : `${modelCount[s.id] || 0} models`}
                        </button>
                        {(() => {
                          const b = balances[s.id];
                          if (!b) return <span className="inline-flex items-center gap-1 h-6 px-2 rounded-full text-[11px] font-semibold opacity-60" style={{ color: "var(--sos-ok-text)" }}><Coins className="w-3 h-3" />…</span>;
                          return (
                            <button type="button" onClick={() => refreshBal(s.id)} className="inline-flex items-center gap-1 h-6 px-2 rounded-full text-[11px] font-semibold sos-tabular"
                              style={{ background: "color-mix(in srgb, #D97706 18%, transparent)", color: "var(--sos-warn-text)" }}
                              title={b.balance != null ? `Credits left on your ${s.name} account · read ${new Date(b.at).toLocaleTimeString()} · tap to refresh` : `${s.name} doesn't report a balance through its MCP`}>
                              <Coins className="w-3 h-3" />{b.balance != null ? fmtCredits(b.balance) : "—"}
                            </button>
                          );
                        })()}
                        {s.auth === "oauth" && <button type="button" onClick={() => signIn(s)} className="ml-auto text-[11px] font-semibold opacity-80 hover:opacity-100" style={{ color: "var(--sos-ok-text)" }}>Switch</button>}
                        {(s.auth === "oauth" && (c.account || !c.api_key)) && <button type="button" onClick={() => signOut(s)} className="p-1 rounded-full" style={{ color: "var(--sos-ok-text)" }} aria-label={`Disconnect ${s.name}`}><LogOut className="w-3.5 h-3.5" /></button>}
                      </div>
                    );
                    return (
                      <div className="mt-3 flex items-center gap-2 rounded-xl px-2.5 py-2" style={{ background: c?.expired || c?.last_error ? "var(--sos-warn-bg)" : "var(--sos-surface-2)" }}>
                        <span className="text-[11.5px] min-w-0 truncate" style={{ color: c?.expired || c?.last_error ? "var(--sos-warn-text)" : "var(--sos-text-2)" }} title={c?.last_error || ""}>
                          {c?.expired ? "Sign-in expired" : c?.last_error ? c.last_error : "Not signed in from Studio OS"}
                        </span>
                        {s.auth === "api_key" ? (
                          <button type="button" onClick={() => setKeyFor(s.id)} className="ml-auto h-7 px-3 rounded-full text-[11.5px] font-semibold inline-flex items-center gap-1.5 text-white shrink-0" style={{ background: "var(--sos-primary-fill)" }}><KeyRound className="w-3 h-3" /> Add API key</button>
                        ) : <motion.button type="button" whileTap={{ scale: 0.94 }} disabled={busy || !s.enabled} onClick={() => signIn(s)}
                          className="sos-pill-btn sos-shimmer sos-glow-primary ml-auto h-7 px-3 rounded-full text-[11.5px] font-semibold inline-flex items-center gap-1.5 text-white shrink-0 disabled:opacity-60"
                          style={{ background: "var(--sos-grad)" }}>
                          {busy ? <RefreshCw className="w-3 h-3 animate-spin" /> : <LogIn className="w-3 h-3" />} {busy ? "Waiting…" : c?.expired ? "Reconnect" : "Sign in"}
                        </motion.button>}
                      </div>
                    );
                  })()}
                  <div className="flex items-center gap-1 mt-3 min-w-0">
                    <button type="button" onClick={() => copy(s.id + ":cfg", JSON.stringify({ mcpServers: { [s.name.toLowerCase().replace(/\W+/g, "-")]: { type: s.transport === "sse" ? "sse" : "streamableHttp", url: s.url } } }, null, 2))}
                      className="sos-pill-btn shrink-0 h-7 px-2.5 rounded-full text-[11.5px] font-semibold inline-flex items-center gap-1" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }}>
                      {copied === s.id + ":cfg" ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />} Config
                    </button>
                    {s.website && <a href={s.website} target="_blank" rel="noreferrer" className="sos-pill-btn shrink-0 h-7 px-2.5 rounded-full text-[11.5px] font-semibold inline-flex items-center gap-1" style={{ color: "var(--sos-text-1)", boxShadow: "inset 0 0 0 1px var(--sos-border)" }}>Open <ExternalLink className="w-3 h-3" /></a>}
                    {isOwner && (
                      <span className="ml-auto flex items-center gap-0.5 shrink-0 opacity-60 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                        <button type="button" onClick={() => setKeyFor(keyFor === s.id ? null : s.id)} className="p-1.5 rounded-full hover:bg-[var(--sos-surface-2)]" style={{ color: conns[s.id]?.api_key ? "var(--sos-ok-text)" : "var(--sos-text-2)" }} aria-label={`API key for ${s.name}`} title={conns[s.id]?.api_key ? `API key ••••${conns[s.id]?.api_key?.hint || ""}` : "Add an API key"}><KeyRound className="w-3.5 h-3.5" /></button>
                        <button type="button" onClick={() => startEdit(s)} className="p-1.5 rounded-full hover:bg-[var(--sos-surface-2)]" style={{ color: "var(--sos-text-2)" }} aria-label={`Edit ${s.name}`} title="Edit"><Pencil className="w-3.5 h-3.5" /></button>
                        <button type="button" onClick={() => toggle(s)} className="p-1.5 rounded-full hover:bg-[var(--sos-surface-2)]" style={{ color: "var(--sos-text-2)" }} aria-label={s.enabled ? `Pause ${s.name}` : `Enable ${s.name}`} title={s.enabled ? "Pause" : "Enable"}>{s.enabled ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}</button>
                        <button type="button" onClick={() => remove(s)} className="p-1.5 rounded-full hover:bg-[var(--sos-surface-2)]" title="Remove" style={{ color: "var(--sos-danger-text)" }} aria-label={`Remove ${s.name}`}><Trash2 className="w-3.5 h-3.5" /></button>
                      </span>
                    )}
                  </div>
                  <AnimatePresence>
                    {keyFor === s.id && isOwner && <ApiKeyForm studio={s} conn={conns[s.id]} onClose={() => setKeyFor(null)} onSaved={() => { loadConns(); refreshBal(s.id); }} />}
                  </AnimatePresence>
                </div>
              ))}

              <AnimatePresence>
                {adding && isOwner && (
                  <motion.div key="add" initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.97 }} transition={{ duration: 0.22, ease: EASE }}
                    className={`rounded-2xl border border-dashed p-3.5 space-y-2 ${vertical ? "" : "sm:col-span-2 xl:col-span-1"}`} style={{ borderColor: "var(--sos-primary)", background: "var(--sos-violet-soft)" }}>
                    <div className="flex items-center justify-between">
                      <p className="text-[13px] font-semibold" style={{ color: "var(--sos-primary)" }}>{editId ? "Edit MCP server" : "Add an MCP server"}</p>
                      <button type="button" onClick={closeForm} className="p-1 rounded-full" style={{ color: "var(--sos-text-3)" }} aria-label="Close"><X className="w-4 h-4" /></button>
                    </div>
                    <input autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Name — e.g. Higgsfield" className={`${inputCls} !py-2`} style={inputStyle} />
                    <input value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="https://…/mcp" className={`${inputCls} !py-2 font-mono text-[12.5px]`} style={inputStyle} />
                    <div className="grid grid-cols-2 gap-2">
                      <select value={form.transport} onChange={(e) => setForm({ ...form, transport: e.target.value as Studio["transport"] })} className={`${inputCls} !py-2`} style={inputStyle}>
                        <option value="streamable_http">Streamable HTTP</option><option value="sse">SSE</option>
                      </select>
                      <select value={form.auth} onChange={(e) => setForm({ ...form, auth: e.target.value as Studio["auth"] })} className={`${inputCls} !py-2`} style={inputStyle}>
                        <option value="oauth">OAuth</option><option value="none">No auth</option><option value="api_key">API key</option>
                      </select>
                    </div>
                    <input value={form.caps} onChange={(e) => setForm({ ...form, caps: e.target.value })} placeholder="Capabilities — video, image, audio" className={`${inputCls} !py-2`} style={inputStyle} />
                    <input value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} placeholder="Website (optional) — https://…" className={`${inputCls} !py-2`} style={inputStyle} />
                    <div className="flex justify-end gap-2"><Btn tone="ghost" size="sm" onClick={closeForm}>Cancel</Btn><Btn tone="primary" size="sm" icon={editId ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />} onClick={add}>{editId ? "Save changes" : "Add connector"}</Btn></div>
                    <p className="text-[11px]" style={{ color: "var(--sos-text-2)" }}>OAuth MCPs get a Sign in button once saved — approve on the MCP's page and Studio OS runs prompts on that account.</p>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
};

/* ---------- API key for a connector ---------- */
const HEADERS = [
  { id: "authorization", label: "Authorization: Bearer" },
  { id: "x-api-key", label: "X-API-Key" },
  { id: "custom", label: "Custom header…" },
];
const ApiKeyForm: React.FC<{ studio: Studio; conn?: Conn; onClose: () => void; onSaved: () => void }> = ({ studio, conn, onClose, onSaved }) => {
  const cur = conn?.api_key?.header || "authorization";
  const [key, setKey] = useState("");
  const [header, setHeader] = useState(HEADERS.some((h) => h.id === cur) ? cur : "custom");
  const [custom, setCustom] = useState(HEADERS.some((h) => h.id === cur) ? "" : cur);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await studioApi<{ verified: boolean | null; note: string | null }>("/api/studio-os/mcp-auth/api-key", { body: { server_id: studio.id, key: key.trim(), header: header === "custom" ? custom.trim() : header } });
      setKey("");
      setMsg({ ok: r.verified !== false, text: r.verified === false ? `Saved, but ${studio.name} refused it: ${r.note}. Try another header type.` : r.note || "Saved." });
      onSaved();
    } catch (e: any) { setMsg({ ok: false, text: e.message }); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!await askConfirm(`Remove the API key for ${studio.name}?`)) return;
    await studioApi("/api/studio-os/mcp-auth/api-key", { body: { server_id: studio.id, remove: true } }).catch(() => {});
    onSaved(); onClose();
  };
  return (
    <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2, ease: EASE }} className="overflow-hidden">
      <div className="mt-3 rounded-xl p-3 space-y-2" style={{ background: "var(--sos-surface-2)" }}>
        <div className="flex items-center gap-2">
          <KeyRound className="w-3.5 h-3.5" style={{ color: "var(--sos-primary)" }} />
          <p className="text-[12px] font-semibold flex-1" style={{ color: "var(--sos-text-1)" }}>{studio.name} API key {conn?.api_key && <span className="font-normal" style={{ color: "var(--sos-text-3)" }}>· saved ••••{conn.api_key.hint}</span>}</p>
          <button type="button" onClick={onClose} className="p-0.5 rounded-full" style={{ color: "var(--sos-text-3)" }} aria-label="Close"><X className="w-3.5 h-3.5" /></button>
        </div>
        <input type="password" autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} placeholder={conn?.api_key ? "Paste a new key to replace it" : "Paste the API key"} className={`${inputCls} !py-2 font-mono text-[12.5px]`} style={inputStyle} />
        <div className="flex gap-2">
          <select value={header} onChange={(e) => setHeader(e.target.value)} className={`${inputCls} !py-2 !w-auto flex-1`} style={inputStyle} aria-label="How the key is sent">
            {HEADERS.map((h) => <option key={h.id} value={h.id}>{h.label}</option>)}
          </select>
          {header === "custom" && <input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="x-magnific-api-key" className={`${inputCls} !py-2 flex-1 font-mono text-[12px]`} style={inputStyle} />}
        </div>
        {msg && <p className="text-[11.5px]" style={{ color: msg.ok ? "var(--sos-ok-text)" : "var(--sos-danger-text)" }}>{msg.text}</p>}
        <div className="flex items-center gap-2">
          {conn?.api_key && <button type="button" onClick={remove} className="text-[11.5px] font-semibold" style={{ color: "var(--sos-danger-text)" }}>Remove key</button>}
          <span className="flex-1" />
          <Btn tone="primary" size="sm" icon={busy ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />} onClick={save} disabled={busy || key.trim().length < 8 || (header === "custom" && !custom.trim())}>{busy ? "Checking…" : "Save & test"}</Btn>
        </div>
        <p className="text-[10.5px]" style={{ color: "var(--sos-text-3)" }}>Encrypted on the server and never shown again. Used when you're not signed in with OAuth.</p>
      </div>
    </motion.div>
  );
};

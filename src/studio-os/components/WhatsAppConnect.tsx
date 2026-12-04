/** Settings → WhatsApp: connect the WhatSync MCP (OAuth sign-in or API key), see the account, sync. */
import React, { useCallback, useEffect, useState } from "react";
import { askConfirm } from "../../components/ConfirmDialog";
import { formatDistanceToNowStrict } from "date-fns";
import { Check, KeyRound, Link2, Loader2, LogOut, MessageCircle, RefreshCw } from "lucide-react";
import { studioApi } from "../api";
import { useStudioOS } from "../StudioOSContext";

export interface WaStatus {
  server: { id: string; name: string; url: string; enabled: boolean } | null;
  signed_in?: boolean; oauth?: boolean; api_key?: { hint: string } | null;
  connected_at?: string | null; last_error?: string | null;
  account?: { phone: string | null; name: string | null; status: string | null; history: { message_count: number; first_message_at: string; last_message_at: string } | null; trial: { ends_at: string; saved: number; limit: number } | null } | null;
  last_sync_at?: string | null; history_listed?: boolean;
  counts?: { chats: number; messages: number; linked: number };
}
export const WA_GREEN = "#25D366";
export const WA_DARK = "#0E7A6D";
const ago = (iso?: string | null) => { try { return iso ? formatDistanceToNowStrict(new Date(iso), { addSuffix: true }) : "never"; } catch { return "—"; } };

export function useWaStatus() {
  const [status, setStatus] = useState<WaStatus | null>(null);
  const load = useCallback(async () => {
    try { setStatus(await studioApi<WaStatus>("/api/studio-os/whatsapp/status")); } catch { setStatus({ server: null }); }
  }, []);
  useEffect(() => { load(); }, [load]);
  return { status, reload: load };
}

/** Runs /whatsapp/sync until it reports done (each call is ≤45 s on the server). */
export async function syncAll(onStep?: (r: any) => void, maxRounds = 12) {
  let last: any = null;
  for (let i = 0; i < maxRounds; i++) {
    last = await studioApi<any>("/api/studio-os/whatsapp/sync", { body: {} });
    onStep?.(last);
    if (last.done || (!last.messages_added && !last.backfilled && !last.chats_new && i > 0)) break;
  }
  return last;
}

export const WhatsAppConnect: React.FC<{ compact?: boolean; onChange?: () => void }> = ({ compact, onChange }) => {
  const { pushToast } = useStudioOS();
  const { status, reload } = useWaStatus();
  const [busy, setBusy] = useState<string | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [key, setKey] = useState("");
  const [progress, setProgress] = useState<string | null>(null);

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.data?.type !== "studio-mcp-auth") return;
      setBusy(null);
      reload(); onChange?.();
      pushToast(e.data.ok ? "WhatsApp connected — syncing your chats" : `Sign-in failed — ${e.data.error || "try again"}`, e.data.ok ? "success" : "warn");
      if (e.data.ok) runSync();
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const ensureServer = async () => (await studioApi<{ id: string }>("/api/studio-os/whatsapp/setup", { body: {} })).id;
  const signIn = async () => {
    const w = window.open("about:blank", "studio-mcp-auth", "width=520,height=760");
    setBusy("signin");
    try {
      const id = await ensureServer();
      const { url } = await studioApi<{ url: string }>("/api/studio-os/mcp-auth/start", { body: { server_id: id } });
      if (w) w.location.href = url; else window.location.href = url;
      const t = setInterval(() => { if (!w || w.closed) { clearInterval(t); setBusy((b) => (b === "signin" ? null : b)); reload(); } }, 800);
    } catch (e: any) {
      w?.close(); setBusy(null);
      pushToast(`${e.message || "Couldn't start sign-in"} — you can paste a WhatSync API key instead.`, "warn");
      setShowKey(true);
    }
  };
  const saveKey = async () => {
    setBusy("key");
    try {
      const id = await ensureServer();
      const r = await studioApi<{ verified: boolean | null; note: string | null }>("/api/studio-os/mcp-auth/api-key", { body: { server_id: id, key: key.trim(), header: "authorization" } });
      setKey("");
      if (r.verified === false) pushToast(`WhatSync refused the key: ${r.note}`, "warn");
      else { pushToast("API key saved — syncing your chats"); setShowKey(false); await reload(); onChange?.(); runSync(); }
    } catch (e: any) { pushToast(e.message, "warn"); }
    setBusy(null);
  };
  const disconnect = async () => {
    if (!status?.server || !await askConfirm("Disconnect WhatsApp? Chats already synced stay in Studio OS.")) return;
    await studioApi("/api/studio-os/mcp-auth/disconnect", { body: { server_id: status.server.id } }).catch(() => {});
    if (status.api_key) await studioApi("/api/studio-os/mcp-auth/api-key", { body: { server_id: status.server.id, remove: true } }).catch(() => {});
    reload(); onChange?.();
  };
  const runSync = async () => {
    setBusy("sync"); setProgress("Starting…");
    try {
      const r = await syncAll((s) => setProgress(`${s.chats_seen ? `${s.chats_seen} chats · ` : ""}+${(s.messages_added || 0) + (s.backfilled || 0)} messages${s.pending?.backfill ? ` · ${s.pending.backfill} chats still loading history` : ""}`));
      pushToast(r?.errors?.length ? `Synced with notes: ${r.errors[0]}` : "WhatsApp synced", r?.errors?.length ? "warn" : "success");
    } catch (e: any) { pushToast(e.message, "warn"); }
    setBusy(null); setProgress(null); reload(); onChange?.();
  };

  const acct = status?.account;
  const connected = Boolean(status?.signed_in);
  return (
    <section className={compact ? "" : "sos-card p-5 md:p-6"}>
      <div className="flex items-start gap-3">
        <span className="w-11 h-11 rounded-2xl grid place-items-center shrink-0" style={{ background: WA_GREEN, color: "#fff" }}><MessageCircle className="w-5 h-5" strokeWidth={2.2} /></span>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-[16px] font-semibold" style={{ color: "var(--sos-text-1)" }}>WhatsApp</h3>
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full" style={connected ? { background: "rgba(37,211,102,.15)", color: WA_DARK } : { background: "var(--sos-surface-2)", color: "var(--sos-text-3)" }}>
              {status === null ? "Checking…" : connected ? (status.oauth ? "Signed in" : `API key ••••${status.api_key?.hint}`) : status.server ? "Not signed in" : "Not connected"}
            </span>
          </div>
          <p className="text-[13px] mt-0.5" style={{ color: "var(--sos-text-2)" }}>
            Through the WhatSync MCP. Studio OS reads the chats you let WhatSync save — it never sends a WhatsApp message.
          </p>
          {connected && acct && (
            <div className="mt-3 grid grid-cols-2 md:grid-cols-4 gap-2">
              {[
                ["Number", acct.phone ? `+${acct.phone}` : "—", acct.name || ""],
                ["Saved history", acct.history ? `${acct.history.message_count.toLocaleString()} msgs` : "—", acct.history ? `since ${new Date(acct.history.first_message_at).toLocaleDateString()}` : ""],
                ["In Studio OS", `${status?.counts?.chats || 0} chats`, `${(status?.counts?.messages || 0).toLocaleString()} msgs · ${status?.counts?.linked || 0} linked`],
                ["Last sync", ago(status?.last_sync_at), acct.trial ? `Trial: ${acct.trial.saved}/${acct.trial.limit} new msgs, ends ${new Date(acct.trial.ends_at).toLocaleDateString()}` : ""],
              ].map(([k, v, sub]) => (
                <div key={k} className="rounded-xl px-3 py-2" style={{ background: "var(--sos-surface-2)" }}>
                  <p className="text-[10.5px] uppercase tracking-wide font-semibold" style={{ color: "var(--sos-text-3)" }}>{k}</p>
                  <p className="text-[14px] font-semibold truncate" style={{ color: "var(--sos-text-1)" }}>{v}</p>
                  {sub && <p className="text-[11px] truncate" style={{ color: "var(--sos-text-3)" }} title={sub}>{sub}</p>}
                </div>
              ))}
            </div>
          )}
          {status?.last_error && !connected && <p className="mt-2 text-[12px]" style={{ color: "var(--sos-danger-text)" }}>{status.last_error}</p>}
          {progress && <p className="mt-2 text-[12px] inline-flex items-center gap-1.5" style={{ color: "var(--sos-text-2)" }}><Loader2 className="w-3.5 h-3.5 animate-spin" />{progress}</p>}

          <div className="mt-3 flex flex-wrap gap-2">
            {!connected ? (
              <button type="button" onClick={signIn} disabled={busy === "signin"} className="sos-pill-btn h-10 px-4 text-[13px] font-semibold text-white inline-flex items-center gap-2 disabled:opacity-60" style={{ background: WA_DARK }}>
                {busy === "signin" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Link2 className="w-4 h-4" />} Connect WhatsApp
              </button>
            ) : (
              <button type="button" onClick={runSync} disabled={Boolean(busy)} className="sos-pill-btn h-10 px-4 text-[13px] font-semibold text-white inline-flex items-center gap-2 disabled:opacity-60" style={{ background: WA_DARK }}>
                <RefreshCw className={`w-4 h-4 ${busy === "sync" ? "animate-spin" : ""}`} /> {busy === "sync" ? "Syncing…" : "Sync now"}
              </button>
            )}
            <button type="button" onClick={() => setShowKey((v) => !v)} className="sos-pill-btn h-10 px-4 text-[13px] font-medium border inline-flex items-center gap-2" style={{ borderColor: "var(--sos-border)", color: "var(--sos-text-1)", background: "var(--sos-surface)" }}>
              <KeyRound className="w-4 h-4" /> {status?.api_key ? "Replace API key" : "Use an API key"}
            </button>
            {(connected || status?.api_key) && (
              <button type="button" onClick={disconnect} className="sos-pill-btn h-10 px-4 text-[13px] font-medium inline-flex items-center gap-2" style={{ color: "var(--sos-danger-text)" }}>
                <LogOut className="w-4 h-4" /> Disconnect
              </button>
            )}
          </div>
          {showKey && (
            <div className="mt-3 rounded-xl p-3 space-y-2" style={{ background: "var(--sos-surface-2)" }}>
              <p className="text-[12px]" style={{ color: "var(--sos-text-2)" }}>Create a key in your WhatSync dashboard (Settings → API), then paste it here. It's encrypted on the server and never shown again.</p>
              <div className="flex gap-2">
                <input type="password" autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} placeholder="WhatSync API key" className="flex-1 h-10 px-3 rounded-xl border font-mono text-[12.5px]" style={{ background: "var(--sos-surface)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" }} />
                <button type="button" onClick={saveKey} disabled={busy === "key" || key.trim().length < 8} className="sos-pill-btn h-10 px-4 text-[13px] font-semibold text-white inline-flex items-center gap-1.5 disabled:opacity-50" style={{ background: "var(--sos-primary-fill)" }}>
                  {busy === "key" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Save & test
                </button>
              </div>
            </div>
          )}
          {!compact && status?.server && <p className="mt-3 text-[11px] font-mono truncate" style={{ color: "var(--sos-text-3)" }}>{status.server.url}</p>}
        </div>
      </div>
    </section>
  );
};

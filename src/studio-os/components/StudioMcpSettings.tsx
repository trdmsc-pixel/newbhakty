import React, { useCallback, useEffect, useState } from "react";
import { Check, Copy, ExternalLink, Loader2, Plug, RefreshCw, ShieldCheck, Unplug } from "lucide-react";
import { askConfirm } from "../../components/ConfirmDialog";
import { studioApi } from "../api";
import { verifyMcpConsentCallback } from "../mcpConsent";
import { useStudioOS } from "../StudioOSContext";
import { CallAiSettings } from "./CallAiSettings";
import { AI_LABELS } from "../prompts/revisionLabel";

const MANAGEMENT = "/api/studio-os/mcp-access";
const BUTTON = "sos-pill-btn inline-flex items-center justify-center gap-1.5 px-3 min-h-10 text-[12px] font-semibold border disabled:opacity-50";
const secondary = { background: "var(--sos-surface)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" };
const primary = { background: "var(--sos-primary-fill)", borderColor: "transparent", color: "white" };
const quiet = { color: "var(--sos-text-3)" };
const panel = { background: "var(--sos-surface-2)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" };

const PROVIDERS = [
  { id: "chatgpt", name: "ChatGPT", steps: "On ChatGPT web, look for Plugins → Add custom MCP server. If available, enter the URL, choose OAuth, scan tools, and approve access in Studio OS. OpenAI lists full MCP read/write for eligible Business and Enterprise/Edu workspaces; other accounts may not offer these controls.", docs: "https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt" },
  { id: "claude", name: "Claude", steps: "Open Claude → Settings → Connectors → Add custom connector. Paste the URL, choose OAuth, then Connect to approve access in Studio OS. Your existing legacy links are separate.", docs: "https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp" },
  { id: "gemini", name: "Gemini", steps: "On your Mac, use Connect Gemini below, under Call this AI. It needs no client ID or secret. For the Gemini website instead, add a custom MCP server there and paste the server URL. If it asks for a client ID and secret, press “Copy redirect URI” in Gemini, paste it below, create the credentials here, and paste them back into Gemini. Then approve the permissions in Studio OS.", docs: "https://support.google.com/gemini/answer/17209137" },
  { id: "other", name: "Other MCP clients", steps: "Add the URL to a remote MCP client that supports Streamable HTTP and the server’s OAuth registration and redirect requirements. Approve access in Studio OS.", docs: "https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization" },
] as const;
const SCOPE_DETAILS: Readonly<Record<string, { label: string; detail: string }>> = {
  "workspace.read": { label: "Read workspace", detail: "Read supported workspace records such as clients, projects and tasks." },
  "workspace.write": { label: "Update workspace", detail: "Create or edit records using supported workspace tools." },
  "finance.read": { label: "Read finance", detail: "Expose financial records, including supported invoices, expenses and balances, to this AI client." },
  "finance.write": { label: "Update finance", detail: "Create or edit financial records using supported finance tools." },
  "invoices.read": { label: "Read invoices", detail: "Read invoice details and open their private PDF preview in Studio OS." },
  "invoices.write": { label: "Create and edit invoices", detail: "Create and edit invoice drafts and supported internal fields without issuing or sending." },
  "invoices.issue": { label: "Prepare invoices for issue", detail: "Prepare a draft for numbering and issue. The owner must review and confirm in Studio OS." },
  "invoices.send": { label: "Prepare invoice delivery", detail: "Prepare delivery for an issued invoice. The owner must confirm the exact client, email, and portal destination in Studio OS." },
  "invoices.payments.write": { label: "Record invoice payments", detail: "Record payments you confirm or link an existing INR receipt to its client invoice. Does not move money or send invoices." },
  "invoices.config.read": { label: "Read invoice settings and services", detail: "Read billing defaults, templates, and service catalog entries. Private credentials stay hidden." },
  "invoices.config.write": { label: "Manage invoice settings and services", detail: "Edit invoice defaults and templates, and create, edit, or archive services. Sensitive billing changes require an owner review." },
};
/** What the studio calls this AI (Nova). The product name stays beside it, because setup happens in that product. */
const studioName = (client: { name: string; provider: string }) => (client.provider === "chatgpt" && AI_LABELS[client.provider]) || client.name;
const providerName = (id: string) => PROVIDERS.find((item) => item.id === id)?.name || "Other MCP client";
const scopeDetail = (id: string) => SCOPE_DETAILS[id] ?? { label: id, detail: "Review this client permission before granting it." };

type AccessClient = { id: string; name: string; provider: string; scopes: string[]; created_at: string; connected_at: string | null; revoked_at: string | null };
type AccessData = { endpoint: string; clients: AccessClient[]; scopes: string[] };
type ConsentData = { id: string; name: string; provider: string; scopes: string[]; default_scopes: string[]; redirect_host: string };

function ScopePicker({ scopes, selected, disabled, onChange }: {
  scopes: string[]; selected: string[]; disabled: boolean; onChange: (next: string[]) => void;
}) {
  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="text-[12px] font-semibold mb-2">Permissions</legend>
      {scopes.map((id) => (
        <label key={id} className="flex items-start gap-2.5 rounded-xl border p-2.5 cursor-pointer" style={secondary}>
          <input type="checkbox" className="mt-0.5 shrink-0 accent-[var(--sos-primary)]" checked={selected.includes(id)}
            onChange={(e) => onChange(e.target.checked ? [...selected, id] : selected.filter((s) => s !== id))} />
          <span className="min-w-0">
            <span className="block text-[12px] font-semibold">{scopeDetail(id).label}</span>
            <span className="block text-[11px]" style={quiet}>{scopeDetail(id).detail}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

export function StudioMcpConsent({ id }: { id: string }) {
  const [request, setRequest] = useState<ConsentData | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const route = `${MANAGEMENT}/consent/${encodeURIComponent(id)}`;

  useEffect(() => {
    let active = true;
    studioApi<ConsentData>(route).then((result) => {
      if (!active) return;
      setRequest(result);
      setSelected(result.default_scopes.filter((scope) => result.scopes.includes(scope)));
    }).catch(() => { if (active) setError("This request is unavailable or expired. Restart the connection from your AI client."); });
    return () => { active = false; };
  }, [route]);

  const finish = async (allow: boolean) => {
    if (!request) return;
    setWorking(true);
    setError("");
    try {
      const { redirect_url } = await studioApi<{ redirect_url: string }>(route, { method: "POST", body: { allow, scopes: allow ? selected : [] } });
      window.location.replace(verifyMcpConsentCallback(redirect_url, request.redirect_host));
    } catch {
      setError("Could not complete this request. Retry, or restart the connection from your AI client.");
      setWorking(false);
    }
  };

  return (
    <section className="sos-card max-w-xl p-5 md:p-6 space-y-4" style={{ color: "var(--sos-text-1)" }} aria-labelledby="mcp-consent-title">
      <h2 id="mcp-consent-title" className="sos-display text-xl font-semibold flex items-center gap-2"><ShieldCheck className="w-5 h-5" /> Allow Studio OS access?</h2>
      {request && (
        <>
          <p className="text-[13px]">A client identifying itself as <strong>{request.name}</strong> ({providerName(request.provider)}) is requesting access. You will return to <strong className="break-all">{request.redirect_host}</strong>.</p>
          <p className="text-[12px]" style={quiet}>Grant only what this client needs. Information returned by Studio OS may be processed or retained by the client. Decline if you did not start this request.</p>
          {request.scopes.length > 1 && <button type="button" className={BUTTON} style={secondary} disabled={working || selected.length === request.scopes.length} onClick={() => setSelected([...request.scopes])}>Select all requested permissions</button>}
          <ScopePicker scopes={request.scopes} selected={selected} disabled={working} onChange={setSelected} />
          <div className="flex flex-wrap gap-2">
            <button type="button" className={BUTTON} style={primary} disabled={working || selected.length === 0} onClick={() => void finish(true)}>Approve selected permissions</button>
            <button type="button" className={BUTTON} style={secondary} disabled={working} onClick={() => void finish(false)}>Decline</button>
          </div>
        </>
      )}
      {!request && !error && <p role="status" className="flex items-center gap-2 text-[12px]" style={quiet}><Loader2 className="w-4 h-4 animate-spin" /> Checking connection request…</p>}
      {error && <p role="alert" className="text-[12px]" style={{ color: "var(--sos-text-2)" }}>{error}</p>}
      {!request && error && <a href="/studio-os/settings" className={BUTTON} style={secondary}>Back to Settings</a>}
    </section>
  );
}

export function StudioMcpSettings() {
  const { pushToast } = useStudioOS();
  const [data, setData] = useState<AccessData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [provider, setProvider] = useState<(typeof PROVIDERS)[number]["id"]>("chatgpt");
  const [edit, setEdit] = useState<{ id: string; scopes: string[] } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    setError("");
    setLoading(true);
    return studioApi<AccessData>(MANAGEMENT).then((result) => {
      if (!Array.isArray(result.clients) || typeof result.endpoint !== "string") throw new Error("Unavailable");
      setData(result);
    }).catch(() => {
      setData(null);
      setError("Could not load MCP connections. Refresh to try again.");
    }).finally(() => setLoading(false));
  }, []);
  useEffect(() => { void load(); }, [load]);
  const activeProvider = PROVIDERS.find((item) => item.id === provider)!;
  const active = data?.clients.filter((client) => !client.revoked_at) ?? [];

  const copy = async () => {
    if (!data?.endpoint) return;
    try {
      await navigator.clipboard.writeText(data.endpoint);
      pushToast("MCP URL copied", "success");
    } catch {
      pushToast("Could not copy. Select the URL and copy it manually.", "warn");
    }
  };

  const revoke = async (client: AccessClient) => {
    if (!await askConfirm(`Disconnect ${studioName(client)}? This stops future access to Studio OS but cannot remove data the client already received.`)) return;
    setBusy(client.id);
    try {
      await studioApi(`${MANAGEMENT}/${encodeURIComponent(client.id)}`, { method: "DELETE" });
      setEdit(null);
      pushToast("Connector disconnected", "success");
      await load();
    } catch {
      pushToast("Could not disconnect this connector. Try again.", "warn");
    } finally { setBusy(null); }
  };

  const save = async (client: AccessClient, scopes: string[]) => {
    setBusy(client.id);
    try {
      await studioApi(`${MANAGEMENT}/${encodeURIComponent(client.id)}`, { method: "PATCH", body: { scopes } });
      setEdit(null);
      pushToast("Connector permissions updated", "success");
      await load();
    } catch {
      pushToast("Could not update permissions. Try again.", "warn");
    } finally { setBusy(null); }
  };

  return (
    <section id="mcp-connections" className="sos-card p-5 md:p-6 space-y-4" style={{ color: "var(--sos-text-1)" }} aria-labelledby="mcp-settings-title">
      <div className="flex flex-wrap justify-between gap-2">
        <div>
          <h3 id="mcp-settings-title" className="sos-display text-[18px] font-semibold flex items-center gap-2"><Plug className="w-4 h-4" style={{ color: "var(--sos-primary)" }} /> AI connections (MCP)</h3>
          <p className="text-[12px] mt-0.5" style={quiet}>Connect external AI clients to Studio OS. You choose what each connection can access, and can disconnect it any time.</p>
        </div>
        <button type="button" className={BUTTON} style={secondary} disabled={loading || !!busy} onClick={() => void load()}><RefreshCw className="w-3.5 h-3.5" /> Refresh</button>
      </div>
      <div className="rounded-[16px] p-4 space-y-3" style={panel}>
        <div className="flex flex-wrap gap-2" aria-label="MCP client setup">
          {PROVIDERS.map((item) => (
            <button key={item.id} type="button" className={BUTTON} style={provider === item.id ? primary : secondary} aria-pressed={provider === item.id} onClick={() => setProvider(item.id)}>{item.name}</button>
          ))}
        </div>
        <p className="text-[12px]" style={{ color: "var(--sos-text-2)" }}>{activeProvider.steps}</p>
        {data?.endpoint && (
          <div className="flex flex-wrap items-end gap-2">
            <label className="grow min-w-0 text-[11px] font-medium">Studio OS server URL
              <input value={data.endpoint} readOnly onFocus={(e) => e.currentTarget.select()} className="block w-full mt-1 rounded-xl px-3 min-h-10 border font-mono text-[12px]" style={secondary} />
            </label>
            <button type="button" className={BUTTON} style={secondary} onClick={() => void copy()}><Copy className="w-3.5 h-3.5" /> Copy URL</button>
          </div>
        )}
        {provider !== "other" && <ManualClient provider={provider} />}
        <div className="flex flex-wrap gap-3">
          <a href={activeProvider.docs} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[12px] font-semibold underline" style={{ color: "var(--sos-primary)" }}>Official setup guide <ExternalLink className="w-3 h-3" /></a>
          {provider === "gemini" && <a href="https://geminicli.com/docs/tools/mcp-server/" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[12px] font-semibold underline" style={{ color: "var(--sos-primary)" }}>Gemini CLI setup <ExternalLink className="w-3 h-3" /></a>}
        </div>
      </div>
      {loading && <p className="text-[12px]" role="status" style={quiet}>Checking MCP connections…</p>}
      {error && <p className="text-[12px]" role="alert">{error}</p>}
      {!loading && data && (
        <div className="space-y-2">
          <h4 className="text-[13px] font-semibold">Approved clients</h4>
          {!active.length && <p className="text-[12px]" style={quiet}>No OAuth clients connected yet. Active Claude links created under Legacy Claude are managed separately.</p>}
          {active.map((client) => (
            <div key={client.id} className="rounded-[14px] p-3 space-y-2" style={panel}>
              <div className="flex flex-wrap justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold break-words">{studioName(client)} <span className="text-[11px] font-normal" style={quiet}>· {providerName(client.provider)} · {client.connected_at ? "Connected" : "Awaiting client sign-in"}</span></p>
                  <p className="text-[11px] mt-0.5" style={quiet}>{client.scopes.map((scope) => scopeDetail(scope).label).join(" · ") || "No permissions"}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={BUTTON} style={secondary} disabled={!!busy} aria-expanded={edit?.id === client.id} onClick={() => setEdit(edit?.id === client.id ? null : { id: client.id, scopes: client.scopes })}>Permissions</button>
                  <button type="button" className={BUTTON} style={secondary} disabled={!!busy} onClick={() => void revoke(client)}><Unplug className="w-3.5 h-3.5" /> Disconnect</button>
                </div>
              </div>
              {edit?.id === client.id && (
                <div className="border-t pt-3 space-y-2" style={{ borderColor: "var(--sos-border)" }}>
                  <p className="text-[11px]" style={quiet}>Remove existing permissions here. For additional permissions, reconnect from the AI client and approve a new request. To remove all access, use Disconnect.</p>
                  <ScopePicker scopes={client.scopes} selected={edit.scopes} disabled={!!busy} onChange={(scopes) => setEdit({ id: client.id, scopes })} />
                  <button type="button" className={BUTTON} style={primary} disabled={!!busy || edit.scopes.length === 0 || edit.scopes.length === client.scopes.length} onClick={() => void save(client, edit.scopes)}><Check className="w-3.5 h-3.5" /> Save reduced permissions</button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      <CallAiSettings key={active.map((c) => c.id).join()} />
    </section>
  );
}

type ManualCreds = { client_id: string; client_secret: string; redirect_uri: string };

/** Owner-made client ID/secret for AI apps whose connect dialog asks for them (Gemini web). */
function ManualClient({ provider }: { provider: string }) {
  const { pushToast } = useStudioOS();
  const [open, setOpen] = useState(false);
  const [uri, setUri] = useState("");
  const [busy, setBusy] = useState(false);
  const [creds, setCreds] = useState<ManualCreds | null>(null);
  useEffect(() => { setOpen(false); setCreds(null); setUri(""); }, [provider]);
  const valid = /^https:\/\/[^\s/]+\.[^\s]+$/.test(uri.trim());
  const create = async () => {
    setBusy(true);
    try {
      const out = await studioApi<ManualCreds>(MANAGEMENT + "/manual", { method: "POST", body: { redirect_uri: uri.trim(), provider, name: providerName(provider) } });
      setCreds(out);
      pushToast("Client ID and secret created", "success");
    } catch {
      pushToast("Could not create credentials. Check the redirect URI and try again.", "warn");
    } finally { setBusy(false); }
  };
  const copy = async (text: string, what: string) => {
    try { await navigator.clipboard.writeText(text); pushToast(what + " copied", "success"); }
    catch { pushToast("Could not copy. Select it and copy manually.", "warn"); }
  };
  if (!open) return <button type="button" className="text-[12px] font-semibold underline" style={{ color: "var(--sos-primary)" }} onClick={() => setOpen(true)}>App asks for a client ID and secret?</button>;
  return (
    <div className="rounded-[14px] border p-3 space-y-2" style={{ borderColor: "var(--sos-border)" }}>
      <p className="text-[12px] font-semibold">Client ID and secret{provider === "gemini" ? " for Gemini" : ""}</p>
      {!creds ? (
        <div className="flex flex-wrap items-end gap-2">
          <label className="grow min-w-0 text-[11px] font-medium">Redirect URI from {providerName(provider)}
            <input value={uri} onChange={(e) => setUri(e.target.value)} placeholder="https://…" spellCheck={false} autoComplete="off" className="block w-full mt-1 rounded-xl px-3 min-h-10 border font-mono text-[12px]" style={secondary} />
          </label>
          <button type="button" className={BUTTON} style={primary} disabled={busy || !valid} onClick={() => void create()}>{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />} Create credentials</button>
        </div>
      ) : (
        <div className="space-y-2">
          {([["Client ID", creds.client_id], ["Client secret", creds.client_secret]] as const).map(([label, v]) => (
            <div key={label} className="flex flex-wrap items-end gap-2">
              <label className="grow min-w-0 text-[11px] font-medium">{label}
                <input value={v} readOnly onFocus={(e) => e.currentTarget.select()} className="block w-full mt-1 rounded-xl px-3 min-h-10 border font-mono text-[12px]" style={secondary} />
              </label>
              <button type="button" className={BUTTON} style={secondary} onClick={() => void copy(v, label)}><Copy className="w-3.5 h-3.5" /> Copy</button>
            </div>
          ))}
          <p className="text-[11px]" style={quiet}>Paste both into {providerName(provider)} and press Connect. The secret is shown only once; create new credentials if you lose it. Each set works only with the redirect URI you pasted.</p>
          <button type="button" className={BUTTON} style={secondary} onClick={() => { setCreds(null); setUri(""); }}>Done</button>
        </div>
      )}
    </div>
  );
}

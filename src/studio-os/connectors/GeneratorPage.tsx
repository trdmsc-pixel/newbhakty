/** One generator of Prompt Studio: its sign-in, credits, models and address. */
import React, { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { studioApi } from "../api";
import { fmtCredits, useMcpBalances } from "../components/mcpBalance";
import { Btn, Group, Head, KeyForm, Switch, ago, sure, type State, type Toast } from "./parts";
import { hostOf } from "./catalog";

export interface Gen { id: string; name: string; url: string; transport: "streamable_http" | "sse"; auth: "oauth" | "none" | "api_key"; capabilities: string[]; website: string | null; notes: string | null; enabled: boolean; position: number }
export interface Conn { server_id: string; signed_in: boolean; expired: boolean; account: string | null; connected_at: string | null; last_error: string | null; api_key?: { hint: string | null; header: string; set_at: string | null } | null }
export interface Health { id: string; state: "online" | "auth" | "degraded" | "down"; http: number; ms: number; checked_at: string }
export const genState = (g: Gen, c?: Conn): State => (!g.enabled ? "paused" : c?.expired || (c?.last_error && !c.signed_in) ? "fix" : c?.signed_in || g.auth === "none" ? "on" : "off");
export const GenForm: React.FC<{ g?: Gen; done: (row: Partial<Gen>) => Promise<void>; cancel: () => void }> = ({ g, done, cancel }) => {
  const [f, setF] = useState({ name: g?.name || "", url: g?.url || "", transport: g?.transport || "streamable_http", auth: g?.auth || "oauth", caps: g?.capabilities.join(", ") || "video, image", website: g?.website || "" }), [bad, setBad] = useState(""), [busy, setBusy] = useState(false);
  const on = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <form className="cn-form" onSubmit={async (e) => { e.preventDefault(); if (!f.name.trim() || !/^https:\/\/\S+$/.test(f.url.trim())) return setBad("Give it a name and its https address"); setBusy(true); try { await done({ name: f.name.trim(), url: f.url.trim(), transport: f.transport as Gen["transport"], auth: f.auth as Gen["auth"], website: /^https:\/\/\S+$/.test(f.website.trim()) ? f.website.trim() : null, capabilities: f.caps.split(",").map((c) => c.trim().toLowerCase()).filter(Boolean).slice(0, 8) }); } catch (x: any) { setBad(x?.message || "That did not save"); } setBusy(false); }}>
      <label>Name<input value={f.name} onChange={on("name")} /></label><label>Address<input value={f.url} onChange={on("url")} placeholder="https://" /></label>
      <label>Makes<input value={f.caps} onChange={on("caps")} placeholder="video, image, audio" /></label><label>Website<input value={f.website} onChange={on("website")} placeholder="https://" /></label>
      <label>Sign-in<select value={f.auth} onChange={on("auth")}><option value="oauth">On its own page</option><option value="api_key">API key</option><option value="none">None</option></select></label>
      <label>Connection<select value={f.transport} onChange={on("transport")}><option value="streamable_http">Streamable HTTP</option><option value="sse">SSE (older)</option></select></label>
      {bad && <p className="cn-bad" role="alert">{bad}</p>}<footer><Btn quiet onClick={cancel}>Cancel</Btn><Btn main type="submit" busy={busy}>Save</Btn></footer>
    </form>
  );
};
export const GeneratorPage: React.FC<{ g: Gen; c?: Conn; health?: Health; put: (g: Gen | null) => void; reload: () => void; check: () => Promise<void>; back: () => void; toast: Toast; signing: boolean; signIn: () => void }> = ({ g, c, health, put, reload, check, back, toast, signing, signIn }) => {
  const state = genState(g, c), [edit, setEdit] = useState(false), [key, setKey] = useState(false), [busy, setBusy] = useState(""), [models, setModels] = useState<number | null>(null);
  const { balances, refresh } = useMcpBalances(c?.signed_in ? [g.id] : []), credit = balances[g.id];
  const count = async () => { const { count: n } = await supabase!.from("studio_mcp_models").select("server_id", { count: "exact", head: true }).eq("server_id", g.id).eq("enabled", true); setModels(n ?? 0); };
  useEffect(() => { void count(); }, [g.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (row: Partial<Gen>) => { const { data, error } = await supabase!.from("studio_mcp_servers").update(row).eq("id", g.id).select("*").single(); if (error) throw new Error(error.message.includes("uplicate") ? "Another generator has this address" : "That did not save"); put(data as Gen); };
  const sync = async () => { setBusy("sync"); try { const r = await studioApi<{ found: number; added: number; priced: number }>("/api/studio-os/mcp-models/sync", { body: { server_id: g.id } }); await count(); toast(r.found ? `${r.found} models read, ${r.added} new` : `${g.name} does not list its models. Ask Claude to add them`, r.found ? "success" : "warn"); } catch (e: any) { toast(e?.message || "The models could not be read", "warn"); } setBusy(""); };
  const copy = (t: string, ok: string) => navigator.clipboard.writeText(t).then(() => toast(ok, "success"), () => toast("Copying is blocked here", "warn"));
  return (
    <div className="cn">
      <Head name={g.name} about={g.capabilities.length ? `Makes ${g.capabilities.join(", ")} in Prompt Studio` : "For Prompt Studio"} state={state} back={back} said={state === "on" ? c?.account || (c?.api_key ? `Key ending ${c.api_key.hint || ""}` : undefined) : undefined}>
        {g.auth !== "none" && (g.auth === "api_key" ? <Btn main={!c?.signed_in} onClick={() => setKey(!key)}>{c?.api_key ? "Replace key" : "Add API key"}</Btn> : <Btn main={!c?.signed_in} busy={signing} disabled={!g.enabled} onClick={signIn}>{signing ? "Waiting for the sign-in" : c?.signed_in ? "Switch account" : c?.expired ? "Connect again" : "Connect"}</Btn>)}
        {g.auth === "oauth" && <Btn onClick={() => setKey(!key)}>{c?.api_key ? "Replace key" : "Use an API key"}</Btn>}
        {g.website && <a className="cn-btn" data-quiet href={g.website} target="_blank" rel="noopener noreferrer">Website <ExternalLink aria-hidden /></a>}
      </Head>
      {(c?.last_error || c?.expired) && !c?.signed_in && <p className="cn-warn" role="status">{c.expired ? "The sign-in ran out. Connect it again" : c.last_error}</p>}
      {key && <Group title="API key" note="Used when you are not signed in on its own page"><KeyForm name={g.name} cancel={() => setKey(false)} save={async (k, header) => { const r = await studioApi<{ verified: boolean | null; note: string | null }>("/api/studio-os/mcp-auth/api-key", { body: { server_id: g.id, key: k, header } }); reload(); void refresh(g.id); if (r.verified === false) return `Saved, but ${g.name} refused it. Try another way of sending it`; setKey(false); toast(r.note || "Key saved", "success"); }} />
        {c?.api_key && <footer className="cn-end"><Btn danger onClick={async () => { if (await sure(`Remove the ${g.name} key?`, "Prompt Studio can no longer use it.", "Remove key")) { await studioApi("/api/studio-os/mcp-auth/api-key", { body: { server_id: g.id, remove: true } }).catch(() => {}); reload(); setKey(false); } }}>Remove key</Btn></footer>}</Group>}
      <Group title="In Prompt Studio">
        <dl className="cn-facts">
          <div><dt>Credits</dt><dd>{!c?.signed_in ? "Connect first" : !credit ? "Reading" : credit.balance != null ? fmtCredits(credit.balance) : "Not told by this service"}</dd></div>
          <div><dt>Models</dt><dd>{models ?? "Reading"}</dd></div>
          <div><dt>Answers</dt><dd>{!health ? "Not checked" : health.state === "down" ? "No answer" : health.state === "degraded" ? `Unexpected reply (${health.http})` : `In ${health.ms} ms, ${ago(health.checked_at)}`}</dd></div>
        </dl>
        <footer className="cn-end"><Btn busy={busy === "sync"} disabled={!c?.signed_in} onClick={sync}>Read models again</Btn>{c?.signed_in && <Btn onClick={() => refresh(g.id)}>Refresh credits</Btn>}<Btn busy={busy === "check"} onClick={async () => { setBusy("check"); await check(); setBusy(""); }}>Check now</Btn></footer>
      </Group>
      <Group title="Connection">
        <Switch on={g.enabled} set={(enabled) => void save({ enabled }).catch((e) => toast(e.message, "warn"))} label="In use" note="Off hides it in Prompt Studio and keeps the sign-in" />
        {edit ? <GenForm g={g} cancel={() => setEdit(false)} done={async (r) => { await save(r); setEdit(false); void check(); toast("Saved", "success"); }} /> : <p className="cn-line"><span>Address</span><code>{g.url}</code></p>}
        <footer className="cn-end">
          {!edit && <Btn onClick={() => setEdit(true)}>Edit</Btn>}<Btn onClick={() => copy(g.url, "Address copied")}>Copy address</Btn>
          <Btn onClick={() => copy(JSON.stringify({ mcpServers: { [g.name.toLowerCase().replace(/\W+/g, "-")]: { type: g.transport === "sse" ? "sse" : "streamableHttp", url: g.url } } }, null, 2), "Setup copied")}>Copy setup</Btn>
          {c?.signed_in && (c.account || !c.api_key) && <Btn onClick={async () => { if (await sure(`Disconnect ${g.name}?`, "Prompt Studio stops using that account.", "Disconnect")) { await studioApi("/api/studio-os/mcp-auth/disconnect", { body: { server_id: g.id } }).catch(() => {}); reload(); } }}>Disconnect</Btn>}
          <Btn danger onClick={async () => { if (!(await sure(`Remove ${g.name}?`, `It goes from Prompt Studio. ${hostOf(g.url)} keeps your account.`, "Remove"))) return; const { error } = await supabase!.from("studio_mcp_servers").delete().eq("id", g.id); if (error) return toast("It could not be removed", "warn"); put(null); back(); }}>Remove</Btn>
        </footer>
      </Group>
    </div>
  );
};

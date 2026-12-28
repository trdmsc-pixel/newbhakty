/** One connected service: ask it something, see its tools, decide what the AIs may use. */
import React, { useMemo, useState } from "react";
import { ChevronDown, ExternalLink, Search } from "lucide-react";
import { studioApi } from "../api";
import { Btn, Group, Head, KeyForm, Switch, sure, type State, type Toast } from "./parts";
import { hostOf, onShelf } from "./catalog";

export interface Tool { name: string; title: string; about: string; reads: boolean; schema: any }
export interface App { id: string; slug: string | null; name: string; url: string; enabled: boolean; signed_in: boolean; own_app?: boolean; way: "oauth" | "key" | "open" | null; account: string | null; tools: Tool[]; ai_tools: string[]; last_error: string | null; connected_at: string | null }
export const appState = (a: App): State => (!a.signed_in ? (a.last_error ? "fix" : "off") : !a.enabled ? "paused" : a.last_error ? "fix" : "on");
const P = "/api/studio-os/connectors";
export const app = (path: string, body: unknown) => studioApi<any>(`${P}${path}`, { body });
/** Opens the service's own sign-in page. The window is opened first, or browsers block it. */
export async function signInApp(id: string): Promise<App> {
  const w = window.open("about:blank", "studio-connector", "width=540,height=760");
  try { const r = await app("/start", { id }); if (r.url) { if (w) w.location.href = r.url; else window.location.href = r.url; } else w?.close(); return r.connector; } catch (e) { w?.close(); throw e; }
}

const Field: React.FC<{ name: string; s: any; must: boolean; value: any; set: (v: any) => void }> = ({ name, s, must, value, set }) => {
  const kind = Array.isArray(s?.type) ? s.type.find((x: string) => x !== "null") : s?.type, label = <span className="cn-name">{s?.title || name.replace(/[_-]+/g, " ")}{must && <em>needed</em>}</span>;
  if (kind === "boolean") return <label className="cn-check"><input type="checkbox" checked={value === true} onChange={(e) => set(e.target.checked)} />{label}</label>;
  if (Array.isArray(s?.enum)) return <label>{label}<select value={value ?? ""} onChange={(e) => set(e.target.value || undefined)}><option value="">Not set</option>{s.enum.map((x: any) => <option key={String(x)}>{String(x)}</option>)}</select></label>;
  const num = kind === "number" || kind === "integer", raw = kind === "object" || kind === "array" || !kind;
  return <label>{label}{raw || (s?.maxLength || 0) > 300 ? <textarea rows={3} value={value ?? ""} placeholder={kind === "array" ? '["one", "two"]' : raw ? "{ }" : ""} onChange={(e) => set(e.target.value || undefined)} /> : <input type={num ? "number" : "text"} step="any" value={value ?? ""} onChange={(e) => set(e.target.value || undefined)} />}{s?.description && <small>{String(s.description).slice(0, 200)}</small>}</label>;
};
/** Turns what was typed into what the service expects. */
function inputs(schema: any, v: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, x] of Object.entries(v)) {
    if (x === undefined || x === "") continue;
    const t = [schema?.properties?.[k]?.type].flat().find((y: string) => y !== "null");
    out[k] = t === "number" || t === "integer" ? Number(x) : typeof x === "string" && (t === "object" || t === "array" || !t) ? (() => { try { return JSON.parse(x); } catch { if (t) throw new Error(`“${k}” is not written as a list or object`); return x; } })() : x;
  }
  return out;
}
const UseTool: React.FC<{ a: App; t: Tool; start?: Record<string, any> }> = ({ a, t, start }) => {
  const props = Object.entries((t.schema?.properties || {}) as Record<string, any>), need: string[] = t.schema?.required || [];
  const [v, setV] = useState<Record<string, any>>(() => Object.fromEntries(Object.entries(start || {}).map(([k, x]) => [k, typeof x === "object" ? JSON.stringify(x) : x]))), [busy, setBusy] = useState(false), [out, setOut] = useState<{ text: string; failed: boolean } | null>(null);
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); setOut(null);
    try {
      const args = inputs(t.schema, v);
      if (!t.reads && !(await sure(`Run ${t.title}?`, `This can change something in your ${a.name} account.`, "Run"))) return;
      setBusy(true); setOut(await app("/use", { id: a.id, tool: t.name, args }));
    } catch (x: any) { setOut({ text: x?.message || "That did not work", failed: true }); } finally { setBusy(false); }
  };
  return (
    <form className="cn-form" onSubmit={go}>
      {props.map(([k, s]) => <Field key={k} name={k} s={s} must={need.includes(k)} value={v[k]} set={(x) => setV((o) => ({ ...o, [k]: x }))} />)}
      <footer><Btn main={!t.reads} type="submit" busy={busy} disabled={need.some((k) => v[k] === undefined && t.schema?.properties?.[k]?.type !== "boolean")}>{t.reads ? "Look" : "Run"}</Btn></footer>
      {out && <pre className={out.failed ? "cn-out cn-bad" : "cn-out"} role="status">{out.text || "Done, nothing to show"}</pre>}
    </form>
  );
};
const ToolRow: React.FC<{ a: App; t: Tool; open: boolean; flip: () => void; ai: (on: boolean) => void; start?: Record<string, any> }> = ({ a, t, open, flip, ai, start }) => (
  <li className="cn-tool" data-open={open || undefined}>
    <div><button type="button" aria-expanded={open} onClick={flip}><span><b>{t.title}</b><small>{t.reads ? "Reads" : "Can change things"}</small></span><ChevronDown aria-hidden /></button>
      <button type="button" role="switch" aria-checked={a.ai_tools.includes(t.name)} aria-label={`AIs may use ${t.title}`} className="cn-mini" onClick={() => ai(!a.ai_tools.includes(t.name))}><i aria-hidden /></button></div>
    {open && <div className="cn-tool-in">{t.about && <p>{t.about}</p>}<UseTool key={JSON.stringify(start || 0)} a={a} t={t} start={start} /></div>}
  </li>
);

/** For a service that only lets in apps the owner registered there. */
const OwnApp: React.FC<{ a: App; address: string; steps?: string[]; at?: string; save: (client: string, secret: string) => Promise<void>; toast: Toast }> = ({ a, address, steps, at, save, toast }) => {
  const [client, setClient] = useState(""), [secret, setSecret] = useState(""), [busy, setBusy] = useState(false), [bad, setBad] = useState("");
  return (
    <form className="cn-form" autoComplete="off" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setBad(""); try { await save(client.trim(), secret.trim()); setClient(""); setSecret(""); } catch (x: any) { setBad(x?.message || "That did not save"); } setBusy(false); }}>
      {steps && <ol className="cn-steps cn-wide">{steps.map((s) => <li key={s}>{s}</li>)}</ol>}
      {at && <p className="cn-note"><a className="cn-btn" href={at} target="_blank" rel="noopener noreferrer">Open {a.name} Developer Portal <ExternalLink aria-hidden /></a></p>}
      <div className="cn-line cn-wide"><span>Return address</span><code>{address}</code><Btn onClick={() => void navigator.clipboard.writeText(address).then(() => toast("Copied", "success"), () => toast("Select it and copy it by hand", "warn"))}>Copy</Btn></div>
      <label>Client ID<input value={client} onChange={(e) => setClient(e.target.value)} autoComplete="off" spellCheck={false} maxLength={500} /></label>
      <label>Client secret<input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="new-password" maxLength={500} /></label>
      {bad && <p className="cn-bad" role="alert">{bad}</p>}
      <footer><Btn main type="submit" busy={busy} disabled={client.trim().length < 4 || (Boolean(steps) && !secret.trim())}>Save</Btn></footer>
    </form>
  );
};

export const AppPage: React.FC<{ a: App; address: string; put: (a: App | null) => void; back: () => void; toast: Toast; signing: boolean; signIn: () => void }> = ({ a, address, put, back, toast, signing, signIn }) => {
  const shelf = onShelf(a.url), state = appState(a), [key, setKey] = useState(Boolean(shelf?.key) && !a.signed_in), [own, setOwn] = useState(Boolean(shelf?.app) && !a.own_app && !a.signed_in), [busy, setBusy] = useState(""), [find, setFind] = useState(""), [open, setOpen] = useState<string | null>(null), [fill, setFill] = useState<Record<string, any> | undefined>();
  const [q, setQ] = useState(""), [said, setSaid] = useState<{ answer: string; used: string[]; next?: { tool: string; title: string; args: Record<string, unknown> } } | null>(null), [bad, setBad] = useState("");
  const run = async (what: string, f: () => Promise<any>, ok?: string) => { setBusy(what); try { const r = await f(); if (r?.connector) put(r.connector); if (ok) toast(ok, "success"); } catch (e: any) { toast(e?.message || "That did not work", "warn"); } setBusy(""); };
  const tools = useMemo(() => a.tools.filter((t) => `${t.title} ${t.name} ${t.about}`.toLowerCase().includes(find.trim().toLowerCase())), [a.tools, find]), reading = a.tools.filter((t) => t.reads).map((t) => t.name), changing = a.tools.filter((t) => !t.reads).map((t) => t.name), allChanging = changing.length > 0 && changing.every((n) => a.ai_tools.includes(n)), allReading = reading.length > 0 && reading.every((n) => a.ai_tools.includes(n));
  const allow = (ai_tools: string[]) => { put({ ...a, ai_tools }); void app("/change", { id: a.id, ai_tools }).then((r) => put(r.connector), (e) => { put(a); toast(e?.message || "That did not save", "warn"); }); };
  const askIt = async (e: React.FormEvent) => { e.preventDefault(); setBusy("ask"); setBad(""); setSaid(null); try { setSaid(await app("/ask", { id: a.id, question: q.trim() })); } catch (x: any) { setBad(x?.message || "No answer came back"); } setBusy(""); };
  return (
    <div className="cn">
      <Head name={a.name} about={shelf?.about || hostOf(a.url)} state={state} back={back} said={state === "on" && a.account ? a.account : undefined}>
        {!a.signed_in || a.last_error ? <Btn main busy={signing} disabled={Boolean(shelf?.app) && !a.own_app} onClick={signIn}>{signing ? "Waiting for the sign-in" : a.connected_at ? "Connect again" : "Connect"}</Btn> : null}
        {!a.signed_in && !shelf?.app && <Btn onClick={() => setKey(!key)}>Use an API key</Btn>}
        {!a.signed_in && <Btn aria-expanded={own} onClick={() => setOwn(!own)}>{a.own_app ? "Change app ID and secret" : "Use your own app"}</Btn>}
        {a.signed_in && <Btn busy={busy === "learn"} onClick={() => run("learn", () => app("/refresh", { id: a.id }), "Tools are up to date")}>Refresh tools</Btn>}
        {shelf?.site && <a className="cn-btn" data-quiet href={shelf.site} target="_blank" rel="noopener noreferrer">Website <ExternalLink aria-hidden /></a>}
      </Head>
      {a.last_error && <p className="cn-warn" role="status">{a.last_error}</p>}
      {key && !a.signed_in && <Group title="API key"><KeyForm name={a.name} hint={shelf?.key} save={async (k, header) => { const r = await app("/key", { id: a.id, key: k, header }); put(r.connector); setKey(false); toast(`${a.name} is connected`, "success"); }} /></Group>}
      {own && !a.signed_in && <Group title={`Your ${a.name} app`} note={shelf?.app ? `${a.name} only lets in apps you registered there. You do this once` : "For a service that asks you to register an app first"}><OwnApp a={a} address={address} steps={shelf?.app?.steps} at={shelf?.app?.at} toast={toast} save={async (client, secret) => { const r = await app("/app", { id: a.id, client, secret }); put(r.connector); setOwn(false); toast("Saved. Now press Connect", "success"); }} /></Group>}
      {a.signed_in && <>
        <Group title={`Ask ${a.name}`} note="The studio's AI reads for you. Anything that would change something waits for your press">
          <form className="cn-ask" onSubmit={askIt}><input aria-label={`Ask ${a.name}`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="What do you want to know" /><Btn main type="submit" busy={busy === "ask"} disabled={q.trim().length < 2 || !a.enabled}>Ask</Btn></form>
          {bad && <p className="cn-bad" role="alert">{bad}</p>}
          {said && <div className="cn-answer" role="status"><p>{said.answer}</p>{said.used.length > 0 && <small>Looked with {said.used.join(", ")}</small>}{said.next && <Btn main onClick={() => { setFind(""); setFill(said.next!.args); setOpen(said.next!.tool); setTimeout(() => document.querySelector(".cn-tool[data-open]")?.scrollIntoView({ block: "center" }), 60); }}>Review {said.next.title}</Btn>}</div>}
        </Group>
        <Group title="Tools" right={<span className="cn-count">{a.tools.length}</span>} note="The switch lets Claude, Nova and Muse use a tool through Studio OS. You can always use every tool here yourself">
          {reading.length > 0 && <Switch on={allReading} set={(on) => allow(on ? [...new Set([...a.ai_tools, ...reading])] : a.ai_tools.filter((n) => !reading.includes(n)))} label="AIs may use every reading tool" note={`${reading.length} ${reading.length === 1 ? "tool" : "tools"} that only ${reading.length === 1 ? "looks" : "look"}`} />}
          {changing.length > 0 && <Switch on={allChanging} set={(on) => allow(on ? [...new Set([...a.ai_tools, ...changing])] : a.ai_tools.filter((n) => !changing.includes(n)))} label="AIs may also change things there" note={`${changing.length} ${changing.length === 1 ? "tool" : "tools"} that can add, edit, send or delete. Used without asking you again`} />}
          {a.tools.length > 8 && <label className="cn-find"><Search aria-hidden /><input aria-label="Find a tool" placeholder="Find a tool" value={find} onChange={(e) => setFind(e.target.value)} /></label>}
          <ul className="cn-tools">{tools.map((t) => <ToolRow key={t.name} a={a} t={t} open={open === t.name} start={open === t.name ? fill : undefined} flip={() => { setFill(undefined); setOpen(open === t.name ? null : t.name); }} ai={(on) => allow(on ? [...a.ai_tools, t.name] : a.ai_tools.filter((n) => n !== t.name))} />)}</ul>
          {!tools.length && <p className="cn-note">{a.tools.length ? "No tool matches" : "This service lists no tools"}</p>}
        </Group>
      </>}
      <Group title="Connection">
        {a.signed_in && <Switch on={a.enabled} set={(enabled) => run("on", () => app("/change", { id: a.id, enabled }))} label="In use" note="Off keeps the sign-in but nobody can use it" />}
        <p className="cn-line"><span>Address</span><code>{a.url}</code></p>
        <footer className="cn-end">
          {a.signed_in && <Btn onClick={async () => { if (await sure(`Disconnect ${a.name}?`, "Studio OS forgets the sign-in. Nothing in that account changes.", "Disconnect")) void run("out", () => app("/disconnect", { id: a.id }), `${a.name} is disconnected`); }}>Disconnect</Btn>}
          <Btn danger onClick={async () => { if (await sure(`Remove ${a.name}?`, "The connector and its sign-in go away here. You can add it again any time.", "Remove")) { await run("gone", () => app("/remove", { id: a.id }), `${a.name} is removed`); put(null); back(); } }}>Remove</Btn>
        </footer>
      </Group>
    </div>
  );
};

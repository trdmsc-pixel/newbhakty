import React, { useEffect, useState } from "react";
import { Check, Copy, Link2, Plus, Undo2 } from "lucide-react";
import { adminAuthHeaders } from "../../lib/adminAuth";
import { askConfirm } from "../../components/ConfirmDialog";
import { Loading } from "../ui/SafeArea";
import { Tabs } from "../ui/Tabs";
import "./aiControl.css";

type Change = { id: string; by: string; at: string; title: string; undone: string | null; count: number; changes: { what: string; before: string; after: string }[] };
type State = { links: { id: string; label: string; token_hint: string; last_used_at: string | null; created_at: string }[]; tools: { name: string; about: string; edits: boolean }[]; changes: Change[] };

const HOW = [
  { id: "claude", label: "Claude", steps: ["Open Claude → Settings → Connectors.", "Choose “Add custom connector”.", "Name it “Website”, paste the link and add it.", "In the connector’s settings, allow its tools."] },
  { id: "chatgpt", label: "ChatGPT", steps: ["Open ChatGPT → Settings → Apps & Connectors → Advanced and turn on Developer mode.", "Create a connector, paste the link and choose “No authentication”.", "Turn it on in a new chat."] },
  { id: "other", label: "Other AI", steps: ["Add a remote MCP server (Streamable HTTP).", "Paste the link as its address. No key or sign-in is needed."] },
];
const ago = (v: string | null) => {
  if (!v) return "not used yet";
  const m = Math.round((Date.now() - Date.parse(v)) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(v).toLocaleDateString();
};

/** Lets an AI run the website: private links, what they can do, and every change they made. */
export function AiControl({ onChanged }: { onChanged: () => void }) {
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState("");
  const [name, setName] = useState("Claude");
  const [fresh, setFresh] = useState<{ label: string; url: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState("");
  const [how, setHow] = useState("claude");

  const ask = async (path = "", method = "GET", body?: object) => {
    const r = await fetch("/api/admin/website-mcp" + path, { method, headers: { ...(await adminAuthHeaders()), "Content-Type": "application/json" }, body: body && JSON.stringify(body), cache: "no-store" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "That did not work. Try again.");
    return j;
  };
  const load = () => ask().then((s) => { setState(s); setError(""); }).catch((e) => setError(e.message));
  useEffect(() => {
    void load();
    const again = () => { if (document.visibilityState === "visible") void load(); };
    const timer = window.setInterval(again, 20000);
    window.addEventListener("focus", again);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", again); };
  }, []);
  const run = async (key: string, work: () => Promise<unknown>) => {
    setBusy(key); setError("");
    try { await work(); await load(); } catch (e: any) { setError(e.message); }
    setBusy("");
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(fresh!.url); setCopied(true); window.setTimeout(() => setCopied(false), 1800); }
    catch { setError("Copy is blocked here. Select the link and copy it."); }
  };

  if (!state) return error ? <div role="alert" className="a-publish-warning">{error} <button type="button" onClick={() => void load()}>Try again</button></div> : <Loading label="Loading AI connections" />;
  return (
    <div className="a-ai">
      {error && <div role="alert" className="a-publish-warning">{error}</div>}
      <section className="a-publish-panel" aria-labelledby="ai-links">
        <h2 id="ai-links">Connect an AI</h2>
        <p>Give an AI full control of this website: text, films, media, design, SEO, campaigns and leads. Its changes go live at once and can be undone here.</p>
        <form className="a-ai-new" onSubmit={(e) => { e.preventDefault(); void run("new", async () => { setFresh(await ask("", "POST", { label: name })); }); }}>
          <label>Name <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="Claude" /></label>
          <button type="submit" className="a-publish-primary" disabled={Boolean(busy) || !name.trim()}><Plus size={16} /> {busy === "new" ? "Making…" : "Make a link"}</button>
        </form>
        {fresh && <div className="a-ai-fresh" role="status">
          <b>Link for {fresh.label}</b><span>Shown once. Treat it like a password: whoever has it can change the website.</span>
          <div><input readOnly value={fresh.url} aria-label="Private link" onFocus={(e) => e.currentTarget.select()} /><button type="button" className="a-publish-secondary" onClick={() => void copy()}>{copied ? <Check size={16} /> : <Copy size={16} />} {copied ? "Copied" : "Copy"}</button></div>
        </div>}
        {state.links.length > 0 && <ul className="a-ai-links">{state.links.map((l) => <li key={l.id}>
          <Link2 size={16} aria-hidden="true" /><span><b>{l.label}</b><small>Ends in {l.token_hint} · {ago(l.last_used_at)}</small></span>
          <button type="button" className="a-publish-secondary" disabled={Boolean(busy)} onClick={async () => { if (await askConfirm(`Turn off the link for ${l.label}? It stops working at once.`)) void run(l.id, () => ask("/" + l.id, "DELETE")); }}>Turn off</button>
        </li>)}</ul>}
        <Tabs label="How to connect" value={how} onChange={setHow} options={HOW.map(({ id, label }) => ({ id, label }))} />
        <ol className="a-ai-steps">{HOW.find((h) => h.id === how)!.steps.map((s) => <li key={s}>{s}</li>)}</ol>
      </section>
      <section className="a-publish-panel" aria-labelledby="ai-changes">
        <h2 id="ai-changes">Changes by AI</h2>
        {!state.changes.length ? <p>Nothing yet. Each change shows here with its old and new value.</p> : <ul className="a-ai-changes">{state.changes.map((c) => <li key={c.id} data-undone={c.undone ? "" : undefined}>
          <div><b>{c.title || "Change"}</b><small>{c.by} · {ago(c.at)}{c.undone ? " · undone" : ""}</small>
            {c.changes.slice(0, 3).map((x, i) => <p key={i}>{x.what}{(x.before || x.after) && <>: <s>{x.before}</s> {x.after}</>}</p>)}
            {c.count > 3 && <p>and {c.count - 3} more</p>}</div>
          {!c.undone && <button type="button" className="a-publish-secondary" disabled={Boolean(busy)} onClick={() => void run(c.id, async () => { await ask("/undo/" + c.id, "POST"); onChanged(); })}><Undo2 size={15} /> {busy === c.id ? "Undoing…" : "Undo"}</button>}
        </li>)}</ul>}
      </section>
      <details className="a-publish-panel a-ai-tools"><summary>What an AI can do ({state.tools.length} tools)</summary>
        <ul>{state.tools.map((t) => <li key={t.name}><b>{t.name.replace("website_", "").replace(/_/g, " ")}</b>{t.edits && <i>changes the site</i>}<p>{t.about}</p></li>)}</ul>
      </details>
    </div>
  );
}

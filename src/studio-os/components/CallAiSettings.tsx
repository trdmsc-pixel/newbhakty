/** Settings → AI connections → "Call this AI": how each connected AI is woken, with a real test call. */
import React, { useCallback, useEffect, useState } from "react";
import { Copy, Loader2, PhoneCall } from "lucide-react";
import { studioApi } from "../api";
import { useStudioOS } from "../StudioOSContext";
import { AI_SOURCES } from "./PromptRevisions";
import { AI_BASE, type AiOption } from "./useAiFix";
import "./CallAi.css";

const when = (d: string | null) => (d ? new Date(d).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "never");
const STATE: Record<AiOption["state"], string> = { ready: "Ready to call", away: "Your Mac is off or asleep", setup: "Needs set-up", blocked: "Not available" };
const Link: React.FC<{ href: string; children: React.ReactNode }> = ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer" className="font-semibold underline" style={{ color: "var(--sos-primary)" }}>{children}</a>;

export const CallAiSettings: React.FC = () => {
  const [ais, setAis] = useState<AiOption[] | null>(null);
  const [task, setTask] = useState("");
  const [error, setError] = useState(false);
  const load = useCallback(async () => {
    try { const r = await studioApi<{ ais: AiOption[]; task: string }>(AI_BASE + "/ais"); setAis(r.ais); setTask(r.task); setError(false); return r.ais; } catch { setError(true); return null; }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const changed = (next: AiOption[]) => { setAis(next); window.dispatchEvent(new Event("sos:ai-wake")); };
  return (
    <div id="call-this-ai" className="space-y-2 scroll-mt-4" data-ai-noclick>
      <h4 className="text-[13px] font-semibold">Call this AI</h4>
      <p className="text-[12px]" style={{ color: "var(--sos-text-2)" }}>Call an AI from the Workspace to fix a prompt, or from Mail to write an email. Nova and Gemini also edit videos in Edit Suite. You approve what it suggests.</p>
      {error && <p className="text-[12px]" role="alert">Could not load this. <button type="button" className="sos-fix-link" onClick={() => void load()}>Try again</button></p>}
      {ais && !ais.some((a) => a.key === "gemini") && <div className="sos-wake" style={{ ["--ai" as any]: AI_SOURCES.gemini.ring }}><p className="text-[13.5px] font-semibold">Gemini</p><ConnectGemini done={false} reload={load} /></div>}
      {ais && !ais.length && <p className="text-[12px]" style={{ color: "var(--sos-text-2)" }}>Connect an AI above first.</p>}
      {ais?.map((a) => <WakeCard key={a.key} a={a} task={task} onChanged={changed} reload={load} />)}
    </div>
  );
};

const WakeCard: React.FC<{ a: AiOption; task: string; onChanged: (n: AiOption[]) => void; reload: () => Promise<AiOption[] | null> }> = ({ a, task, onChanged, reload }) => {
  const { pushToast } = useStudioOS();
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<{ bad?: boolean; text: string } | null>(null);
  const [name, setName] = useState(a.name);
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
    const run = async (what: string, fn: () => Promise<void>) => { if (busy) return; setBusy(what); setMsg(null); try { await fn(); } catch (e: any) { setMsg({ bad: true, text: e?.message || "That didn't work. Try again." }); } finally { setBusy(""); } };
  const save = (what: string, patch: Record<string, unknown>, ok: string) => run(what, async () => {
    const r = await studioApi<{ ais: AiOption[] }>(AI_BASE + "/wake", { method: "PUT", body: { ai_key: a.key, ...patch } });
    onChanged(r.ais);
    setUrl(""); setToken(""); setMsg({ text: ok });
  });
  const copy = async (text: string, ok: string) => { try { await navigator.clipboard.writeText(text); pushToast(ok, "success"); } catch { window.prompt("Copy this text", text); } };
  const test = () => run("test", async () => {
    const from = Date.now();
    const r = await studioApi<{ woken: boolean; message: string }>(AI_BASE + "/wake-test", { body: { ai_key: a.key } });
    setMsg({ text: r.message });
    if (!r.woken) return;
    // It really worked only when the AI itself comes in.
    for (let i = 0; i < 24; i++) {
      await new Promise((ok) => setTimeout(ok, 5000));
      const me = (await reload())?.find((x) => x.key === a.key);
      const came = me?.method === "mac" ? me.last_success_at : me?.last_check_at;
      if (came && new Date(came).getTime() > from - 2000) { setMsg({ text: `${a.name} arrived in Studio OS. It works.` }); return; }
    }
    setMsg({ bad: true, text: a.method === "mac" ? "Your Mac took the call but Gemini did not come in within 2 minutes. Open Terminal, type agy, and check that you are signed in." : `${a.product} took the call but ${a.name} did not come in within 2 minutes. Check that its Studio OS connector is on and allowed to run by itself.` });
  });
  const btn = "sos-fix-btn";
  return (
    <div className="sos-wake" style={{ ["--ai" as any]: (AI_SOURCES[a.provider] || AI_SOURCES.mcp).ring }}>
      <div className="sos-wake-top">
        <div className="flex items-start gap-2.5">
          <span className="sos-fix-dot mt-1.5" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-[13.5px] font-semibold">{a.name}{a.name !== a.product && <span className="font-normal text-[12px]" style={{ color: "var(--sos-text-2)" }}> · {a.product}</span>}</p>
            <p className="text-[12px]" style={{ color: "var(--sos-text-2)" }}>{a.state === "blocked" ? a.reason : STATE[a.state]} · came in: {when(a.last_check_at)}{a.last_success_at ? ` · last good call: ${when(a.last_success_at)}` : ""}</p>
          </div>
        </div>
        <button type="button" className={btn} disabled={!!busy || !a.has_setup || !a.enabled} onClick={test}>{busy === "test" ? <Loader2 className="animate-spin" /> : <PhoneCall />}Test call</button>
        <button type="button" className={btn} disabled={!!busy} aria-pressed={a.enabled} onClick={() => save("enabled", { enabled: !a.enabled }, a.enabled ? "Calling is off." : "Calling is on.")}>{a.enabled ? "Turn off" : "Turn on"}</button>
      </div>
      {a.last_error && <p className="sos-fix-box is-bad">Last problem, {when(a.last_error_at)}: {a.last_error}</p>}
      {msg && <p className={`sos-fix-box ${msg.bad ? "is-bad" : ""}`} role={msg.bad ? "alert" : "status"}>{msg.text}</p>}
      <details open={a.state === "setup" && !a.has_setup}>
        <summary className="cursor-pointer text-[12.5px] font-semibold py-1.5">Set-up and name</summary>
        <div className="grid gap-3 pt-2">
          {a.key === "claude" ? <>
            <ol>
              <li>Open <Link href="https://claude.ai/code/routines">claude.ai/code/routines</Link> in the browser and press New.</li>
              <li><b>Choose a repository first.</b> Paste the instructions (button below).</li>
              <li>Under Trigger choose <b>API</b>. Keep permissions on <b>Auto</b> and the Studio OS connector on.</li>
              <li>Press Create, then copy the Fire URL and the token. The token is shown only once.</li>
              <li>Paste both here and press Save, then Test call.</li>
            </ol>
            <button type="button" className={btn} onClick={() => copy(task, "Instructions copied")}><Copy />Copy instructions</button>
            <form className="sos-wake-grid" autoComplete="off" onSubmit={(e) => { e.preventDefault(); void save("claude", { fire_url: url, fire_token: token }, "Saved. Now press Test call."); }}>
              <label className="text-[12px] font-semibold">Fire URL<input className="sos-fix-field mt-1" value={url} onChange={(e) => setUrl(e.target.value)} placeholder={a.method === "routine" ? "Saved. Paste a new one to replace it" : "https://api.anthropic.com/v1/claude_code/routines/…/fire"} inputMode="url" /></label>
              <label className="text-[12px] font-semibold">Token<input className="sos-fix-field mt-1" type="password" autoComplete="new-password" value={token} onChange={(e) => setToken(e.target.value)} placeholder={a.method === "routine" ? "Saved. Never shown again" : "sk-ant-…"} /></label>
              <button type="submit" className={`${btn} is-main`} disabled={!url.trim() || !token.trim() || !!busy}>{busy === "claude" && <Loader2 className="animate-spin" />}Save</button>
            </form>
          </> : <>
            {a.provider === "chatgpt" && <>
              <ol>
                <li>In ChatGPT open Settings, then the Studio OS connector, and press <b>Refresh</b> (or scan the tools again).</li>
                <li>Start a chat with Studio OS on, and send the message from the button below.</li>
                <li>When {a.name} says it is subscribed, come back here and press Test call.</li>
              </ol>
              <button type="button" className={btn} onClick={() => copy(`Subscribe to the Studio OS event "prompt_fix.requested". Every time it arrives, do this: ${task}`, "Message copied")}><Copy />Copy message for {a.name}</button>
            </>}
            {a.key === "gemini" && <ConnectGemini done={a.method === "mac"} reload={reload} />}
          </>}
          <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void save("name", { name: name.trim() }, "Name saved."); }}>
            <label className="text-[12px] font-semibold grow">Name you call it<input className="sos-fix-field mt-1" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} /></label>
            <button type="submit" className={btn} disabled={!!busy || name.trim() === a.name}>Save name</button>
          </form>
        </div>
      </details>
    </div>
  );
};

/** Gemini on the owner's Mac: one line in Terminal connects it and lets Studio OS call it. */
const ConnectGemini: React.FC<{ done: boolean; reload: () => Promise<unknown> }> = ({ done, reload }) => {
  const { pushToast } = useStudioOS();
  const [line, setLine] = useState(""), [busy, setBusy] = useState(false), [bad, setBad] = useState("");
  // Shows by itself when the Mac has connected.
  useEffect(() => { if (!line) return; const t = setInterval(() => void reload(), 4000); return () => clearInterval(t); }, [line, reload]);
  const make = async () => {
    setBusy(true); setBad("");
    try { const r = await studioApi<{ command: string }>("/api/studio-os/gemini-mac", { body: {} }); setLine(r.command); try { await navigator.clipboard.writeText(r.command); pushToast("Line copied", "success"); } catch { /* the button below copies it */ } }
    catch (e: any) { setBad(e?.message || "That didn't work. Try again."); } finally { setBusy(false); }
  };
  return (
    <div className="grid gap-2">
      <p className="text-[12.5px]" style={{ color: "var(--sos-text-2)" }}>Gemini works on your Mac through Google's Antigravity. This connects it with every permission, without a client ID or secret, and lets you call it from Workspace, Mail and Edit Suite. The Mac must be on.</p>
      <ol>
        <li>On your Mac, press the button. It copies one line.</li>
        <li>Open <b>Terminal</b>, paste the line and press Return. Sign in to Google if it asks.</li>
        <li>When it says Done, come back here and press Test call.</li>
      </ol>
      <div><button type="button" className={`sos-fix-btn ${done ? "" : "is-main"}`} disabled={busy} onClick={() => void make()}>{busy && <Loader2 className="animate-spin" />}{done ? "Connect Gemini again" : "Connect Gemini"}</button></div>
      {line && <div className="flex flex-wrap items-end gap-2">
        <label className="text-[12px] font-semibold grow min-w-0">Line for Terminal<input className="sos-fix-field mt-1 font-mono" readOnly value={line} onFocus={(e) => e.currentTarget.select()} /></label>
        <button type="button" className="sos-fix-btn" onClick={async () => { try { await navigator.clipboard.writeText(line); pushToast("Line copied", "success"); } catch { window.prompt("Copy this text", line); } }}><Copy />Copy</button>
        <p className="text-[12px] basis-full" style={{ color: "var(--sos-text-2)" }}>Works once, for 15 minutes. Do not share it.</p>
      </div>}
      {bad && <p className="sos-fix-box is-bad" role="alert">{bad}</p>}
    </div>
  );
};

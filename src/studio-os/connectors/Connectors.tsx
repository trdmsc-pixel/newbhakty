/** Everything Studio OS can reach, in one place: Google, the generators of Prompt Studio, and any service with an MCP address. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, ChevronDown, HardDrive, Mail, Plus, Search } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { studioApi } from "../api";
import { StudioMcpSettings } from "../components/StudioMcpSettings";
import { useCalendar } from "../today/calendar";
import { AppPage, app, appState, signInApp, type App } from "./AppPage";
import { CATS, SHELF, hostOf, onShelf, type Cat, type Shelf } from "./catalog";
import { GeneratorPage, genState, type Conn, type Gen, type Health } from "./GeneratorPage";
import { AccountsPage, CalendarPage, accState, calState, type Acc } from "./GooglePages";
import { Btn, Dot, Tile, type State, type Toast } from "./parts";
import "./connectors.css";

const AIM = "sos-connectors-part";
/** Opens Connectors at one part, from anywhere: "ais", "media", or one connector. */
export const aimConnectors = (part: string) => { try { sessionStorage.setItem(AIM, part); } catch { /* private mode */ } window.dispatchEvent(new CustomEvent("sos:connectors", { detail: part })); };
const aimed = () => { try { const v = sessionStorage.getItem(AIM); sessionStorage.removeItem(AIM); return v; } catch { return null; } };

interface Item { key: string; name: string; about: string; cat: Cat; state: State; said?: string; icon?: React.ReactNode; shelf?: Shelf; words?: string }
const Row: React.FC<{ i: Item; open: () => void; connect?: () => void; busy?: boolean }> = ({ i, open, connect, busy }) => (
  <li className="cn-row"><button type="button" onClick={open}><Tile name={i.name} icon={i.icon} /><span><b>{i.name}</b><small>{i.about}</small></span></button>{i.state === "off" ? <Btn onClick={connect || open} busy={busy} aria-label={`Connect ${i.name}`}>Connect</Btn> : <Dot state={i.state}>{i.said}</Dot>}</li>
);
const AddOwn: React.FC<{ add: (name: string, url: string, media: boolean) => Promise<void>; close: () => void }> = ({ add, close }) => {
  const [name, setName] = useState(""), [url, setUrl] = useState(""), [media, setMedia] = useState(false), [busy, setBusy] = useState(false), [bad, setBad] = useState("");
  return (
    <form className="cn-group cn-form" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setBad(""); try { await add(name.trim(), url.trim(), media); } catch (x: any) { setBad(x?.message || "That did not save"); setBusy(false); } }}>
      <header className="cn-wide"><h3>Add custom connector</h3></header>
      <p className="cn-note cn-wide">Any service with an MCP address works. You find it in the service's help pages, often ending in /mcp</p>
      <label>Name<input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={60} /></label>
      <label>Address<input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" /></label>
      <label className="cn-wide">Use it for<select value={media ? "media" : "app"} onChange={(e) => setMedia(e.target.value === "media")}><option value="app">Studio OS: ask it, use its tools, share it with your AIs</option><option value="media">Prompt Studio: generating images, video or sound</option></select></label>
      {bad && <p className="cn-bad" role="alert">{bad}</p>}
      <footer><Btn quiet onClick={close}>Cancel</Btn><Btn main type="submit" busy={busy} disabled={!name.trim() || !/^https:\/\/\S+\.\S+/.test(url.trim())}>Add and connect</Btn></footer>
    </form>
  );
};

export const Connectors: React.FC<{ toast: Toast }> = ({ toast }) => {
  const cal = useCalendar(), [gmail, setGmail] = useState<Acc[]>([]), [drive, setDrive] = useState<Acc[]>([]), [gens, setGens] = useState<Gen[]>([]), [conns, setConns] = useState<Record<string, Conn>>({}), [apps, setApps] = useState<App[]>([]), [health, setHealth] = useState<Record<string, Health>>({}), [ready, setReady] = useState(false), [address, setAddress] = useState("");
  const [open, setOpen] = useState<string | null>(null), [find, setFind] = useState(""), [cat, setCat] = useState<Cat | "all" | "on">("all"), [adding, setAdding] = useState(false), [ais, setAis] = useState(false), [signing, setSigning] = useState<string | null>(null), watch = useRef(0), top = useRef<HTMLDivElement>(null);

  const loadApps = useCallback(async () => { try { const r = await studioApi<{ connectors: App[]; return_address: string }>("/api/studio-os/connectors"); setApps(r.connectors); setAddress(r.return_address); } catch { /* the page still shows the rest */ } }, []);
  const loadConns = useCallback(async () => { try { const r = await studioApi<{ connections: Conn[] }>("/api/studio-os/mcp-auth/status"); setConns(Object.fromEntries(r.connections.map((c) => [c.server_id, c]))); } catch { /* same */ } }, []);
  const check = useCallback(async () => { try { const r = await studioApi<{ results: Health[] }>("/api/studio-os/mcp-status"); setHealth(Object.fromEntries(r.results.map((x) => [x.id, x]))); } catch { /* not answered */ } }, []);
  useEffect(() => {
    void Promise.all([loadApps(), loadConns(),
      supabase?.from("studio_mcp_servers").select("*").eq("purpose", "generate").order("position").order("created_at").then(({ data }) => setGens((data || []) as Gen[])),
      supabase?.from("studio_gmail_accounts").select("id,email,needs_reconnect").eq("is_active", true).then(({ data }) => setGmail((data || []) as Acc[])),
      studioApi<{ accounts: Acc[] }>("/api/studio-os/drive/accounts").then((r) => setDrive(r.accounts), () => {}),
    ]).finally(() => setReady(true));
    void check();
    const said = new URLSearchParams(window.location.search), c = said.get("calendar");
    if (c) { toast(c === "connected" ? "Google Calendar is connected. The first sync takes a minute" : c === "denied" ? "Google Calendar was not connected" : said.get("detail") || "Google Calendar could not be connected", c === "connected" ? "success" : "warn"); setOpen("gcal"); window.history.replaceState(window.history.state, "", window.location.pathname); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const aim = useCallback((part: string) => { if (part === "ais") { setOpen(null); setAis(true); } else if (part === "media") { setOpen(null); setCat("media"); } else if (part) setOpen(part); }, []);
  useEffect(() => { const p = aimed(); if (p) aim(p); const f = (e: Event) => { aimed(); aim(String((e as CustomEvent).detail)); }; window.addEventListener("sos:connectors", f); return () => window.removeEventListener("sos:connectors", f); }, [aim]);

  // A sign-in happens in its own window. It tells us when it is done; a closed window ends the wait too.
  const stop = useCallback(() => { clearInterval(watch.current); setSigning(null); void loadApps(); void loadConns(); }, [loadApps, loadConns]);
  useEffect(() => {
    const f = (e: MessageEvent) => { if (e.origin !== window.location.origin) return; if (e.data?.type === "studio-connector" || e.data?.type === "studio-mcp-auth") { stop(); toast(e.data.ok ? "Connected" : e.data.error || "The sign-in did not finish", e.data.ok ? "success" : "warn"); } };
    window.addEventListener("message", f); return () => { window.removeEventListener("message", f); clearInterval(watch.current); };
  }, [stop, toast]);
  const wait = (id: string) => { clearInterval(watch.current); let n = 0; setSigning(id); watch.current = window.setInterval(() => { n++; if (n % 3 === 0) { void loadApps(); void loadConns(); } if (n > 90) stop(); }, 2000); };
  useEffect(() => { if (signing && (apps.find((a) => a.id === signing && a.signed_in && !a.last_error) || (conns[signing]?.signed_in && !conns[signing]?.expired && gens.find((g) => g.id === signing) && watchStart.current !== conns[signing]?.connected_at))) { clearInterval(watch.current); setSigning(null); } }, [apps, conns]); // eslint-disable-line react-hooks/exhaustive-deps
  const watchStart = useRef<string | null | undefined>(null);
  const signApp = async (a: App) => { wait(a.id); try { const r = await signInApp(a.id); setApps((l) => l.map((x) => (x.id === r.id ? r : x))); if (r.signed_in && !r.last_error) { stop(); toast(`${r.name} is connected`, "success"); } } catch (e: any) { stop(); toast(e?.message || "The sign-in did not start", "warn"); } };
  const signGen = async (g: Gen) => {
    const w = window.open("about:blank", "studio-mcp-auth", "width=540,height=760"); watchStart.current = conns[g.id]?.connected_at; wait(g.id);
    try { const { url } = await studioApi<{ url: string }>("/api/studio-os/mcp-auth/start", { body: { server_id: g.id } }); if (w) w.location.href = url; else window.location.href = url; } catch (e: any) { w?.close(); stop(); toast(e?.message || "The sign-in did not start", "warn"); }
  };
  const addGen = async (name: string, url: string, website: string | null, caps: string[]) => { const { data, error } = await supabase!.from("studio_mcp_servers").insert({ name, url, website, transport: "streamable_http", auth: "oauth", capabilities: caps, position: gens.length + 1 }).select("*").single(); if (error) throw new Error(/uplicate/.test(error.message) ? "That generator is already in the list" : "It could not be added"); setGens((l) => [...l, data as Gen]); void check(); return data as Gen; };
  const addApp = async (name: string, url: string, slug?: string) => { const { connector } = await studioApi<{ connector: App }>("/api/studio-os/connectors", { body: { name, url, slug } }); setApps((l) => [...l.filter((x) => x.id !== connector.id), connector]); return connector; };
  const take = async (s: Shelf) => { try { if (s.cat === "media") { const g = await addGen(s.name, s.url, s.site, s.slug === "elevenlabs" ? ["audio"] : ["video", "image"]); setOpen(`gen:${g.id}`); void signGen(g); } else { const a = await addApp(s.name, s.url, s.slug); setOpen(`app:${a.id}`); if (!s.key && (!s.app || a.own_app)) void signApp(a); } } catch (e: any) { toast(e?.message || "It could not be added", "warn"); } };

  const items = useMemo<Item[]>(() => {
    const taken = new Set([...gens.map((g) => onShelf(g.url)?.slug), ...apps.map((a) => onShelf(a.url)?.slug)]);
    return [
      { key: "gcal", name: "Google Calendar", about: "Tasks, dates and meetings, both ways", cat: "studio", state: calState(cal), icon: <CalendarDays />, words: "schedule events sync" },
      { key: "gmail", name: "Gmail", about: gmail.length > 1 ? `${gmail.length} accounts` : gmail[0]?.email || "Client mail and smart replies", cat: "studio", state: accState(gmail), icon: <Mail />, words: "email mail" },
      { key: "gdrive", name: "Google Drive", about: drive.length > 1 ? `${drive.length} accounts` : drive[0]?.email || "Files and episode folders", cat: "studio", state: accState(drive), icon: <HardDrive />, words: "files folders" },
      ...gens.map((g): Item => ({ key: `gen:${g.id}`, name: g.name, about: onShelf(g.url)?.about || (g.capabilities.length ? `Makes ${g.capabilities.join(", ")}` : hostOf(g.url)), cat: "media", state: genState(g, conns[g.id]), words: `${g.url} generator mcp` })),
      ...apps.map((a): Item => ({ key: `app:${a.id}`, name: a.name, about: onShelf(a.url)?.about || hostOf(a.url), cat: onShelf(a.url)?.cat || "auto", state: appState(a), words: `${a.url} mcp` })),
      ...SHELF.filter((x) => !taken.has(x.slug)).map((x): Item => ({ key: `shelf:${x.slug}`, name: x.name, about: x.about, cat: x.cat, state: "off", shelf: x })),
    ];
  }, [cal, gmail, drive, gens, conns, apps]);
  const q = find.trim().toLowerCase(), mine = items.filter((i) => i.state !== "off" || i.key.startsWith("app:") || i.key.startsWith("gen:")), hit = items.filter((i) => `${i.name} ${i.about} ${i.words || ""} ${CATS.find((c) => c.id === i.cat)?.label}`.toLowerCase().includes(q));
  const go = (key: string | null) => { setOpen(key); requestAnimationFrame(() => { const y = top.current?.getBoundingClientRect().top ?? 0; if (y < 0) top.current?.scrollIntoView({ block: "start" }); }); };
  const click = (i: Item) => (i.shelf ? void take(i.shelf) : go(i.key));
  const list = (l: Item[]) => <ul className="cn-list">{l.map((i) => <Row key={i.key} i={i} open={() => click(i)} connect={() => { const [k, id] = i.key.split(":"); if (k === "app") { go(i.key); const a = apps.find((x) => x.id === id); if (a && !onShelf(a.url)?.key && (!onShelf(a.url)?.app || a.own_app)) void signApp(a); } else if (k === "gen") { go(i.key); const g = gens.find((x) => x.id === id); if (g?.auth === "oauth") void signGen(g); } else click(i); }} />)}</ul>;

  const page = (() => {
    const back = () => go(null), [k, id] = (open || "").split(":");
    if (k === "gcal") return <CalendarPage c={cal} back={back} toast={toast} />;
    if (k === "gmail") return <AccountsPage kind="gmail" list={gmail} back={back} toast={toast} />;
    if (k === "gdrive") return <AccountsPage kind="drive" list={drive} back={back} toast={toast} />;
    const a = k === "app" && apps.find((x) => x.id === id), g = k === "gen" && gens.find((x) => x.id === id);
    if (a) return <AppPage key={a.id} a={a} address={address} put={(n) => setApps((l) => (n ? l.map((x) => (x.id === a.id ? n : x)) : l.filter((x) => x.id !== a.id)))} back={back} toast={toast} signing={signing === a.id} signIn={() => void signApp(a)} />;
    if (g) return <GeneratorPage key={g.id} g={g} c={conns[g.id]} health={health[g.id]} put={(n) => setGens((l) => (n ? l.map((x) => (x.id === g.id ? n : x)) : l.filter((x) => x.id !== g.id)))} reload={loadConns} check={check} back={back} toast={toast} signing={signing === g.id} signIn={() => void signGen(g)} />;
    return null;
  })();
  return (
    <div ref={top} className="cn-top">
      {page || <div className="cn">
        <header className="cn-bar"><h2>Connectors</h2><Btn main onClick={() => setAdding(!adding)} aria-expanded={adding}><Plus aria-hidden />Add custom connector</Btn></header>
        {adding && <AddOwn close={() => setAdding(false)} add={async (name, url, media) => { if (media) { const g = await addGen(name, url, null, ["video", "image"]); setAdding(false); go(`gen:${g.id}`); void signGen(g); } else { const a = await addApp(name, url); setAdding(false); go(`app:${a.id}`); void signApp(a); } }} />}
        <label className="cn-find"><Search aria-hidden /><input aria-label="Find a connector" placeholder="Find a connector" value={find} onChange={(e) => setFind(e.target.value)} /></label>
        <nav className="cn-cats" aria-label="Kinds of connectors">{[{ id: "all" as const, label: "All" }, { id: "on" as const, label: "Mine" }, ...CATS].map((c) => <button key={c.id} type="button" aria-pressed={cat === c.id && !q} onClick={() => { setFind(""); setCat(c.id); }}>{c.label}</button>)}</nav>
        {q ? (hit.length ? list(hit) : <p className="cn-none">Nothing here is called “{find.trim()}”. Add it with its address, or reach it through Zapier</p>) : <>
          {(cat === "all" || cat === "on") && mine.length > 0 && <section className="cn-sec"><h3>Mine</h3>{list(mine)}</section>}
          {cat === "on" && ready && !mine.length && <p className="cn-none">Nothing is connected yet</p>}
          {cat === "all" && <section className="cn-sec"><h3>Good for the studio</h3>{list(items.filter((i) => !mine.includes(i) && (i.shelf?.pick || i.cat === "studio")))}</section>}
          {cat !== "on" && CATS.filter((c) => cat === "all" || c.id === cat).map((c) => { const l = items.filter((i) => i.cat === c.id && (cat !== "all" || (!mine.includes(i) && !i.shelf?.pick && i.cat !== "studio"))); return l.length > 0 && <section key={c.id} className="cn-sec"><h3>{c.label}</h3>{c.id === "media" && cat === "media" && <p className="cn-note">These run in Prompt Studio, in the Workspace</p>}{list(l)}</section>; })}
        </>}
        <section className="cn-fold" data-open={ais || undefined}>
          <button type="button" aria-expanded={ais} onClick={() => setAis(!ais)}><span><b>AIs that use Studio OS</b><small>Claude, Nova, Muse and others: access, permissions and Call AI</small></span><ChevronDown aria-hidden /></button>
          {ais && <div><StudioMcpSettings /></div>}
        </section>
      </div>}
    </div>
  );
};

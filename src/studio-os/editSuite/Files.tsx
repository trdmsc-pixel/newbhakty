/** The left side of Edit Suite: what is in the episode's Drive folders, and approved shots that can join. */
import React, { useEffect, useRef, useState } from "react";
import { ExternalLink, FileText, Film, HardDrive, Image as ImageIcon, Loader2, Music2, Plus, RotateCw, Trash2, TriangleAlert } from "lucide-react";
import { askConfirm } from "../../components/ConfirmDialog";
import { supabase } from "../../lib/supabase";
import { PreviewImg } from "../../components/PreviewImg";
import { ThemedSelect } from "../../components/ThemedSelect";
import { DrivePickerModal, uploadToDrive, type useDriveAccounts } from "../components/GoogleDrive";
import { clock, send, size, useSaves, type EFile, type Part, type State } from "./data";
import { usePush } from "./DriveSave";
import { Picture, Shelf, ShelfError, useLibrary } from "./Shelf";

type Say = (text: string, kind?: string) => void;
type Accounts = ReturnType<typeof useDriveAccounts>;
const GROUPS: { id: Part; label: string; empty: string }[] = [
  { id: "raw", label: "Raw footage", empty: "No footage yet" },
  { id: "assets", label: "Assets", empty: "Music, logos and shots" },
  { id: "references", label: "References", empty: "Edits whose style to follow" },
];
const Glyph: React.FC<{ f: EFile }> = ({ f }) => (f.mime.startsWith("video/") ? <Film aria-hidden /> : f.mime.startsWith("audio/") ? <Music2 aria-hidden /> : f.mime.startsWith("image/") ? <ImageIcon aria-hidden /> : <FileText aria-hidden />);
const about = (f: EFile) => [f.seconds ? clock(f.seconds) : "", f.width && f.height ? `${f.width} × ${f.height}` : "", size(f.size)].filter(Boolean).join(", ");
interface Shot { id: string; name: string; url: string }

export const FolderSetup: React.FC<{ d: Accounts; path: string[]; busy: string; again?: boolean; onMake: (account: string) => void }> = ({ d, path, busy, again, onMake }) => {
  const a = d.current;
  if (d.accounts === null) return <p className="es-lead"><Loader2 className="animate-spin" aria-label="Loading" /></p>;
  if (!a) return <div className="es-empty"><HardDrive aria-hidden /><b>Google Drive is not connected</b><p>Footage and finished videos live in your Drive</p><button type="button" className="es-btn es-main es-wide" disabled={!d.configured} onClick={() => d.connect()}>Connect Google Drive</button></div>;
  if (a.needs_reconnect) return <div className="es-empty"><HardDrive aria-hidden /><b>Google signed this account out</b><p>{a.email}</p><button type="button" className="es-btn es-main es-wide" onClick={() => d.connect(a.email)}>Connect again</button></div>;
  return (
    <div className="es-empty"><HardDrive aria-hidden /><b>{again ? "The folders are no longer in Drive" : "No folders yet"}</b><p>{path.join(" / ")}</p>
      {d.accounts.length > 1 && <ThemedSelect className="es-select" aria-label="Google account" value={a.id} onChange={(e: any) => d.setAcct(e.target.value)}>{d.accounts.map((x) => <option key={x.id} value={x.id}>{x.email}</option>)}</ThemedSelect>}
      <button type="button" className="es-btn es-main es-wide" disabled={Boolean(busy)} onClick={() => onMake(a.id)}>{busy === "folders" ? <Loader2 className="animate-spin" aria-hidden /> : null}Make folders in Drive</button>
    </div>
  );
};

export const Files: React.FC<{ project: string; episode: number; folder: NonNullable<State["folder"]>; files: EFile[] | null; error: string; load: () => Promise<unknown>; picked: string | null; onPick: (f: EFile) => void; say: Say }> = ({ project, episode, folder, files, error, load, picked, onPick, say }) => {
  const [menu, setMenu] = useState<Part | null>(null), [choose, setChoose] = useState<Part | null>(null), [over, setOver] = useState<Part | null>(null);
  const [ups, setUps] = useState<{ name: string; part: Part; pct: number }[]>([]);
  const [shots, setShots] = useState<Shot[]>([]), [taking, setTaking] = useState("");
  const { lib, error: libError } = useLibrary(project), saved = useSaves(project), drive = usePush(project), [shelf, setShelf] = useState<{ part?: Part; first?: string } | null>(null);
  const joining = (saved.saves || []).filter((s) => s.episode === episode && s.part !== "media" && s.part !== "folder" && s.state !== "saved"), waiting = joining.filter((s) => s.state === "saving").length, was = useRef(0);
  useEffect(() => { if (waiting < was.current) void load(); was.current = waiting; }, [waiting]); // eslint-disable-line react-hooks/exhaustive-deps
  const latest = lib ? [...lib.items].filter((i) => !lib.episodes || i.episode === episode).sort((a, b) => (b.at || "").localeCompare(a.at || "")).slice(0, 6) : [];
  const input = useRef<HTMLInputElement>(null), part = useRef<Part>("raw");
  useEffect(() => { // approved in Workspace, for this episode or for the whole project
    let on = true; setShots([]);
    (async () => {
      if (!supabase) return;
      const { data } = await supabase.from("studio_assets").select("id,name,episodes,approved_version_id").eq("project_id", project).eq("status", "approved").not("approved_version_id", "is", null).is("archived_at", null).order("updated_at", { ascending: false }).limit(200);
      const mine = (data || []).filter((a: any) => !episode || !a.episodes?.length || a.episodes.includes(episode)).slice(0, 60);
      if (!mine.length) return;
      const { data: v } = await supabase.from("studio_asset_versions").select("id,url").in("id", mine.map((a: any) => a.approved_version_id));
      const url = new Map((v || []).map((x: any) => [x.id, x.url]));
      if (on) setShots(mine.flatMap((a: any) => (url.get(a.approved_version_id) ? [{ id: a.id, name: a.name, url: url.get(a.approved_version_id)! }] : [])));
    })().catch(() => { /* the group stays away */ });
    return () => { on = false; };
  }, [project, episode]);
  useEffect(() => { if (!menu) return; const shut = (e: Event) => { if (!(e.target as HTMLElement).closest?.(".es-menu, .es-group > header")) setMenu(null); }, key = (e: KeyboardEvent) => e.key === "Escape" && setMenu(null); document.addEventListener("pointerdown", shut); document.addEventListener("keydown", key); return () => { document.removeEventListener("pointerdown", shut); document.removeEventListener("keydown", key); }; }, [menu]);
  useEffect(() => { if (!ups.length) return; const stay = (e: BeforeUnloadEvent) => e.preventDefault(); window.addEventListener("beforeunload", stay); return () => window.removeEventListener("beforeunload", stay); }, [ups.length]);
  const upload = async (list: FileList | File[], to: Part) => {
    for (const f of Array.from(list)) {
      const set = (pct: number) => setUps((u) => u.map((x) => (x.name === f.name && x.part === to ? { ...x, pct } : x)));
      setUps((u) => [...u.filter((x) => x.name !== f.name || x.part !== to), { name: f.name, part: to, pct: 0 }]);
      try { await uploadToDrive(folder.account_id, folder.parts[to], f, set); await load(); } catch (e: any) { say(`${f.name}: ${e.message}`, "warn"); }
      setUps((u) => u.filter((x) => x.name !== f.name || x.part !== to));
    }
  };
  const [going, setGoing] = useState("");
  const erase = async (f: EFile) => {
    if (going || !(await askConfirm(f.linked
      ? { title: `Remove ${f.name}?`, message: "It leaves this folder only. It was added from Workspace or another place in your Drive, and that original stays.", confirmLabel: "Remove file", cancelLabel: "Keep file", tone: "danger" }
      : { title: `Delete ${f.name}?`, message: "It is deleted from Google Drive too. You can bring it back from the Drive bin for 30 days.", confirmLabel: "Delete file", cancelLabel: "Keep file", tone: "danger" }))) return;
    setGoing(f.id);
    try {
      await send("file-delete", { project_id: project, episode, part: f.folder, file_id: f.id });
      say(f.linked ? `${f.name} was removed from this folder` : `${f.name} was deleted from Drive`, "success");
      await load();
    } catch (e: any) { say(e.message, "warn"); } finally { setGoing(""); }
  };
  const take = async (s: Shot) => { if (taking) return; setTaking(s.id); try { await send("shot", { project_id: project, episode, asset_id: s.id }); say(`${s.name} is now in Assets`, "success"); await load(); } catch (e: any) { say(e.message, "warn"); } finally { setTaking(""); } };
  return (
    <>
      {error && error !== "gone" && <p className="es-warn"><TriangleAlert aria-hidden /><span>{error}</span></p>}
      {GROUPS.map((g) => {
        const list = (files || []).filter((f) => f.folder === g.id), sum = list.reduce((n, f) => n + f.size, 0), busy = ups.filter((u) => u.part === g.id);
        return <section key={g.id} className="es-group" data-over={over === g.id || undefined} onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setOver(g.id); } }} onDragLeave={() => setOver(null)} onDrop={(e) => { e.preventDefault(); setOver(null); void upload(e.dataTransfer.files, g.id); }}>
          <header><h3>{g.label}</h3><span>{sum ? size(sum) : ""}</span><button type="button" className="es-icon" aria-label={`Add to ${g.label}`} aria-expanded={menu === g.id} onClick={() => setMenu(menu === g.id ? null : g.id)}><Plus /></button></header>
          {menu === g.id && <div className="es-menu"><button type="button" onClick={() => { part.current = g.id; setMenu(null); input.current?.click(); }}>Upload from this device</button><button type="button" onClick={() => { setMenu(null); setChoose(g.id); }}>Choose from Drive</button>{lib && lib.items.length > 0 && <button type="button" onClick={() => { setMenu(null); setShelf({ part: g.id }); }}>Choose from Workspace</button>}</div>}
          {list.map((f) => <div key={f.id} className="es-file" data-on={picked === f.id || undefined} data-going={going === f.id || undefined}><button type="button" className="es-open" aria-pressed={picked === f.id} aria-label={`Show ${f.name}`} onClick={() => onPick(f)} />{f.thumb ? <img src={f.thumb} alt="" referrerPolicy="no-referrer" loading="lazy" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} /> : <i><Glyph f={f} /></i>}<span><b>{f.name}</b><small>{about(f)}</small></span><button type="button" className="es-icon es-del" disabled={Boolean(going)} aria-label={`${f.linked ? "Remove" : "Delete"} ${f.name}`} title={f.linked ? "Remove from this folder" : "Delete from Drive"} onClick={() => void erase(f)}>{going === f.id ? <Loader2 className="animate-spin" /> : <Trash2 />}</button></div>)}
          {busy.map((u) => <div key={u.name} className="es-file"><i><Loader2 className="animate-spin" aria-hidden /></i><span><b>{u.name}</b><small role="status">{u.pct}% uploaded</small></span></div>)}
          {joining.filter((s) => s.part === g.id).map((s) => <div key={s.url} className="es-file"><i>{s.state === "failed" ? <TriangleAlert aria-hidden /> : <Loader2 className="animate-spin" aria-hidden />}</i><span><b>{s.name}</b><small role="status">{s.state === "failed" ? s.error : "On its way from Workspace"}</small></span>{s.state === "failed" && <button type="button" className="es-icon" aria-label={`Try ${s.name} again`} onClick={() => void drive.push([s.url!], { part: g.id, episode })}><RotateCw /></button>}</div>)}
          {files === null ? <div className="es-file"><i /><span><small>Loading</small></span></div> : !list.length && !busy.length && <p>{g.empty}</p>}
        </section>;
      })}
      {libError && <ShelfError text={libError} />}
      {lib && lib.items.length > 0 && <section className="es-group"><header><h3>Media from Workspace</h3><span>{lib.items.length}</span></header>
        {latest.length > 0 && <div className="es-shots es-latest">{latest.map((i) => <button key={i.url} type="button" title={i.name} aria-label={`Add ${i.name}`} onClick={() => setShelf({ first: i.url })}><Picture i={i} /><Plus aria-hidden /></button>)}</div>}
        <button type="button" className="es-btn es-wide es-more-media" onClick={() => setShelf({})}>See all media</button></section>}
      {shelf && lib && <Shelf lib={lib} episode={episode} start={shelf.part} first={shelf.first} saves={saved.saves || []} busy={drive.busy} onClose={() => setShelf(null)} onAdd={(urls, part) => drive.push(urls, { part, episode })} />}
      {drive.dialog}
      {shots.length > 0 && <section className="es-group"><header><h3>Approved shots from Workspace</h3><span>{shots.length}</span></header><div className="es-shots">{shots.map((s) => <button key={s.id} type="button" title={`Add ${s.name} to Assets`} aria-label={`Add ${s.name} to Assets`} disabled={Boolean(taking)} data-busy={taking === s.id || undefined} onClick={() => take(s)}><PreviewImg url={s.url} width={240} alt="" className="es-shot" />{taking === s.id ? <Loader2 className="animate-spin" aria-hidden /> : <Plus aria-hidden />}</button>)}</div></section>}
      <a className="es-btn es-wide" href={`https://drive.google.com/drive/folders/${encodeURIComponent(folder.folder_id)}`} target="_blank" rel="noreferrer"><ExternalLink aria-hidden />Open folder in Drive</a>
      <input ref={input} type="file" multiple hidden onChange={(e) => { if (e.target.files?.length) void upload([...e.target.files], part.current); e.target.value = ""; }} />
      {choose && <DrivePickerModal title={`Add to ${GROUPS.find((g) => g.id === choose)!.label}`} onClose={() => setChoose(null)} onPick={async ({ file }) => { const to = choose; setChoose(null); try { await send("add", { project_id: project, episode, part: to, file_id: file.id }); await load(); } catch (e: any) { say(e.message, "warn"); } }} />}
    </>
  );
};

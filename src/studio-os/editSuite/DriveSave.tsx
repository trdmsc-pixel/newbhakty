/** Workspace media to Google Drive: one file, chosen files, or the whole project with a folder for every episode. */
import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ExternalLink, Folder, HardDriveUpload, Loader2, TriangleAlert } from "lucide-react";
import { studioApi } from "../api";
import { useStudioOS } from "../StudioOSContext";
import { ThemedSelect } from "../../components/ThemedSelect";
import { Modal, portalRoot, useDriveAccounts } from "../components/GoogleDrive";
import { BASE, send, setAutoNow, useAuto, useSaves, type Auto, type Library, type Part } from "./data";
import { GROUPS, type Group } from "./groups";
import "./editSuite.css";

const Wait = () => <Loader2 className="animate-spin" aria-hidden />;
const folderLink = (id: string) => `https://drive.google.com/drive/folders/${encodeURIComponent(id)}`;

/** Which Google account the project's folder goes to. Asked once per project, and only when there is a choice. */
const Account: React.FC<{ d: ReturnType<typeof useDriveAccounts> }> = ({ d }) => {
  const a = d.current;
  if (d.accounts === null) return <p className="es-lead"><Wait /></p>;
  if (!a) return <><p className="es-lead">Google Drive is not connected yet</p><button type="button" className="es-btn es-main es-wide" disabled={!d.configured} onClick={() => d.connect()}>Connect Google Drive</button></>;
  if (a.needs_reconnect) return <><p className="es-lead">Google signed {a.email} out</p><button type="button" className="es-btn es-main es-wide" onClick={() => d.connect(a.email)}>Connect again</button></>;
  return d.accounts.length > 1 ? <label className="es-field"><span>Google account</span><ThemedSelect className="es-select es-boxed" aria-label="Google account" value={a.id} onChange={(e: any) => d.setAcct(e.target.value)}>{d.accounts.map((x) => <option key={x.id} value={x.id}>{x.email}</option>)}</ThemedSelect></label> : null;
};
/** At the top of Workspace. While it is on, every new picture and clip of every project goes to its own folder in Drive. */
export const AutoSave: React.FC = () => {
  const { pushToast } = useStudioOS() as any, a = useAuto();
  const [busy, setBusy] = useState(false), [ask, setAsk] = useState(false);
  const set = async (on: boolean, account_id?: string) => {
    setBusy(true);
    try { const r = await send<Auto>("auto", { on, account_id }); setAutoNow(r); setAsk(Boolean(r.needs) && !account_id); if (!r.needs) pushToast(on ? "New files now save to Drive by themselves" : "Auto save is off. New files stay in Studio OS until you push them.", "success"); }
    catch (e: any) { pushToast(e.message, "warn"); } finally { setBusy(false); }
  };
  if (!a) return null;
  const say = a.needs === "connect" ? "Google Drive is not connected" : a.needs === "choose" ? "Choose a Google account" : a.needs === "reconnect" ? "Google signed this Drive account out" : a.on ? "New files save to Google Drive by themselves" : "New files are not saved to Google Drive by themselves";
  return <><button type="button" role="switch" aria-checked={a.on} aria-label="Auto save to Google Drive" title={say} className="es-auto" disabled={busy} onClick={() => (a.on && a.needs ? setAsk(true) : void set(!a.on))}>{a.needs ? <TriangleAlert aria-hidden data-warn /> : <HardDriveUpload aria-hidden />}<span>Auto save</span><i aria-hidden /></button>
    {ask && <Choose title="Auto save to Google Drive" go="Use this account" off={a.on ? () => { setAsk(false); void set(false); } : undefined} busy={busy} onClose={() => setAsk(false)} onGo={(id) => void set(true, id)} />}</>;
};
const Choose: React.FC<{ title?: string; go?: string; off?: () => void; busy: boolean; onGo: (account: string) => void; onClose: () => void }> = ({ title = "Save to Google Drive", go = "Save to Drive", off, busy, onGo, onClose }) => {
  const d = useDriveAccounts(), ok = d.current && !d.current.needs_reconnect;
  return createPortal(<Modal title={title} onClose={onClose}><div className="es es-pair"><Account d={d} />{ok && <button type="button" className="es-btn es-main es-wide" disabled={busy} onClick={() => onGo(d.current!.id)}>{busy && <Wait />}{go}</button>}{off && <button type="button" className="es-quiet" onClick={off}>Turn auto save off</button>}</div></Modal>, portalRoot());
};
/** Sends files on their way. Asks for a Google account first when the project has none. */
export function usePush(project: string, onSent?: () => void) {
  const { pushToast } = useStudioOS() as any, s = useSaves(project, false);
  const [busy, setBusy] = useState(false), [ask, setAsk] = useState<{ urls: string[]; part?: Part; episode?: number } | null>(null);
  const push = async (urls: string[], to: { part?: Part; episode?: number } = {}, account_id?: string): Promise<boolean> => {
    if (busy || !urls.length) return false;
    setBusy(true);
    try { await send("save", { project_id: project, urls, ...to, account_id }); setAsk(null); await s.load(); onSent?.(); return true; }
    catch (e: any) { if (!account_id && e?.status === 409) setAsk({ urls, ...to }); else pushToast(e.message, "warn"); return false; }
    finally { setBusy(false); }
  };
  return { busy, push, dialog: ask && <Choose busy={busy} onClose={() => setAsk(null)} onGo={(a) => void push(ask.urls, { part: ask.part, episode: ask.episode }, a)} /> };
}

/** Beside "Approve to Hub". It finds the folder by itself: project, episode, then Images or Videos. */
export const PushToDrive: React.FC<{ project: string; url: string; className?: string }> = ({ project, url, className = "" }) => {
  const { isOwner } = useStudioOS() as any, { of } = useSaves(project, Boolean(isOwner)), { busy, push, dialog } = usePush(project), s = of.get(url);
  if (!isOwner) return null;
  if (s?.state === "saved" && s.file) return <a className={`es-push ${className}`} href={`https://drive.google.com/file/d/${encodeURIComponent(s.file)}/view`} target="_blank" rel="noreferrer" title="Open it in Google Drive" onClick={(e) => e.stopPropagation()}><Check aria-hidden />In Drive</a>;
  const moving = busy || s?.state === "saving", failed = s?.state === "failed";
  return <><button type="button" className={`es-push ${className}`} disabled={moving} title={failed ? s!.error || undefined : "Save it in the project's folder in Google Drive"} onClick={(e) => { e.stopPropagation(); void push([url]); }}>{moving ? <Wait /> : failed ? <TriangleAlert aria-hidden /> : <HardDriveUpload aria-hidden />}{moving ? "Saving to Drive" : failed ? "Try Drive again" : "Push to Drive"}</button>{dialog}</>;
};

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const SaveProject: React.FC<{ project: string }> = ({ project }) => {
  const [open, setOpen] = useState(false), s = useSaves(project);
  const all = (s.saves || []).filter((x) => x.part === "media" || x.part === "folder"), done = all.filter((x) => x.state === "saved").length;
  return <><button type="button" className="es-btn" onClick={() => setOpen(true)}>{s.moving ? <Wait /> : <HardDriveUpload aria-hidden />}<span>{s.moving ? `Saving to Drive, ${done} of ${all.length}` : "Save project to Drive"}</span></button>{open && <ProjectDialog project={project} onClose={() => setOpen(false)} />}</>;
};
const ProjectDialog: React.FC<{ project: string; onClose: () => void }> = ({ project, onClose }) => {
  const { pushToast } = useStudioOS() as any, d = useDriveAccounts(), s = useSaves(project);
  const [lib, setLib] = useState<Library | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => { studioApi<Library>(`${BASE}/library?project=${project}`).then(setLib, (e) => setError(e.message)); }, [project]);
  const rows = (s.saves || []).filter((x) => x.part === "media" || x.part === "folder"), moving = rows.filter((x) => x.state === "saving").length, failed = rows.filter((x) => x.state === "failed");
  const places = useMemo(() => {
    if (!lib) return [];
    const eps = lib.episodes ? Array.from({ length: lib.episodes }, (_, i) => i + 1) : [], shared = lib.items.some((i) => !i.episode);
    return [...eps.map((e) => ({ name: `Episode ${String(e).padStart(2, "0")}`, items: lib.items.filter((i) => i.episode === e) })), ...(shared ? [{ name: lib.episodes ? "Whole series" : lib.title, items: lib.items.filter((i) => !i.episode) }] : [])];
  }, [lib]);
  const left = lib ? lib.items.filter((i) => s.of.get(i.url)?.state !== "saved").length : 0, fresh = lib ? lib.items.filter((i) => !s.of.has(i.url)).length : 0;
  const ready = d.current && !d.current.needs_reconnect, begun = Boolean(s.folder);
  const go = async () => { setBusy(true); try { await send("save", { project_id: project, account_id: begun ? undefined : d.current?.id }); await s.load(); } catch (e: any) { pushToast(e.message, "warn"); } finally { setBusy(false); } };
  const sum = (items: Library["items"]) => GROUPS.map((g): [Group, number] => [g, items.filter((i) => i.group === g).length]).filter(([, n]) => n).map(([g, n]) => `${n} ${g === "Misc" ? "misc" : n === 1 ? g.toLowerCase().replace(/s$/, "") : g.toLowerCase()}`).join(", ");
  return createPortal(<Modal title="Save project to Google Drive" onClose={onClose}><div className="es es-pair">
    {error ? <p className="es-warn"><TriangleAlert aria-hidden /><span>{error}</span></p> : !lib ? <p className="es-lead"><Wait /></p> : <>
      <p className="es-lead">{lib.client} / {lib.title}. {lib.items.length ? "Pictures go to Images by type, clips go to Videos." : "Nothing is made in this project yet. Its folders can be made now."}</p>
      <ul className="es-places">{places.map((p) => { const saved = p.items.filter((i) => s.of.get(i.url)?.state === "saved").length; return <li key={p.name}><Folder aria-hidden /><span><b>{p.name}</b><small>{sum(p.items) || "No files yet"}</small></span>{p.items.length > 0 && <small className="es-tally">{saved} of {p.items.length}</small>}</li>; })}</ul>
      {!begun && <Account d={d} />}
      {moving > 0 ? <><i className="es-bar" role="progressbar" aria-valuemin={0} aria-valuemax={rows.length} aria-valuenow={rows.length - moving}><b style={{ transform: `scaleX(${(rows.length - moving) / rows.length})` }} /></i><p className="es-lead" role="status">Saving, {rows.length - moving} of {rows.length}. You can close this and the page. It carries on by itself.</p></>
        : failed.length > 0 && <div className="es-warn"><TriangleAlert aria-hidden /><span>{count(failed.length, "file")} could not be saved<br />{[...new Set(failed.map((f) => f.error))].slice(0, 3).join(". ")}</span></div>}
      {(ready || begun) && !moving && <button type="button" className={`es-btn es-wide${!begun || failed.length || fresh ? " es-main" : ""}`} disabled={busy} onClick={go}>{busy && <Wait />}{!begun ? (lib.items.length ? `Create folders and save ${count(lib.items.length, "file")}` : "Create folders") : failed.length ? `Try ${count(left, "file")} again` : fresh ? `Save ${count(fresh, "new file")}` : "Check the folders again"}</button>}
      {s.folder && <a className={`es-btn es-wide${!failed.length && !fresh && !moving ? " es-main es-first" : ""}`} href={folderLink(s.folder)} target="_blank" rel="noreferrer"><ExternalLink aria-hidden />Open project in Drive</a>}
    </>}
  </div></Modal>, portalRoot());
};

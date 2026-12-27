/** Google Drive as a place to work: accounts and places on the left, files on the table, the picked file with its actions on the right. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ChevronRight, Clapperboard, Clock3, Copy, CopyPlus, Download, ExternalLink, FileText, FolderInput, FolderPlus, Globe2, HardDrive, Image as ImageIcon, LayoutGrid, List, Loader2, LogOut, Mail, Maximize2, Music2,
  PackagePlus, Pencil, Play, Plus, RefreshCw, Search, Share2, Star, Trash2, Undo2, Upload, Users, X, type LucideIcon,
} from "lucide-react";
import { studioApi } from "../api";
import { useStudioOS } from "../StudioOSContext";
import { askConfirm, askPrompt } from "../../components/ConfirmDialog";
import { ThemedSelect } from "../../components/ThemedSelect";
import { Avatar, ConnectEmpty, copyText, DeliverDialog, FileGlyph, fmtDate, fmtSize, isFolder, Modal, portalRoot, Reconnect, ShareDialog, uploadToDrive, useDriveAccounts, type Account, type DFile } from "../components/GoogleDrive";
import { ComposeModal } from "../components/ComposeModal";
import type { ComposeStart } from "../components/mailCompose";
import "./drive.css";

type Place = "my" | "recent" | "starred" | "shared" | "trash" | "video" | "image" | "audio" | "document";
const PLACES: { id: Place; label: string; icon: LucideIcon; gap?: boolean }[] = [
  { id: "my", label: "My Drive", icon: HardDrive }, { id: "recent", label: "Recent", icon: Clock3 }, { id: "starred", label: "Starred", icon: Star }, { id: "shared", label: "Shared with me", icon: Users },
  { id: "video", label: "Videos", icon: Clapperboard, gap: true }, { id: "image", label: "Images", icon: ImageIcon }, { id: "audio", label: "Audio", icon: Music2 }, { id: "document", label: "Documents", icon: FileText },
  { id: "trash", label: "Trash", icon: Trash2, gap: true },
];
const KINDS = ["video", "image", "audio", "document"];
type Crumb = { id: string; name: string };
const seconds = (ms?: string) => { const s = Math.round(Number(ms || 0) / 1000); return s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : ""; };
const keep = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
const kept = (k: string, d: string) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
/** Google's thumbnail links end in the size; ask for a sharper one. */
const bigger = (u: string, n: number) => u.replace(/=s\d+(-[\w-]+)?$/, `=s${n}`);

export const DriveScreen: React.FC = () => {
  const { pushToast } = useStudioOS();
  const d = useDriveAccounts();
  useEffect(() => { // Back from Google's consent screen.
    const u = new URL(window.location.href), st = u.searchParams.get("drive");
    if (!st) return;
    const detail = u.searchParams.get("detail") || "";
    pushToast(st === "connected" ? `Google Drive connected: ${detail}` : `Drive did not connect: ${detail || st}`, st === "connected" ? "success" : "warn");
    u.searchParams.delete("drive"); u.searchParams.delete("detail");
    window.history.replaceState(window.history.state, "", u.pathname + (u.search || ""));
    d.load();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (d.accounts === null) return <div className="dv-wait" aria-label="Loading Drive"><Loader2 className="animate-spin" /></div>;
  if (!d.accounts.length || !d.current) return <div className="sos-card p-4"><ConnectEmpty d={d} /></div>;
  return <Desk key={d.current.id} account={d.current} d={d} />;
};

const Desk: React.FC<{ account: Account; d: ReturnType<typeof useDriveAccounts> }> = ({ account, d }) => {
  const { pushToast, currentProjectId } = useStudioOS() as any;
  const [place, setPlace] = useState<Place>("my");
  const [folder, setFolder] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState(() => kept("sos-drive-sort", "name"));
  const [layout, setLayout] = useState(() => kept("sos-drive-layout", "grid"));
  const [files, setFiles] = useState<DFile[]>([]);
  const [crumbs, setCrumbs] = useState<Crumb[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [viewing, setViewing] = useState(false);
  const [uploads, setUploads] = useState<{ id: number; name: string; pct: number; err?: string }[]>([]);
  const [drag, setDrag] = useState(false);
  const [share, setShare] = useState<DFile | null>(null);
  const [deliver, setDeliver] = useState<DFile | null>(null);
  const [moving, setMoving] = useState<DFile[] | null>(null);
  const [mail, setMail] = useState<ComposeStart | null>(null);
  const [about, setAbout] = useState<{ used: number; limit: number; trash: number } | null>(null);
  const input = useRef<HTMLInputElement>(null), turn = useRef(0), uploadId = useRef(0);

  useEffect(() => { const t = setTimeout(() => setQuery(text.trim()), 350); return () => clearTimeout(t); }, [text]);
  useEffect(() => { studioApi<any>("/api/studio-os/drive/about", { body: { account_id: account.id } }).then(setAbout).catch(() => {}); }, [account.id]);
  const list = useCallback(async (more?: string | null) => {
    const mine = ++turn.current;
    setLoading(true); setError("");
    if (!more) setPicked([]);
    try {
      const kind = KINDS.includes(place) && !folder;
      const r = await studioApi<{ files: DFile[]; next: string | null; crumbs: Crumb[] }>("/api/studio-os/drive/list", { body: { account_id: account.id, view: kind ? "my" : place, type: kind ? place : undefined, sort, folder_id: folder, q: query, page_token: more || undefined } });
      if (mine !== turn.current) return;
      setFiles((f) => (more ? [...f, ...r.files] : r.files)); setNext(r.next); if (!more) setCrumbs(r.crumbs);
    } catch (e: any) {
      if (mine !== turn.current) return;
      setError(e.message); if (!more) setFiles([]);
      if (/reconnect|isn't connected/i.test(e.message)) d.load();
    } finally { if (mine === turn.current) setLoading(false); }
  }, [account.id, place, folder, query, sort]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!account.needs_reconnect) void list(); }, [list, account.needs_reconnect]);

  const chosen = files.filter((f) => picked.includes(f.id)), one = chosen.length === 1 ? chosen[0] : null;
  const folders = files.filter(isFolder), rest = files.filter((f) => !isFolder(f));
  const inTrash = place === "trash" && !folder;
  const go = (p: Place) => { setPlace(p); setFolder(null); setText(""); setQuery(""); };
  const open = (f: DFile) => { if (isFolder(f)) { if (inTrash) return; setFolder(f.id); setText(""); setQuery(""); } else { setPicked([f.id]); setViewing(true); } };
  const put = (f: DFile) => setFiles((l) => (l.some((x) => x.id === f.id) ? l.map((x) => (x.id === f.id ? { ...x, ...f } : x)) : [f, ...l]));
  const call = (path: string, body: Record<string, unknown>) => studioApi<any>(`/api/studio-os/drive/${path}`, { body: { account_id: account.id, ...body } });
  const say = (e: any) => pushToast(e?.message || "Google Drive did not answer", "warn");

  const change = async (action: "star" | "unstar" | "move" | "restore" | "trash" | "copy", on: DFile[], to?: Crumb | null) => {
    const ids = on.map((f) => f.id), n = on.length === 1 ? `“${on[0].name}”` : `${on.length} items`;
    if (!ids.length) return;
    const from = new Set(on.map((f) => f.parents?.[0] || "")); // where they came from, for Undo
    const before = files, leaves = action === "trash" || action === "restore" || (action === "move" && (place === "my" || Boolean(folder)) && !query);
    if (leaves) { setFiles((l) => l.filter((x) => !ids.includes(x.id))); setPicked([]); }
    if (action === "star" || action === "unstar") setFiles((l) => l.map((x) => (ids.includes(x.id) ? { ...x, starred: action === "star" } : x)));
    try {
      const r = await call("change", { file_ids: ids, action, folder_id: to?.id });
      if (action === "copy") for (const f of r.files) put(f);
      if (r.failed) { pushToast(`${r.failed} could not be changed`, "warn"); void list(); return; }
      if (action === "trash") pushToast(`${n} moved to trash`, "info", { label: "Undo", onClick: () => { setFiles(before); void call("change", { file_ids: ids, action: "restore" }).catch(say); } });
      else if (action === "move") pushToast(`${n} moved to ${to?.name || "My Drive"}`, "success", from.size === 1 && [...from][0] ? { label: "Undo", onClick: () => { void call("change", { file_ids: ids, action: "move", folder_id: [...from][0] }).then(() => list()).catch(say); } } : undefined);
      else if (action === "restore") pushToast(`${n} restored`, "success");
      else if (action === "copy") pushToast(`${n} copied`, "success");
    } catch (e) { setFiles(before); say(e); }
  };
  const newFolder = async () => { const name = (await askPrompt("Name the folder"))?.trim(); if (name) call("folder", { name, parent_id: folder }).then((r) => put(r.file)).catch(say); };
  const rename = async (f: DFile) => { const name = (await askPrompt("Rename", f.name))?.trim(); if (name && name !== f.name) call("rename", { file_id: f.id, name }).then((r) => put(r.file)).catch(say); };
  const link = async (f: DFile) => pushToast((await copyText(f.webViewLink || "")) ? (f.shared ? "Link copied" : "Link copied. Only people with access can open it") : "Could not copy the link", "success");
  const publicLink = async (f: DFile) => { try { const r = await call("share", { file_id: f.id, mode: "anyone", role: "reader" }); put(r.file); await copyText(r.file.webViewLink || ""); pushToast("Anyone with the link can view. Link copied", "success"); } catch (e) { say(e); } };
  const email = (on: DFile[]) => setMail({ subject: on.length === 1 ? on[0].name : "", body: `\n\n${on.map((f) => `${f.name}: ${f.webViewLink || ""}`).join("\n")}\n` });
  const upload = async (all: File[], into = folder) => {
    if (!all.length) return;
    const rows = all.map((f) => ({ id: ++uploadId.current, name: f.name, pct: 0, f }));
    setUploads((u) => [...u, ...rows.map(({ f: _f, ...r }) => r)]);
    const set = (id: number, x: { pct?: number; err?: string }) => setUploads((u) => u.map((r) => (r.id === id ? { ...r, ...x } : r)));
    // Two at a time keeps large films from starving each other.
    const queue = [...rows];
    await Promise.all([0, 1].map(async () => {
      for (let r = queue.shift(); r; r = queue.shift()) {
        const row = r;
        try { const f = await uploadToDrive(account.id, into, row.f, (pct) => set(row.id, { pct })); if (f?.id && into === folder && !inTrash) put(f); setUploads((u) => u.filter((x) => x.id !== row.id)); }
        catch (e: any) { set(row.id, { err: e?.message || "Upload failed" }); }
      }
    }));
  };
  const tick = (f: DFile, e: React.MouseEvent) => {
    if (e.shiftKey && picked.length) { const ids = [...folders, ...rest].map((x) => x.id), a = ids.indexOf(picked[picked.length - 1]), b = ids.indexOf(f.id); return setPicked(ids.slice(Math.min(a, b), Math.max(a, b) + 1)); }
    if (e.metaKey || e.ctrlKey) return setPicked((p) => (p.includes(f.id) ? p.filter((x) => x !== f.id) : [...p, f.id]));
    if (matchMedia("(pointer: coarse)").matches && isFolder(f)) return open(f);
    setPicked([f.id]);
  };
  const step = (n: number) => { const at = rest.findIndex((f) => f.id === one?.id), to = rest[at + n]; if (to) setPicked([to.id]); };
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, select, [role=dialog]") && !viewing) return;
      if (e.key === "Escape") { if (viewing) setViewing(false); else setPicked([]); }
      else if (viewing && (e.key === "ArrowRight" || e.key === "ArrowLeft")) step(e.key === "ArrowRight" ? 1 : -1);
      else if (e.key === " " && one && !viewing && !isFolder(one)) { e.preventDefault(); setViewing(true); }
    };
    window.addEventListener("keydown", f); return () => window.removeEventListener("keydown", f);
  });

  const here = query ? `Results for “${query}”` : crumbs.length ? crumbs[crumbs.length - 1].name : PLACES.find((p) => p.id === place)!.label;
  const item = (f: DFile) => (
    <li key={f.id}>
      <button type="button" className="dv-file" data-folder={isFolder(f) || undefined} aria-pressed={picked.includes(f.id)} title={f.name} onClick={(e) => tick(f, e)} onDoubleClick={() => open(f)}
        draggable onDragStart={(e) => { e.dataTransfer.setData("text/sos-drive", (picked.includes(f.id) ? picked : [f.id]).join(",")); }}
        onDragOver={(e) => { if (isFolder(f) && e.dataTransfer.types.includes("text/sos-drive")) { e.preventDefault(); e.currentTarget.dataset.over = ""; } }} onDragLeave={(e) => { delete e.currentTarget.dataset.over; }}
        onDrop={(e) => { delete e.currentTarget.dataset.over; const ids = e.dataTransfer.getData("text/sos-drive").split(",").filter((x) => x && x !== f.id); if (isFolder(f) && ids.length) { e.preventDefault(); e.stopPropagation(); void change("move", files.filter((x) => ids.includes(x.id)), f); } }}>
        {!isFolder(f) && <span className="dv-pic">{f.thumbnailLink ? <img src={bigger(f.thumbnailLink, 440)} referrerPolicy="no-referrer" alt="" loading="lazy" draggable={false} /> : <FileGlyph f={f} className="dv-glyph" />}
          {f.mimeType.startsWith("video/") && <i className="dv-time"><Play aria-hidden />{seconds(f.videoMediaMetadata?.durationMillis)}</i>}</span>}
        <span className="dv-name">{isFolder(f) && <FileGlyph f={f} className="dv-glyph" />}<b>{f.name}</b><small>{[!isFolder(f) && fmtSize(f.size), fmtDate(f.modifiedTime)].filter(Boolean).join(", ")}</small>
          <span className="dv-marks">{f.starred && <Star aria-label="Starred" fill="currentColor" />}{f.shared && <Globe2 aria-label="Shared" />}</span></span>
      </button>
    </li>
  );

  return (
    <div className="dv" data-layout={layout} data-side={chosen.length ? "" : undefined}
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDrag(true); } }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrag(false); }}
      onDrop={(e) => { if (!e.dataTransfer.files?.length) return; e.preventDefault(); setDrag(false); void upload(Array.from(e.dataTransfer.files) as File[]); }}>
      <header className="dv-top">
        <h1 className="sos-display">Drive</h1>
        <label className="dv-search"><Search aria-hidden /><input aria-label="Search Drive" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search names and contents" />{text && <button type="button" aria-label="Clear search" onClick={() => setText("")}><X /></button>}</label>
        <input ref={input} type="file" multiple hidden onChange={(e) => { const l = Array.from(e.target.files || []) as File[]; e.target.value = ""; void upload(l); }} />
        <button type="button" className="dv-btn" onClick={() => void newFolder()}><FolderPlus aria-hidden /><span>New folder</span></button>
        <button type="button" className="dv-main" onClick={() => input.current?.click()}><Upload aria-hidden /> Upload</button>
      </header>

      <nav className="dv-rail" aria-label="Drive places">
        <div className="dv-accounts">
          {d.accounts!.map((a) => (
            <span key={a.id} data-on={a.id === account.id || undefined}>
              <button type="button" title={a.email} aria-current={a.id === account.id ? "true" : undefined} onClick={() => d.setAcct(a.id)}><Avatar a={a} size={28} /><span><b>{a.name || a.email.split("@")[0]}</b><small>{a.needs_reconnect ? "Signed out" : a.email}</small></span></button>
              {a.id === account.id && <button type="button" className="dv-out" title={`Disconnect ${a.email}`} aria-label={`Disconnect ${a.email}`} onClick={() => void d.disconnect(a)}><LogOut /></button>}
            </span>
          ))}
          <button type="button" className="dv-add" onClick={() => void d.connect()}><Plus aria-hidden /> <span>Add account</span></button>
        </div>
        {PLACES.map((p) => <button key={p.id} type="button" className="dv-place" data-gap={p.gap || undefined} aria-current={place === p.id && !query ? "true" : undefined} onClick={() => go(p.id)}><p.icon aria-hidden /><span>{p.label}</span></button>)}
        {about && about.used > 0 && (
          <div className="dv-space">
            <span>{fmtSize(String(about.used))}{about.limit ? ` of ${fmtSize(String(about.limit))}` : " used"}</span>
            {about.limit > 0 && <i aria-hidden><b style={{ transform: `scaleX(${Math.min(1, about.used / about.limit)})` }} /></i>}
          </div>
        )}
      </nav>

      <section className="dv-table" aria-label={here}>
        <div className="dv-bar">
          <nav aria-label="Folder path" className="dv-path">
            <button type="button" onClick={() => { setFolder(null); setText(""); setQuery(""); }}>{query ? "Drive" : PLACES.find((p) => p.id === place)!.label}</button>
            {query ? <><ChevronRight aria-hidden /><b>{here}</b></> : crumbs.map((c, i) => <React.Fragment key={c.id}><ChevronRight aria-hidden />{i === crumbs.length - 1 ? <b>{c.name}</b> : <button type="button" onClick={() => setFolder(c.id)}>{c.name}</button>}</React.Fragment>)}
          </nav>
          <ThemedSelect aria-label="Sort by" value={sort} onChange={(e) => { setSort(e.target.value); keep("sos-drive-sort", e.target.value); }} className="dv-sort"><option value="name">Name</option><option value="newest">Newest first</option><option value="largest">Largest first</option></ThemedSelect>
          <button type="button" className="dv-tool" aria-label={layout === "grid" ? "Show as a list" : "Show as pictures"} title={layout === "grid" ? "Show as a list" : "Show as pictures"} onClick={() => { const l = layout === "grid" ? "list" : "grid"; setLayout(l); keep("sos-drive-layout", l); }}>{layout === "grid" ? <List /> : <LayoutGrid />}</button>
          <button type="button" className="dv-tool" aria-label="Refresh" title="Refresh" onClick={() => void list()}><RefreshCw className={loading ? "animate-spin" : ""} /></button>
        </div>
        {uploads.length > 0 && <ul className="dv-uploads">{uploads.map((u) => <li key={u.id} data-err={u.err ? "" : undefined}><span>{u.name}</span><small>{u.err || `${u.pct}%`}</small>{u.err ? <button type="button" aria-label="Dismiss" onClick={() => setUploads((l) => l.filter((x) => x.id !== u.id))}><X /></button> : <i aria-hidden><b style={{ transform: `scaleX(${u.pct / 100})` }} /></i>}</li>)}</ul>}
        <div className="dv-scroll" onClick={(e) => { if (e.target === e.currentTarget) setPicked([]); }}>
          {account.needs_reconnect ? <Reconnect d={d} a={account} /> : error ? <p className="dv-warn" role="alert">{error}</p>
            : loading && !files.length ? <div className="dv-wait"><Loader2 className="animate-spin" aria-label="Loading files" /></div>
            : !files.length ? <div className="dv-empty"><Upload aria-hidden /><b>{query ? "Nothing matches" : inTrash ? "Trash is empty" : "Nothing here yet"}</b><span>{query ? "Try part of the name, or a word inside the file" : inTrash ? "" : "Drop files here, or press Upload"}</span></div>
            : (<>
              {folders.length > 0 && <ul className="dv-folders" aria-label="Folders">{folders.map(item)}</ul>}
              {rest.length > 0 && <ul className="dv-files" aria-label="Files">{rest.map(item)}</ul>}
            </>)}
          {next && <button type="button" className="dv-more" disabled={loading} onClick={() => void list(next)}>{loading ? "Loading…" : "Show more"}</button>}
        </div>
        {drag && <div className="dv-drop"><Upload aria-hidden /> Drop to upload to {crumbs.length && folder ? crumbs[crumbs.length - 1].name : "My Drive"}</div>}
      </section>

      {chosen.length > 0 && (
        <aside className="dv-side" aria-label="Picked files">
          <button type="button" className="dv-tool dv-close" aria-label="Clear selection" onClick={() => setPicked([])}><X /></button>
          {one ? (<>
            <button type="button" className="dv-big" disabled={isFolder(one)} onClick={() => setViewing(true)} aria-label={`Preview ${one.name}`}>
              {one.thumbnailLink ? <img src={bigger(one.thumbnailLink, 900)} referrerPolicy="no-referrer" alt="" /> : <FileGlyph f={one} className="dv-glyph" />}{!isFolder(one) && <i><Maximize2 aria-hidden /></i>}
            </button>
            <h2>{one.name}</h2>
            <dl>
              {fmtSize(one.size) && <><dt>Size</dt><dd>{fmtSize(one.size)}</dd></>}
              {(one.videoMediaMetadata?.width || one.imageMediaMetadata?.width) && <><dt>Frame</dt><dd>{(one.videoMediaMetadata || one.imageMediaMetadata)!.width} × {(one.videoMediaMetadata || one.imageMediaMetadata)!.height}</dd></>}
              {seconds(one.videoMediaMetadata?.durationMillis) && <><dt>Length</dt><dd>{seconds(one.videoMediaMetadata?.durationMillis)}</dd></>}
              <dt>Changed</dt><dd>{fmtDate(one.modifiedTime)}</dd>
              <dt>Access</dt><dd>{one.shared ? "Shared" : "Only you"}</dd>
            </dl>
          </>) : <h2>{chosen.length} items picked</h2>}
          <div className="dv-acts">
            {inTrash ? <Act icon={Undo2} main onClick={() => void change("restore", chosen)}>Restore</Act> : (<>
              {one && !isFolder(one) && <Act icon={PackagePlus} main onClick={() => setDeliver(one)}>Add to a project</Act>}
              {one && isFolder(one) && <Act icon={ChevronRight} main onClick={() => open(one)}>Open folder</Act>}
              {one && <Act icon={Copy} onClick={() => void link(one)}>Copy link</Act>}
              {one && one.capabilities?.canShare !== false && <Act icon={Globe2} onClick={() => void publicLink(one)}>Copy link anyone can view</Act>}
              {one && <Act icon={Share2} off={one.capabilities?.canShare === false} onClick={() => setShare(one)}>Share and access</Act>}
              <Act icon={Mail} onClick={() => email(chosen)}>Email the link{chosen.length > 1 ? "s" : ""}</Act>
              {one?.webContentLink && <Act icon={Download} onClick={() => window.open(one.webContentLink, "_blank", "noopener")}>Download</Act>}
              {one && <Act icon={ExternalLink} onClick={() => window.open(one.webViewLink, "_blank", "noopener")}>Open in Google Drive</Act>}
              <Act icon={Star} onClick={() => void change(chosen.every((f) => f.starred) ? "unstar" : "star", chosen)}>{chosen.every((f) => f.starred) ? "Remove star" : "Star"}</Act>
              <Act icon={FolderInput} onClick={() => setMoving(chosen)}>Move to a folder</Act>
              {one && <Act icon={Pencil} off={one.capabilities?.canRename === false} onClick={() => void rename(one)}>Rename</Act>}
              {chosen.every((f) => !isFolder(f)) && <Act icon={CopyPlus} onClick={() => void change("copy", chosen)}>Make a copy</Act>}
              <Act icon={Trash2} danger off={chosen.some((f) => f.capabilities?.canTrash === false)} onClick={async () => { if (chosen.length === 1 || await askConfirm(`Move ${chosen.length} items to trash?`)) void change("trash", chosen); }}>Move to trash</Act>
            </>)}
          </div>
        </aside>
      )}

      {viewing && one && createPortal(
        <div className="dv-view" role="dialog" aria-modal="true" aria-label={one.name} onClick={() => setViewing(false)}>
          <header onClick={(e) => e.stopPropagation()}><b>{one.name}</b><button type="button" className="dv-tool" aria-label="Close preview" autoFocus onClick={() => setViewing(false)}><X /></button></header>
          {one.mimeType.startsWith("image/") && one.thumbnailLink ? <img src={bigger(one.thumbnailLink, 2000)} referrerPolicy="no-referrer" alt={one.name} onClick={(e) => e.stopPropagation()} />
            : <iframe key={one.id} title={one.name} src={`https://drive.google.com/file/d/${encodeURIComponent(one.id)}/preview`} allow="autoplay; fullscreen" onClick={(e) => e.stopPropagation()} />}
          <footer onClick={(e) => e.stopPropagation()}><span>{rest.findIndex((f) => f.id === one.id) + 1} of {rest.length}</span><button type="button" className="dv-btn" onClick={() => step(-1)}>Previous</button><button type="button" className="dv-btn" onClick={() => step(1)}>Next</button></footer>
        </div>, portalRoot())}
      {share && createPortal(<ShareDialog account={account} file={share} onClose={() => setShare(null)} onChange={put} />, portalRoot())}
      {deliver && createPortal(<DeliverDialog account={account} file={deliver} currentProjectId={currentProjectId} onClose={() => setDeliver(null)} onShared={put} />, portalRoot())}
      {moving && createPortal(<MoveDialog account={account} count={moving.length} not={moving.map((f) => f.id)} onClose={() => setMoving(null)} onPick={(to) => { const m = moving; setMoving(null); void change("move", m, to); }} />, portalRoot())}
      {mail && createPortal(<ComposeModal initial={mail} onClose={() => setMail(null)} onReopen={setMail} />, portalRoot())}
    </div>
  );
};

const Act: React.FC<{ icon: LucideIcon; onClick: () => void; main?: boolean; danger?: boolean; off?: boolean; children: React.ReactNode }> = ({ icon: Icon, onClick, main, danger, off, children }) => (
  <button type="button" className={main ? "dv-main" : "dv-act"} data-danger={danger || undefined} disabled={off} onClick={onClick}><Icon aria-hidden /> {children}</button>
);

const MoveDialog: React.FC<{ account: Account; count: number; not: string[]; onPick: (to: Crumb | null) => void; onClose: () => void }> = ({ account, count, not, onPick, onClose }) => {
  const [path, setPath] = useState<Crumb[]>([]);
  const [list, setList] = useState<DFile[] | null>(null);
  const at = path[path.length - 1] || null;
  useEffect(() => {
    let on = true; setList(null);
    studioApi<{ files: DFile[] }>("/api/studio-os/drive/list", { body: { account_id: account.id, view: "my", folder_id: at?.id } }).then((r) => on && setList(r.files.filter((f) => isFolder(f) && !not.includes(f.id))), () => on && setList([]));
    return () => { on = false; };
  }, [account.id, at?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const names = useMemo(() => ["My Drive", ...path.map((p) => p.name)], [path]);
  return (
    <Modal title={`Move ${count === 1 ? "1 item" : `${count} items`}`} onClose={onClose}>
      <p className="dv-path">{names.map((n, i) => <React.Fragment key={i}>{i > 0 && <ChevronRight aria-hidden />}{i === names.length - 1 ? <b>{n}</b> : <button type="button" onClick={() => setPath((p) => p.slice(0, i))}>{n}</button>}</React.Fragment>)}</p>
      <ul className="dv-move">{list === null ? <li><Loader2 className="animate-spin" /></li> : list.length ? list.map((f) => <li key={f.id}><button type="button" onClick={() => setPath((p) => [...p, { id: f.id, name: f.name }])}><FileGlyph f={f} className="dv-glyph" /><span>{f.name}</span><ChevronRight aria-hidden /></button></li>) : <li>No folders inside</li>}</ul>
      <button type="button" className="dv-main" style={{ width: "100%" }} onClick={() => onPick(at)}>Move here</button>
    </Modal>
  );
};

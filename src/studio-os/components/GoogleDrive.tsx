/**
 * Google Drive for Studio OS (sidebar → Drive, and the Drive picker in project deliverables). Several Google accounts can be
 * connected; browse folders, search, upload straight to Drive, copy links, manage who can open a file, send to deliverables.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { askConfirm, askPrompt } from "../../components/ConfirmDialog";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowLeft, Check, ChevronDown, ChevronRight, Copy, ExternalLink, FileText, Film, Folder, FolderPlus, Globe2, HardDrive,
  Image as ImageIcon, Loader2, Lock, LogOut, Maximize2, MoreHorizontal, Music2, PackagePlus, Pencil, Plus, RefreshCw,
  Search, Share2, Star, Trash2, Upload, UserPlus, X, List, LayoutGrid,
} from "lucide-react";
import { studioApi } from "../api";
import { supabase } from "../../lib/supabase";
import { useStudioOS } from "../StudioOSContext";
import { EASE } from "../motion";

interface Account { id: string; email: string; name: string | null; photo_url: string | null; needs_reconnect: boolean; last_error: string | null }
interface DFile {
  id: string; name: string; mimeType: string; size?: string; modifiedTime?: string; iconLink?: string; thumbnailLink?: string;
  webViewLink?: string; webContentLink?: string; shared?: boolean; starred?: boolean;
  capabilities?: { canShare?: boolean; canEdit?: boolean; canTrash?: boolean; canRename?: boolean };
}
interface Perm { id: string; type: string; role: string; emailAddress?: string; displayName?: string }
type View = "my" | "recent" | "shared" | "starred";

const FOLDER = "application/vnd.google-apps.folder";
const isFolder = (f: DFile) => f.mimeType === FOLDER;
const fmtSize = (s?: string) => { const n = Number(s || 0); if (!n) return ""; const u = ["B", "KB", "MB", "GB", "TB"]; const i = Math.min(4, Math.floor(Math.log(n) / Math.log(1024))); return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`; };
const fmtDate = (d?: string) => { if (!d) return ""; const t = new Date(d); const days = (Date.now() - t.getTime()) / 864e5; return days < 1 ? t.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : t.toLocaleDateString([], { day: "numeric", month: "short", ...(days > 300 ? { year: "2-digit" } : {}) }); };
const FileGlyph: React.FC<{ f: DFile; className?: string }> = ({ f, className = "w-4 h-4" }) => {
  if (isFolder(f)) return <Folder className={className} style={{ color: "#E0A800" }} />;
  if (f.mimeType.startsWith("image/")) return <ImageIcon className={className} style={{ color: "#E8590C" }} />;
  if (f.mimeType.startsWith("video/")) return <Film className={className} style={{ color: "#D6336C" }} />;
  if (f.mimeType.startsWith("audio/")) return <Music2 className={className} style={{ color: "#7048E8" }} />;
  return <FileText className={className} style={{ color: "#1C7ED6" }} />;
};

const card: React.CSSProperties = { background: "var(--sos-surface)", borderColor: "var(--sos-border)" };
const inputCls = "w-full h-8 rounded-full pl-8 pr-3 text-[12.5px] outline-none border focus:shadow-[0_0_0_3px_color-mix(in srgb, var(--sos-primary-fill) 15%, transparent)]";

// Portals must sit inside the Studio OS root so theme variables (cards, text colours) apply.
const portalRoot = () => (document.querySelector(".studio-os-root") as HTMLElement) || document.body;
async function copyText(t: string) { try { await navigator.clipboard.writeText(t); return true; } catch { return false; } }

/* ---------- accounts ---------- */
export function useDriveAccounts() {
  const { pushToast } = useStudioOS() as any;
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [configured, setConfigured] = useState(true);
  const [acct, setAcctRaw] = useState<string>(() => { try { return localStorage.getItem("sos-drive-acct") || ""; } catch { return ""; } });
  const setAcct = (id: string) => { setAcctRaw(id); try { localStorage.setItem("sos-drive-acct", id); } catch { /* */ } };
  const load = useCallback(async () => {
    try {
      const r = await studioApi<{ accounts: Account[]; configured: boolean }>("/api/studio-os/drive/accounts");
      setAccounts(r.accounts); setConfigured(r.configured);
      setAcctRaw((a) => (r.accounts.some((x) => x.id === a) ? a : r.accounts[0]?.id || ""));
    } catch { setAccounts([]); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const connect = async (hint?: string) => {
    try {
      const r = await studioApi<{ url: string }>(`/api/studio-os/drive/auth-url${hint ? `?hint=${encodeURIComponent(hint)}` : ""}`);
      window.location.href = r.url;
    } catch (e: any) { pushToast?.(e.message, "warn"); }
  };
  const disconnect = async (a: Account) => {
    if (!await askConfirm(`Disconnect ${a.email} from Studio OS? Your files stay in Drive.`)) return;
    await studioApi("/api/studio-os/drive/disconnect", { body: { account_id: a.id } }).catch(() => {});
    load();
  };
  const current = accounts?.find((a) => a.id === acct) || null;
  return { accounts, configured, acct, setAcct, current, load, connect, disconnect };
}
type DriveAccts = ReturnType<typeof useDriveAccounts>;

const Avatar: React.FC<{ a: Account; size?: number }> = ({ a, size = 24 }) =>
  a.photo_url ? <img src={a.photo_url} alt="" referrerPolicy="no-referrer" className="rounded-full shrink-0" style={{ width: size, height: size }} />
    : <span className="rounded-full grid place-items-center text-[10px] font-bold shrink-0" style={{ width: size, height: size, background: "var(--sos-violet-soft)", color: "var(--sos-primary)" }}>{a.email[0].toUpperCase()}</span>;

const ConnectEmpty: React.FC<{ d: DriveAccts }> = ({ d }) => (
  <div className="rounded-2xl border border-dashed p-6 text-center max-w-md mx-auto my-8" style={{ borderColor: "var(--sos-border)" }}>
    <span className="w-11 h-11 rounded-2xl grid place-items-center mx-auto mb-3" style={{ background: "linear-gradient(135deg,#E7F5FF,#E6FCF5)", color: "#1C7ED6" }}><HardDrive className="w-5 h-5" /></span>
    <p className="text-[14px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Connect your Google Drive</p>
    <p className="text-[12.5px] mt-1 mb-3" style={{ color: "var(--sos-text-3)" }}>{d.configured ? "Browse, upload, copy links, share and send files to client deliverables. Add as many Google accounts as you like." : "Google sign-in isn't set up on the server yet (GOOGLE_DRIVE_CLIENT_ID / SECRET in Vercel)."}</p>
    <button type="button" disabled={!d.configured} onClick={() => d.connect()} className="h-9 px-4 rounded-full text-[12.5px] font-semibold text-white inline-flex items-center gap-1.5 disabled:opacity-50" style={{ background: "var(--sos-primary-fill)" }}><Plus className="w-3.5 h-3.5" /> Connect Google Drive</button>
  </div>
);

const Reconnect: React.FC<{ d: DriveAccts; a: Account }> = ({ d, a }) => (
  <div className="rounded-xl p-3 flex items-center gap-2" style={{ background: "var(--sos-warn-bg)" }}>
    <p className="text-[12px] flex-1" style={{ color: "var(--sos-warn-text)" }}>Google signed {a.email} out.</p>
    <button type="button" onClick={() => d.connect(a.email)} className="h-8 px-3 rounded-full text-[12px] font-semibold text-white" style={{ background: "var(--sos-primary-fill)" }}>Reconnect</button>
  </div>
);

/** Horizontal account chips (picker / small spaces). */
const AccountChips: React.FC<{ d: DriveAccts }> = ({ d }) => (
  <div className="flex items-center gap-1.5 overflow-x-auto sos-scroll-thin pb-0.5">
    {(d.accounts || []).map((a) => (
      <button key={a.id} type="button" onClick={() => d.setAcct(a.id)} title={a.email}
        className="shrink-0 h-8 pl-1 pr-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5 max-w-[220px]"
        style={a.id === d.acct ? { background: "var(--sos-primary-fill)", color: "#fff" } : { background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }}>
        <Avatar a={a} /><span className="truncate">{a.email}</span>
        {a.needs_reconnect && <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />}
      </button>
    ))}
    <button type="button" onClick={() => d.connect()} className="shrink-0 h-8 w-8 rounded-full grid place-items-center" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }} title="Add another Google account" aria-label="Add Google account"><Plus className="w-3.5 h-3.5" /></button>
  </div>
);

/* ---------- full screen (sidebar → Drive) ---------- */
export const DriveScreenView: React.FC = () => {
  const { pushToast } = useStudioOS() as any;
  const d = useDriveAccounts();
  // Back from Google's consent screen.
  useEffect(() => {
    const u = new URL(window.location.href);
    const st = u.searchParams.get("drive");
    if (!st) return;
    const detail = u.searchParams.get("detail") || "";
    pushToast?.(st === "connected" ? `Google Drive connected — ${detail}` : `Drive didn't connect: ${detail || st}`, st === "connected" ? "success" : "warn");
    u.searchParams.delete("drive"); u.searchParams.delete("detail");
    window.history.replaceState(window.history.state, "", u.pathname + (u.search || ""));
    d.load();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="max-w-[1500px] mx-auto">
      <header className="flex flex-wrap items-end justify-between gap-3 mb-5">
        <div>
          <h1 className="sos-display text-[28px] md:text-[32px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Google Drive</h1>
          <p className="text-[13px]" style={{ color: "var(--sos-text-2)" }}>All your Drive accounts in one place — upload, share, set permissions and send files to client deliverables.</p>
        </div>
        {d.accounts && d.accounts.length > 0 && (
          <button type="button" onClick={() => d.connect()} className="h-9 px-3.5 rounded-full text-[12.5px] font-semibold inline-flex items-center gap-1.5 border" style={{ borderColor: "var(--sos-border)", color: "var(--sos-text-1)" }}><Plus className="w-3.5 h-3.5" /> Add account</button>
        )}
      </header>
      {d.accounts === null ? (
        <div className="h-[60vh] rounded-3xl animate-pulse" style={{ background: "var(--sos-surface-2)" }} />
      ) : d.accounts.length === 0 ? (
        <div className="sos-card p-4"><ConnectEmpty d={d} /></div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[260px_minmax(0,1fr)] gap-4">
          <aside className="sos-card p-2.5 h-max lg:sticky lg:top-4">
            <p className="px-2 pt-1 pb-2 text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--sos-text-3)" }}>Accounts</p>
            <ul className="space-y-1">
              {d.accounts.map((a) => (
                <li key={a.id} className="group">
                  <button type="button" onClick={() => d.setAcct(a.id)} className="w-full flex items-center gap-2.5 p-2 rounded-xl text-left"
                    style={a.id === d.acct ? { background: "var(--sos-violet-soft)" } : undefined}>
                    <Avatar a={a} size={30} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] font-semibold" style={{ color: a.id === d.acct ? "var(--sos-primary)" : "var(--sos-text-1)" }}>{a.name || a.email.split("@")[0]}</span>
                      <span className="block truncate text-[11px]" style={{ color: a.needs_reconnect ? "var(--sos-warn-text)" : "var(--sos-text-3)" }}>{a.needs_reconnect ? "Signed out — reconnect" : a.email}</span>
                    </span>
                    <span role="button" tabIndex={0} onClick={(e) => { e.stopPropagation(); d.disconnect(a); }} onKeyDown={(e) => { if (e.key === "Enter") { e.stopPropagation(); d.disconnect(a); } }}
                      className="p-1 rounded-md opacity-0 group-hover:opacity-100 focus:opacity-100" style={{ color: "var(--sos-text-3)" }} title={`Disconnect ${a.email}`} aria-label={`Disconnect ${a.email}`}><LogOut className="w-3.5 h-3.5" /></span>
                  </button>
                </li>
              ))}
            </ul>
            <button type="button" onClick={() => d.connect()} className="w-full mt-1.5 flex items-center gap-2 p-2 rounded-xl text-[12.5px] font-semibold" style={{ color: "var(--sos-text-2)" }}>
              <span className="w-[30px] h-[30px] rounded-full grid place-items-center border border-dashed" style={{ borderColor: "var(--sos-border)" }}><Plus className="w-3.5 h-3.5" /></span> Add Google account
            </button>
          </aside>
          <section className="sos-card p-3 md:p-4 h-[calc(100vh-190px)] min-h-[520px] flex flex-col">
            {d.current?.needs_reconnect ? <Reconnect d={d} a={d.current} />
              : d.current && <div className="flex-1 min-h-0"><DriveBrowser key={d.current.id} account={d.current} onAuthLost={d.load} /></div>}
          </section>
        </div>
      )}
    </div>
  );
};

/* ---------- picker (project deliverables) ---------- */
export interface DrivePick { file: DFile; account: Account }
export const DrivePickerModal: React.FC<{ title?: string; onPick: (p: DrivePick) => void; onClose: () => void }> = ({ title = "Choose from Google Drive", onPick, onClose }) => {
  const d = useDriveAccounts();
  return createPortal(
    <div className="fixed inset-0 z-[90] grid place-items-center p-3 md:p-8" style={{ background: "rgba(8,8,16,.6)", backdropFilter: "blur(6px)" }} onClick={onClose}>
      <motion.div initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.2, ease: EASE }} onClick={(e) => e.stopPropagation()}
        className="sos-card w-full max-w-5xl h-[86vh] p-4 flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <HardDrive className="w-4 h-4" style={{ color: "#1C7ED6" }} />
          <p className="text-[14px] font-semibold flex-1 truncate" style={{ color: "var(--sos-text-1)" }}>{title}</p>
          <button type="button" onClick={onClose} className="p-1.5 rounded-full" style={{ color: "var(--sos-text-2)" }} aria-label="Close"><X className="w-4 h-4" /></button>
        </div>
        {d.accounts === null ? <div className="flex-1 rounded-2xl animate-pulse" style={{ background: "var(--sos-surface-2)" }} />
          : d.accounts.length === 0 ? <ConnectEmpty d={d} />
          : (
            <>
              <AccountChips d={d} />
              {d.current?.needs_reconnect ? <Reconnect d={d} a={d.current} />
                : d.current && <div className="flex-1 min-h-0"><DriveBrowser key={d.current.id} account={d.current} onAuthLost={d.load} onPick={(file) => onPick({ file, account: d.current! })} /></div>}
            </>
          )}
      </motion.div>
    </div>, portalRoot());
};

/** Make a Drive file viewable by anyone with the link; returns the updated file. */
export async function makeDrivePublic(p: DrivePick): Promise<DFile> {
  const r = await studioApi<{ file: DFile }>("/api/studio-os/drive/share", { body: { account_id: p.account.id, file_id: p.file.id, mode: "anyone", role: "reader" } });
  return r.file;
}

/* ---------- browser ---------- */
export const DriveBrowser: React.FC<{ account: Account; compact?: boolean; currentProjectId?: string | null; onExpand?: () => void; onDisconnect?: () => void; onAuthLost: () => void; onPick?: (f: DFile) => void }> = ({ account, compact: compactProp, currentProjectId, onExpand, onDisconnect, onAuthLost, onPick }) => {
  const { pushToast } = useStudioOS() as any;
  const [layout, setLayout] = useState<"list" | "grid">(() => { try { return (localStorage.getItem("sos-drive-layout") as any) || "grid"; } catch { return "grid"; } });
  useEffect(() => { try { localStorage.setItem("sos-drive-layout", layout); } catch { /* */ } }, [layout]);
  const compact = compactProp || layout === "list";
  const [view, setView] = useState<View>("my");
  const [folder, setFolder] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [files, setFiles] = useState<DFile[]>([]);
  const [crumbs, setCrumbs] = useState<{ id: string; name: string }[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [uploads, setUploads] = useState<{ name: string; pct: number; err?: string }[]>([]);
  const [drag, setDrag] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  const [share, setShare] = useState<DFile | null>(null);
  const [deliver, setDeliver] = useState<DFile | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => { const t = setTimeout(() => setQuery(q.trim()), 350); return () => clearTimeout(t); }, [q]);

  const list = useCallback(async (more?: string | null) => {
    setLoading(true); setErr(null);
    try {
      const r = await studioApi<{ files: DFile[]; next: string | null; crumbs: { id: string; name: string }[] }>("/api/studio-os/drive/list", { body: { account_id: account.id, view, folder_id: folder, q: query, page_token: more || undefined } });
      setFiles((f) => (more ? [...f, ...r.files] : r.files)); setNext(r.next); if (!more) setCrumbs(r.crumbs);
    } catch (e: any) {
      setErr(e.message);
      if (/reconnect|isn't connected/i.test(e.message)) onAuthLost();
    } finally { setLoading(false); }
  }, [account.id, view, folder, query]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { list(); }, [list]);

  const upsert = (f: DFile) => setFiles((fs) => (fs.some((x) => x.id === f.id) ? fs.map((x) => (x.id === f.id ? f : x)) : [f, ...fs]));

  const upload = async (picked: FileList | File[]) => {
    const arr = Array.from(picked);
    for (const file of arr) {
      const idx = uploads.length;
      setUploads((u) => [...u, { name: file.name, pct: 0 }]);
      const setPct = (pct: number, e?: string) => setUploads((u) => u.map((x, i) => (x.name === file.name && i >= idx ? { ...x, pct, err: e } : x)));
      try {
        const s = await studioApi<{ upload_url: string }>("/api/studio-os/drive/upload-session", { body: { account_id: account.id, name: file.name, mime: file.type || "application/octet-stream", size: file.size, folder_id: view === "my" || folder ? folder : null } });
        const created: DFile = await new Promise((ok, bad) => {
          const x = new XMLHttpRequest();
          x.open("PUT", s.upload_url);
          x.setRequestHeader("Content-Type", file.type || "application/octet-stream");
          x.upload.onprogress = (e) => e.lengthComputable && setPct(Math.round((e.loaded / e.total) * 100));
          x.onload = () => (x.status >= 200 && x.status < 300 ? ok(JSON.parse(x.responseText || "{}")) : bad(new Error(`Upload failed (${x.status})`)));
          x.onerror = () => bad(new Error("Upload interrupted"));
          x.send(file);
        });
        setPct(100);
        if (created?.id) upsert(created);
        setTimeout(() => setUploads((u) => u.filter((x) => x.name !== file.name || x.pct < 100)), 1500);
      } catch (e: any) { setPct(0, e.message); }
    }
  };

  const call = async (path: string, body: Record<string, unknown>) => studioApi<any>(path, { body: { account_id: account.id, ...body } });
  const copyLink = async (f: DFile, makePublic: boolean) => {
    try {
      let file = f;
      if (makePublic) { const r = await call("/api/studio-os/drive/share", { file_id: f.id, mode: "anyone", role: "reader" }); file = r.file; upsert(file); }
      const ok = await copyText(file.webViewLink || "");
      pushToast?.(ok ? (makePublic ? "Anyone with the link can view — link copied" : "Link copied (only people with access can open it)") : "Couldn't copy", ok ? "success" : "warn");
    } catch (e: any) { pushToast?.(e.message, "warn"); }
  };
  const newFolder = async () => {
    const name = await askPrompt("Folder name");
    if (!name?.trim()) return;
    try { const r = await call("/api/studio-os/drive/folder", { name: name.trim(), parent_id: folder }); upsert(r.file); } catch (e: any) { pushToast?.(e.message, "warn"); }
  };
  const rename = async (f: DFile) => {
    const name = await askPrompt("Rename", f.name);
    if (!name?.trim() || name === f.name) return;
    try { const r = await call("/api/studio-os/drive/rename", { file_id: f.id, name: name.trim() }); upsert(r.file); } catch (e: any) { pushToast?.(e.message, "warn"); }
  };
  const trash = async (f: DFile) => {
    if (!await askConfirm(`Move “${f.name}” to Drive's trash?`)) return;
    try { await call("/api/studio-os/drive/trash", { file_id: f.id }); setFiles((fs) => fs.filter((x) => x.id !== f.id)); } catch (e: any) { pushToast?.(e.message, "warn"); }
  };

  const go = (v: View) => { setView(v); setFolder(null); setQ(""); };
  const openFolder = (f: DFile) => { setFolder(f.id); setQ(""); };
  const up = () => { if (crumbs.length > 1) setFolder(crumbs[crumbs.length - 2].id); else setFolder(null); };

  return (
    <div className={`flex flex-col ${compactProp ? "" : "h-full"}`}
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDrag(true); } }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDrag(false); }}
      onDrop={(e) => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files?.length) upload(e.dataTransfer.files); }}>
      {/* Views */}
      <div className="flex items-center gap-0.5 p-0.5 rounded-full mb-2" style={{ background: "var(--sos-surface-2)" }}>
        {([["my", "My Drive"], ["recent", "Recent"], ["shared", "Shared"], ["starred", "Starred"]] as [View, string][]).map(([id, l]) => (
          <button key={id} type="button" onClick={() => go(id)} className="flex-1 h-7 rounded-full text-[11px] font-semibold"
            style={view === id && !query ? { background: "var(--sos-surface)", color: "var(--sos-text-1)", boxShadow: "0 1px 4px rgba(0,0,0,.12)" } : { color: "var(--sos-text-3)" }}>{l}</button>
        ))}
      </div>
      <div className="flex items-center gap-1.5 mb-2">
        <label className="relative flex-1 min-w-0">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color: "var(--sos-text-3)" }} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search Drive" className={inputCls} style={{ background: "var(--sos-surface)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" }} />
        </label>
        <IconBtn label="Upload files" onClick={() => fileInput.current?.click()}><Upload className="w-3.5 h-3.5" /></IconBtn>
        {(view === "my" || folder) && !query && <IconBtn label="New folder" onClick={newFolder}><FolderPlus className="w-3.5 h-3.5" /></IconBtn>}
        <IconBtn label="Refresh" onClick={() => list()}><RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /></IconBtn>
        {!compactProp && <IconBtn label={layout === "grid" ? "List view" : "Grid view"} onClick={() => setLayout(layout === "grid" ? "list" : "grid")}>{layout === "grid" ? <List className="w-3.5 h-3.5" /> : <LayoutGrid className="w-3.5 h-3.5" />}</IconBtn>}
        {onExpand && <IconBtn label="Open large" onClick={onExpand}><Maximize2 className="w-3.5 h-3.5" /></IconBtn>}
        <input ref={fileInput} type="file" multiple hidden onChange={(e) => { if (e.target.files?.length) upload(e.target.files); e.target.value = ""; }} />
      </div>

      {/* Breadcrumb */}
      {folder && !query && (
        <div className="flex items-center gap-1 mb-1.5 min-w-0 text-[11.5px]" style={{ color: "var(--sos-text-3)" }}>
          <button type="button" onClick={up} className="p-1 rounded-full hover:bg-[var(--sos-surface-2)] shrink-0" aria-label="Up one folder"><ArrowLeft className="w-3.5 h-3.5" /></button>
          <button type="button" onClick={() => setFolder(null)} className="shrink-0 hover:underline">{view === "shared" ? "Shared" : "My Drive"}</button>
          {crumbs.map((c, i) => (
            <React.Fragment key={c.id}>
              <ChevronRight className="w-3 h-3 shrink-0" />
              <button type="button" onClick={() => setFolder(c.id)} className={`truncate hover:underline ${i === crumbs.length - 1 ? "font-semibold" : ""}`} style={i === crumbs.length - 1 ? { color: "var(--sos-text-1)" } : undefined}>{c.name}</button>
            </React.Fragment>
          ))}
        </div>
      )}

      {/* Uploads */}
      {uploads.length > 0 && (
        <div className="space-y-1 mb-2">
          {uploads.map((u, i) => (
            <div key={u.name + i} className="rounded-lg px-2 py-1.5" style={{ background: u.err ? "var(--sos-danger-bg)" : "var(--sos-surface-2)" }}>
              <div className="flex items-center gap-2 text-[11px]">
                <span className="truncate flex-1" style={{ color: u.err ? "var(--sos-danger-text)" : "var(--sos-text-1)" }}>{u.name}</span>
                <span className="sos-tabular" style={{ color: "var(--sos-text-3)" }}>{u.err ? "Failed" : `${u.pct}%`}</span>
                {u.err && <button type="button" onClick={() => setUploads((x) => x.filter((_, j) => j !== i))} aria-label="Dismiss"><X className="w-3 h-3" /></button>}
              </div>
              {!u.err && <div className="h-1 mt-1 rounded-full overflow-hidden" style={{ background: "var(--sos-border)" }}><div className="h-full rounded-full transition-[width]" style={{ width: `${u.pct}%`, background: "var(--sos-primary-fill)" }} /></div>}
            </div>
          ))}
        </div>
      )}

      {/* Files */}
      <div className={`relative rounded-xl border overflow-y-auto sos-scroll-thin ${compactProp ? "max-h-[360px]" : "flex-1 min-h-0"}`} style={card}>
        {drag && <div className="absolute inset-0 z-10 grid place-items-center rounded-xl border-2 border-dashed text-[12.5px] font-semibold" style={{ borderColor: "var(--sos-primary)", background: "color-mix(in srgb, var(--sos-surface) 85%, transparent)", color: "var(--sos-primary)" }}>Drop to upload{crumbs.length && folder ? ` to ${crumbs[crumbs.length - 1].name}` : ""}</div>}
        {err ? (
          <div className="p-3 text-[12px]" style={{ color: "var(--sos-danger-text)" }}>{err}</div>
        ) : loading && !files.length ? (
          <div className="p-6 grid place-items-center"><Loader2 className="w-4 h-4 animate-spin" style={{ color: "var(--sos-text-3)" }} /></div>
        ) : !files.length ? (
          <div className="p-5 text-center text-[12px]" style={{ color: "var(--sos-text-3)" }}>{query ? "Nothing matches" : "Empty — drop files here to upload"}</div>
        ) : (
          <ul className={compact ? "divide-y" : "grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-2 p-2"} style={{ borderColor: "var(--sos-border)" }}>
            {files.map((f) => (
              <li key={f.id} className={`group relative ${compact ? "" : "rounded-xl border overflow-hidden"}`} style={compact ? undefined : card}>
                {!compact && (
                  <button type="button" onClick={() => (isFolder(f) ? openFolder(f) : onPick ? onPick(f) : window.open(f.webViewLink, "_blank", "noopener"))} className="block w-full aspect-[4/3] grid place-items-center overflow-hidden" style={{ background: "var(--sos-surface-2)" }}>
                    {f.thumbnailLink && !isFolder(f) ? <img src={f.thumbnailLink} referrerPolicy="no-referrer" alt="" loading="lazy" className="w-full h-full object-cover" /> : <FileGlyph f={f} className="w-8 h-8" />}
                  </button>
                )}
                {!compact && !isFolder(f) && onPick && (
                  <button type="button" onClick={() => onPick(f)} className="absolute top-2 right-2 h-7 px-3 rounded-full text-[11px] font-semibold text-white shadow-lg" style={{ background: "var(--sos-primary-fill)" }}>Select</button>
                )}
                <div className={`flex items-center gap-2 ${compact ? "px-2 py-1.5 hover:bg-[var(--sos-surface-2)]" : "px-2.5 py-2"}`}>
                  <button type="button" onClick={() => (isFolder(f) ? openFolder(f) : onPick ? onPick(f) : window.open(f.webViewLink, "_blank", "noopener"))} className="flex items-center gap-2 min-w-0 flex-1 text-left" title={f.name}>
                    {compact && <FileGlyph f={f} />}
                    <span className="min-w-0">
                      <span className="block truncate text-[12px] font-medium" style={{ color: "var(--sos-text-1)" }}>{f.name}</span>
                      <span className="flex items-center gap-1 text-[10.5px]" style={{ color: "var(--sos-text-3)" }}>
                        {f.shared && <Globe2 className="w-2.5 h-2.5" />}{f.starred && <Star className="w-2.5 h-2.5" />}
                        {[fmtSize(f.size), fmtDate(f.modifiedTime)].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                  </button>
                  {!isFolder(f) && onPick && compact && (
                    <button type="button" onClick={() => onPick(f)} className="h-7 px-2.5 rounded-full text-[11px] font-semibold text-white shrink-0" style={{ background: "var(--sos-primary-fill)" }}>Select</button>
                  )}
                  {!isFolder(f) && (
                    <button type="button" onClick={() => copyLink(f, false)} className="p-1 rounded-md opacity-0 group-hover:opacity-100 focus:opacity-100 shrink-0 hover:bg-[var(--sos-surface)]" style={{ color: "var(--sos-text-2)" }} title="Copy link" aria-label={`Copy link to ${f.name}`}><Copy className="w-3.5 h-3.5" /></button>
                  )}
                  <button type="button" onClick={() => setMenu(menu === f.id ? null : f.id)} className="p-1 rounded-md shrink-0 hover:bg-[var(--sos-surface)]" style={{ color: "var(--sos-text-2)" }} aria-label={`More for ${f.name}`}><MoreHorizontal className="w-3.5 h-3.5" /></button>
                </div>
                <AnimatePresence>
                  {menu === f.id && (
                    <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.14 }}
                      className="absolute right-1.5 z-20 w-52 rounded-xl border p-1 shadow-xl" style={{ ...card, top: compact ? "100%" : "auto", bottom: compact ? "auto" : "2.4rem" }} onMouseLeave={() => setMenu(null)}>
                      {!isFolder(f) && <MenuItem icon={<Globe2 className="w-3.5 h-3.5" />} onClick={() => { setMenu(null); copyLink(f, true); }}>Copy public view link</MenuItem>}
                      {!isFolder(f) && <MenuItem icon={<PackagePlus className="w-3.5 h-3.5" />} onClick={() => { setMenu(null); setDeliver(f); }}>Add to deliverables</MenuItem>}
                      <MenuItem icon={<Share2 className="w-3.5 h-3.5" />} disabled={f.capabilities?.canShare === false} onClick={() => { setMenu(null); setShare(f); }}>Share & permissions</MenuItem>
                      <MenuItem icon={<ExternalLink className="w-3.5 h-3.5" />} onClick={() => { setMenu(null); window.open(f.webViewLink, "_blank", "noopener"); }}>Open in Drive</MenuItem>
                      <MenuItem icon={<Pencil className="w-3.5 h-3.5" />} disabled={f.capabilities?.canRename === false} onClick={() => { setMenu(null); rename(f); }}>Rename</MenuItem>
                      <MenuItem icon={<Trash2 className="w-3.5 h-3.5" />} danger disabled={f.capabilities?.canTrash === false} onClick={() => { setMenu(null); trash(f); }}>Move to trash</MenuItem>
                    </motion.div>
                  )}
                </AnimatePresence>
              </li>
            ))}
          </ul>
        )}
        {next && <button type="button" onClick={() => list(next)} className="w-full h-8 text-[11.5px] font-semibold" style={{ color: "var(--sos-primary)" }}>{loading ? "Loading…" : "Load more"}</button>}
      </div>

      {compact && onDisconnect && (
        <div className="flex items-center justify-between mt-2 px-0.5">
          <span className="text-[10.5px]" style={{ color: "var(--sos-text-3)" }}>Drop files on the list to upload</span>
          <button type="button" onClick={onDisconnect} className="inline-flex items-center gap-1 text-[10.5px] font-semibold opacity-70 hover:opacity-100" style={{ color: "var(--sos-text-3)" }}><LogOut className="w-3 h-3" /> Disconnect</button>
        </div>
      )}

      {share && createPortal(<ShareDialog account={account} file={share} onClose={() => setShare(null)} onChange={upsert} />, portalRoot())}
      {deliver && createPortal(<DeliverDialog account={account} file={deliver} currentProjectId={currentProjectId} onClose={() => setDeliver(null)} onShared={upsert} />, portalRoot())}
    </div>
  );
};

const IconBtn: React.FC<{ label: string; onClick: () => void; children: React.ReactNode }> = ({ label, onClick, children }) => (
  <button type="button" onClick={onClick} title={label} aria-label={label} className="w-8 h-8 shrink-0 rounded-full grid place-items-center hover:opacity-80" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }}>{children}</button>
);
const MenuItem: React.FC<{ icon: React.ReactNode; onClick: () => void; children: React.ReactNode; danger?: boolean; disabled?: boolean }> = ({ icon, onClick, children, danger, disabled }) => (
  <button type="button" disabled={disabled} onClick={onClick} className="w-full flex items-center gap-2 h-8 px-2 rounded-lg text-[12px] font-medium text-left hover:bg-[var(--sos-surface-2)] disabled:opacity-40"
    style={{ color: danger ? "var(--sos-danger-text)" : "var(--sos-text-1)" }}>{icon}{children}</button>
);

const Modal: React.FC<{ title: string; onClose: () => void; children: React.ReactNode }> = ({ title, onClose, children }) => (
  <div className="fixed inset-0 z-[95] grid place-items-center p-4" style={{ background: "rgba(8,8,16,.55)", backdropFilter: "blur(4px)" }} onClick={onClose}>
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18, ease: EASE }} onClick={(e) => e.stopPropagation()} className="sos-card w-full max-w-md p-4">
      <div className="flex items-center gap-2 mb-3">
        <p className="text-[14px] font-semibold flex-1 truncate" style={{ color: "var(--sos-text-1)" }}>{title}</p>
        <button type="button" onClick={onClose} className="p-1.5 rounded-full" style={{ color: "var(--sos-text-2)" }} aria-label="Close"><X className="w-4 h-4" /></button>
      </div>
      {children}
    </motion.div>
  </div>
);

const ShareDialog: React.FC<{ account: Account; file: DFile; onClose: () => void; onChange: (f: DFile) => void }> = ({ account, file, onClose, onChange }) => {
  const { pushToast } = useStudioOS() as any;
  const [perms, setPerms] = useState<Perm[] | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("reader");
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const r = await studioApi<{ permissions: Perm[] }>("/api/studio-os/drive/permissions", { body: { account_id: account.id, file_id: file.id } }).catch(() => ({ permissions: [] }));
    setPerms(r.permissions);
  }, [account.id, file.id]);
  useEffect(() => { load(); }, [load]);
  const anyone = perms?.find((p) => p.type === "anyone");
  const act = async (body: Record<string, unknown>) => {
    setBusy(true);
    try { const r = await studioApi<{ file: DFile }>("/api/studio-os/drive/share", { body: { account_id: account.id, file_id: file.id, ...body } }); onChange(r.file); await load(); }
    catch (e: any) { pushToast?.(e.message, "warn"); }
    finally { setBusy(false); }
  };
  const remove = async (p: Perm) => {
    setBusy(true);
    try { await studioApi("/api/studio-os/drive/unshare", { body: { account_id: account.id, file_id: file.id, permission_id: p.id } }); await load(); }
    catch (e: any) { pushToast?.(e.message, "warn"); } finally { setBusy(false); }
  };
  const ROLES: Record<string, string> = { reader: "Viewer", commenter: "Commenter", writer: "Editor", owner: "Owner" };
  return (
    <Modal title={`Share “${file.name}”`} onClose={onClose}>
      <div className="rounded-xl p-3 flex items-center gap-2.5 mb-3" style={{ background: "var(--sos-surface-2)" }}>
        <span className="w-8 h-8 rounded-full grid place-items-center shrink-0" style={{ background: anyone ? "var(--sos-ok-bg)" : "var(--sos-surface)", color: anyone ? "var(--sos-ok-text)" : "var(--sos-text-2)" }}>{anyone ? <Globe2 className="w-4 h-4" /> : <Lock className="w-4 h-4" />}</span>
        <div className="min-w-0 flex-1">
          <p className="text-[12.5px] font-semibold" style={{ color: "var(--sos-text-1)" }}>{anyone ? `Anyone with the link · ${ROLES[anyone.role] || anyone.role}` : "Restricted"}</p>
          <p className="text-[11px]" style={{ color: "var(--sos-text-3)" }}>{anyone ? "Clients can open it without signing in." : "Only people added below can open it."}</p>
        </div>
        <button type="button" disabled={busy || perms === null} onClick={() => act(anyone ? { mode: "restricted" } : { mode: "anyone", role: "reader" })} className="h-8 px-3 rounded-full text-[12px] font-semibold shrink-0 disabled:opacity-50" style={{ background: "var(--sos-surface)", color: "var(--sos-text-1)", boxShadow: "inset 0 0 0 1px var(--sos-border)" }}>{anyone ? "Restrict" : "Make public"}</button>
      </div>
      <button type="button" onClick={async () => { const ok = await copyText(file.webViewLink || ""); pushToast?.(ok ? "Link copied" : "Couldn't copy", ok ? "success" : "warn"); }} className="w-full h-9 mb-3 rounded-full text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 text-white" style={{ background: "var(--sos-primary-fill)" }}><Copy className="w-3.5 h-3.5" /> Copy link</button>

      <p className="text-[11px] font-bold uppercase tracking-[0.1em] mb-1.5" style={{ color: "var(--sos-text-3)" }}>Add people</p>
      <div className="flex items-center gap-1.5 mb-1.5">
        <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="client@email.com" type="email" className="flex-1 min-w-0 h-9 rounded-full px-3 text-[12.5px] outline-none border" style={{ background: "var(--sos-surface)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" }} />
        <select value={role} onChange={(e) => setRole(e.target.value)} className="h-9 rounded-full px-2 text-[12px] outline-none border" style={{ background: "var(--sos-surface)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" }}>
          <option value="reader">Viewer</option><option value="commenter">Commenter</option><option value="writer">Editor</option>
        </select>
        <button type="button" disabled={busy || !email.includes("@")} onClick={async () => { await act({ mode: "email", email, role, notify }); setEmail(""); }} className="h-9 w-9 rounded-full grid place-items-center text-white disabled:opacity-40" style={{ background: "var(--sos-primary-fill)" }} aria-label="Add person"><UserPlus className="w-4 h-4" /></button>
      </div>
      <label className="flex items-center gap-1.5 text-[11.5px] mb-3" style={{ color: "var(--sos-text-2)" }}><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> Let them know by email (from Google)</label>

      <p className="text-[11px] font-bold uppercase tracking-[0.1em] mb-1.5" style={{ color: "var(--sos-text-3)" }}>Who has access</p>
      <ul className="max-h-48 overflow-y-auto sos-scroll-thin space-y-1">
        {perms === null ? <li className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>Loading…</li> : perms.filter((p) => p.type !== "anyone").map((p) => (
          <li key={p.id} className="flex items-center gap-2 text-[12px]">
            <span className="truncate flex-1" style={{ color: "var(--sos-text-1)" }}>{p.displayName || p.emailAddress || p.type}{p.emailAddress && p.displayName ? <span style={{ color: "var(--sos-text-3)" }}> · {p.emailAddress}</span> : null}</span>
            <span style={{ color: "var(--sos-text-3)" }}>{ROLES[p.role] || p.role}</span>
            {p.role !== "owner" && <button type="button" disabled={busy} onClick={() => remove(p)} className="p-1 rounded-full" style={{ color: "var(--sos-danger-text)" }} aria-label="Remove access"><X className="w-3.5 h-3.5" /></button>}
          </li>
        ))}
      </ul>
    </Modal>
  );
};

const DeliverDialog: React.FC<{ account: Account; file: DFile; currentProjectId?: string | null; onClose: () => void; onShared: (f: DFile) => void }> = ({ account, file, currentProjectId, onClose, onShared }) => {
  const { projects, pushToast } = useStudioOS() as any;
  const live = useMemo(() => (projects || []).filter((p: any) => !p.archived_at), [projects]);
  const [projectId, setProjectId] = useState<string>(currentProjectId || live[0]?.id || "");
  const [title, setTitle] = useState(file.name.replace(/\.[a-z0-9]{2,5}$/i, ""));
  const [makePublic, setMakePublic] = useState(true);
  const [showClient, setShowClient] = useState(false);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!supabase || !projectId || !title.trim()) return;
    setBusy(true);
    try {
      let f = file;
      if (makePublic) { const r = await studioApi<{ file: DFile }>("/api/studio-os/drive/share", { body: { account_id: account.id, file_id: file.id, mode: "anyone", role: "reader" } }); f = r.file; onShared(f); }
      const { error } = await supabase.from("studio_deliverables").insert({ project_id: projectId, title: title.trim(), url: f.webViewLink, version: "v1", shared_with_client: showClient });
      if (error) throw new Error(error.message);
      const p = live.find((x: any) => x.id === projectId);
      pushToast?.(`Added to ${p?.code || "project"} deliverables${showClient ? " — visible to the client" : ""}`, "success");
      onClose();
    } catch (e: any) { pushToast?.(e.message, "warn"); } finally { setBusy(false); }
  };
  const field = { background: "var(--sos-surface)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" };
  return (
    <Modal title="Add to deliverables" onClose={onClose}>
      <div className="space-y-2.5">
        <label className="block"><span className="block text-[11.5px] font-semibold mb-1" style={{ color: "var(--sos-text-2)" }}>Project</span>
          <select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="w-full h-9 rounded-xl px-2.5 text-[12.5px] outline-none border" style={field}>
            {live.map((p: any) => <option key={p.id} value={p.id}>{p.code} — {p.title}</option>)}
          </select>
        </label>
        <label className="block"><span className="block text-[11.5px] font-semibold mb-1" style={{ color: "var(--sos-text-2)" }}>Title</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} className="w-full h-9 rounded-xl px-2.5 text-[12.5px] outline-none border" style={field} />
        </label>
        <label className="flex items-start gap-2 text-[12px]" style={{ color: "var(--sos-text-1)" }}><input type="checkbox" className="mt-0.5" checked={makePublic} onChange={(e) => setMakePublic(e.target.checked)} /> <span>Anyone with the link can view<span className="block text-[11px]" style={{ color: "var(--sos-text-3)" }}>So the client can open it without a Google account.</span></span></label>
        <label className="flex items-center gap-2 text-[12px]" style={{ color: "var(--sos-text-1)" }}><input type="checkbox" checked={showClient} onChange={(e) => setShowClient(e.target.checked)} /> Show it to the client in their portal now</label>
        <button type="button" disabled={busy || !projectId || !title.trim()} onClick={save} className="w-full h-9 rounded-full text-[12.5px] font-semibold text-white inline-flex items-center justify-center gap-1.5 disabled:opacity-50" style={{ background: "var(--sos-primary-fill)" }}>
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />} Add deliverable
        </button>
      </div>
    </Modal>
  );
};

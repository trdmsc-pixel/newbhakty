import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, HardDrive, RefreshCw, TriangleAlert } from "lucide-react";
import { format, parseISO } from "date-fns";
import { studioApi } from "../api";
import { useStudioOS } from "../StudioOSContext";
import { DriveRoom } from "../editSuite/DriveRoom";
import { ThemedSelect } from "../../components/ThemedSelect";

type StoredFile = { bucket: string; path: string; size: number; at: string };
type Overview = { files: StoredFile[]; supabase: { db_bytes: number; file_bytes: number; file_count: number } | null };

const DB_LIMIT = 500 * 1024 * 1024, FILE_LIMIT = 1024 * 1024 * 1024, WARN_AT = 0.7, PAGE = 25;
const size = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
const UUID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i;

function sourceOf(f: StoredFile): string {
  if (f.bucket === "images" || f.bucket === "videos") return f.path.startsWith("studio-refs/") ? "References" : "Workspace results";
  return { "studio-review": "Client review", "client-uploads": "Client uploads", "studio-scripts": "Scripts", "studio-receipts": "Receipts", "studio-os-backups": "Backups", "chat-media": "Website chat" }[f.bucket] || "Other";
}

const Meter: React.FC<{ label: string; used: number; limit: number }> = ({ label, used, limit }) => {
  const share = used / limit, high = share >= WARN_AT;
  return (
    <div className="sos-tile p-4 space-y-2">
      <div className="flex items-baseline justify-between gap-3 text-[13px]">
        <span style={{ color: "var(--sos-text-2)" }}>{label}</span>
        <span className="font-semibold sos-tabular" style={{ color: high ? "var(--sos-amber)" : "var(--sos-text-1)" }}>{Math.round(share * 100)}%</span>
      </div>
      <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round(share * 100))} className="h-2 rounded-full overflow-hidden" style={{ background: "var(--sos-surface-2)" }}>
        <div className="h-full rounded-full" style={{ width: `${Math.min(100, share * 100)}%`, background: high ? "var(--sos-amber)" : "var(--sos-primary)" }} />
      </div>
      <p className="text-[12px] sos-tabular" style={{ color: "var(--sos-text-3)" }}>{size(used)} of {size(limit)}</p>
    </div>
  );
};

/** Settings → Storage: every stored file with where it came from, its size and project, and how full the database plan is. */
export const StorageSettings: React.FC = () => {
  const { projects, clients } = useStudioOS();
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState("");
  const [shown, setShown] = useState(PAGE);

  const load = useCallback(async () => {
    setBusy(true); setError("");
    try { setData(await studioApi<Overview>("/api/files/overview")); } catch (e) { setError(e instanceof Error ? e.message : "Storage could not be read."); } finally { setBusy(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const rows = useMemo(() => {
    const names = new Map<string, string>();
    for (const c of clients) names.set(c.id, c.name);
    for (const p of projects) names.set(p.id, p.title || p.code);
    return (data?.files || []).map((f) => {
      const owner = f.path.split("/").find((s) => UUID.test(s) && names.has(s));
      return { ...f, source: sourceOf(f), owner: owner ? names.get(owner)! : "", name: f.path.split("/").pop()! };
    }).sort((a, b) => b.size - a.size);
  }, [data, projects, clients]);
  const groups = useMemo(() => {
    const m = new Map<string, { n: number; bytes: number }>();
    for (const r of rows) { const g = m.get(r.source) || { n: 0, bytes: 0 }; g.n++; g.bytes += r.size; m.set(r.source, g); }
    return [...m].sort((a, b) => b[1].bytes - a[1].bytes);
  }, [rows]);
  const list = source ? rows.filter((r) => r.source === source) : rows;
  const total = rows.reduce((s, r) => s + r.size, 0);
  const backup = rows.filter((r) => r.source === "Backups").sort((a, b) => b.name.localeCompare(a.name))[0];
  const db = data?.supabase;
  const high = db ? Math.max(db.db_bytes / DB_LIMIT, db.file_bytes / FILE_LIMIT) >= WARN_AT : false;

  return (
    <section className="sos-card p-5 md:p-6 space-y-4" aria-busy={busy}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="sos-display text-[18px] font-semibold flex items-center gap-2" style={{ color: "var(--sos-text-1)" }}>
            <HardDrive className="w-4 h-4" style={{ color: "var(--sos-primary)" }} /> Storage
          </h3>
          <p className="text-[13px] mt-0.5" style={{ color: "var(--sos-text-2)" }}>Files, the database and sign-in are kept on Hostinger</p>
        </div>
        <button type="button" onClick={() => void load()} disabled={busy} aria-label="Refresh storage" className="shrink-0 w-11 h-11 rounded-[12px] inline-flex items-center justify-center disabled:opacity-50" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }}>
          <RefreshCw className={`w-4 h-4 ${busy ? "animate-spin" : ""}`} />
        </button>
      </div>
      {error && <p role="alert" className="text-[13px]" style={{ color: "var(--sos-red)" }}>{error}</p>}
      {high && (
        <p className="sos-tile p-3 flex items-start gap-2 text-[13px]" style={{ color: "var(--sos-text-1)" }}>
          <TriangleAlert className="w-4 h-4 shrink-0 mt-0.5" style={{ color: "var(--sos-amber)" }} /> Supabase is over 70% full. Free some space or move to a larger plan before it reaches the limit.
        </p>
      )}
      {data && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sos-tile p-4 space-y-1">
              <p className="text-[13px]" style={{ color: "var(--sos-text-2)" }}>On Hostinger</p>
              <p className="text-[22px] font-semibold sos-tabular" style={{ color: "var(--sos-text-1)" }}>{size(total)}</p>
              <p className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>{rows.length} files{backup ? `, last backup ${backup.name.slice(10, 20)}` : ""}</p>
            </div>
            {db && <Meter label="Supabase database" used={db.db_bytes} limit={DB_LIMIT} />}
            {db && <Meter label="Old files in Supabase" used={db.file_bytes} limit={FILE_LIMIT} />}
          </div>
          <DriveRoom size={size} onFreed={() => void load()} />
          <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="w-full min-h-[44px] flex items-center justify-between gap-3 text-left text-[14px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
            All files <ChevronDown className={`w-5 h-5 transition-transform ${open ? "rotate-180" : ""}`} style={{ color: "var(--sos-text-3)" }} />
          </button>
          {open && (
            <div className="space-y-3">
              <ThemedSelect value={source} onChange={(e) => { setSource(e.target.value); setShown(PAGE); }} aria-label="Show files from" className="w-full sm:w-72 h-11 px-3 rounded-[12px] border text-[13px]" style={{ background: "var(--sos-surface-2)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" }}>
                <option value="">Everything ({size(total)})</option>
                {groups.map(([g, v]) => <option key={g} value={g}>{g} ({v.n}, {size(v.bytes)})</option>)}
              </ThemedSelect>
              <ul className="space-y-1.5">
                {list.slice(0, shown).map((r) => (
                  <li key={`${r.bucket}/${r.path}`} className="sos-tile px-3 py-2.5 flex items-center gap-3 text-[13px]">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium" title={r.path} style={{ color: "var(--sos-text-1)" }}>{r.owner || r.name}</p>
                      <p className="truncate text-[12px]" style={{ color: "var(--sos-text-3)" }}>{r.source}, {format(parseISO(r.at), "d MMM yyyy")}{r.owner ? `, ${r.name}` : ""}</p>
                    </div>
                    <span className="shrink-0 sos-tabular" style={{ color: "var(--sos-text-2)" }}>{size(r.size)}</span>
                  </li>
                ))}
              </ul>
              {!list.length && <p className="text-[13px]" style={{ color: "var(--sos-text-3)" }}>No files yet. Uploads and results will appear here.</p>}
              {list.length > shown && <button type="button" onClick={() => setShown((n) => n + 100)} className="sos-pill-btn h-11 px-5 text-[13px] font-semibold" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }}>Show more</button>}
            </div>
          )}
        </>
      )}
    </section>
  );
};

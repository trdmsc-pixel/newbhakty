/** Settings, Storage: full-size Workspace files that are whole in Google Drive may leave Hostinger. Checked first, removed only on a clear yes. */
import React, { useCallback, useEffect, useState } from "react";
import { Check, TriangleAlert } from "lucide-react";
import { studioApi } from "../api";
import { Modal } from "../components/GoogleDrive";
import { BASE, send } from "./data";
import "./editSuite.css";

type Kind = "pictures" | "videos";
type Sum = { kind: Kind; files: number; bytes: number }[];
interface Space { checked: { at: string; whole: Sum; problems: number } | null; left: number; away: { files: number; bytes: number }; can?: Sum; more?: number; freed?: { files: number; bytes: number } }
const NAME: Record<Kind, string> = { pictures: "Pictures", videos: "Videos" };
const files = (n: number) => `${n} ${n === 1 ? "file" : "files"}`;

export const DriveRoom: React.FC<{ size: (b: number) => string; onFreed: () => void }> = ({ size, onFreed }) => {
  const [now, setNow] = useState<Space | null>(null), [run, setRun] = useState(""), [error, setError] = useState(""), [ask, setAsk] = useState(false), [kinds, setKinds] = useState<Kind[]>(["pictures", "videos"]), [said, setSaid] = useState("");
  const load = useCallback(() => studioApi<Space>(`${BASE}/space`).then(setNow, (e) => setError(e.message)), []);
  useEffect(() => { void load(); }, [load]);
  const work = async (what: () => Promise<void>) => { setError(""); setSaid(""); try { await what(); } catch (e: any) { setError(e.message); } finally { setRun(""); await load(); } };
  const check = () => work(async () => { setRun("Checking"); let r = await send<Space>("space-check", { fresh: true }); while (r.left) { setRun(`Checking, ${files(r.left)} left`); r = await send<Space>("space-check", {}); } });
  const free = () => { setAsk(false); return work(async () => {
    setRun("Removing"); let n = 0, b = 0, r: Space;
    do { r = await send<Space>("space-free", { kinds, sure: true }); n += r.freed!.files; b += r.freed!.bytes; setRun(`Removing, ${files(r.more || 0)} left`); } while (r.more);
    setSaid(`${files(n)} removed from Hostinger, ${size(b)} free again`); onFreed();
  }); };
  if (!now) return error ? <p role="alert" className="text-[13px]" style={{ color: "var(--sos-red)" }}>{error}</p> : null;
  const can = now.can || [], total = can.reduce((n, x) => n + x.files, 0), ready = now.checked?.whole.filter((x) => x.files) || [], picked = ready.filter((x) => kinds.includes(x.kind)), n = picked.reduce((a, x) => a + x.files, 0), b = picked.reduce((a, x) => a + x.bytes, 0);
  return <section className="sos-tile es-room" aria-label="Originals in Google Drive" aria-busy={Boolean(run)}>
    <div><h4>Originals in Google Drive</h4><p>Full-size Workspace files that are saved in Drive can leave Hostinger. Small copies of pictures stay, so screens stay quick. Everything clients or the website show is kept here.</p></div>
    {now.away.files > 0 && <p>{files(now.away.files)} in Drive only, {size(now.away.bytes)} saved on Hostinger</p>}
    {!total ? <p>{now.away.files ? "Nothing more to move" : "Nothing to move yet. Files over 1 MB appear here once they are saved to Drive."}</p>
      : ready.length ? <fieldset disabled={Boolean(run)}><legend><Check aria-hidden />Drive copies match</legend>
        {ready.map((x) => <label key={x.kind}><input type="checkbox" checked={kinds.includes(x.kind)} onChange={(e) => setKinds((k) => (e.target.checked ? [...k, x.kind] : k.filter((y) => y !== x.kind)))} /><span>{NAME[x.kind]}{x.kind === "videos" && <small>They play from Drive and may start a little slower</small>}</span><b>{files(x.files)}, {size(x.bytes)}</b></label>)}</fieldset>
      : <ul>{can.filter((x) => x.files).map((x) => <li key={x.kind}><span>{NAME[x.kind]}</span><b>{files(x.files)}, {size(x.bytes)}</b></li>)}</ul>}
    {Boolean(now.checked?.problems) && <p className="es-room-warn"><TriangleAlert aria-hidden />{files(now.checked!.problems)} did not match and will stay on Hostinger</p>}
    {error && <p role="alert" className="es-room-warn"><TriangleAlert aria-hidden />{error}</p>}
    <p role="status">{run || said}</p>
    {total > 0 && <div className="es-room-acts">{ready.length > 0 && <button type="button" className="es-room-main" disabled={Boolean(run) || !n} onClick={() => setAsk(true)}>Remove from Hostinger</button>}<button type="button" className={ready.length ? "es-room-quiet" : "es-room-main"} disabled={Boolean(run)} onClick={() => void check()}>{ready.length ? "Check again" : "Check Drive copies"}</button></div>}
    {ask && <Modal title="Remove originals from Hostinger" onClose={() => setAsk(false)}><div className="es es-pair"><p>{files(n)}, {size(b)}, will be kept in Google Drive only. Each one is checked once more before it goes. Keep them in Drive: if one is deleted there for good, only its small copy is left.</p><button type="button" className="es-btn es-main es-wide" onClick={() => void free()}>Remove {files(n)} from Hostinger</button><button type="button" className="es-quiet" onClick={() => setAsk(false)}>Keep them here</button></div></Modal>}
  </section>;
};

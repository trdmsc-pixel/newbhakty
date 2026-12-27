/** Settings, Storage: full-size Workspace files that are whole in Google Drive are swapped for light copies on Hostinger. Checked first, done only on a clear yes. */
import React, { useCallback, useEffect, useState } from "react";
import { Check, TriangleAlert } from "lucide-react";
import { studioApi } from "../api";
import { Modal } from "../components/GoogleDrive";
import { BASE, send } from "./data";
import "./editSuite.css";

type Kind = "pictures" | "videos";
type Sum = { kind: Kind; files: number; bytes: number }[];
interface Space { checked: { at: string; whole: Sum; problems: number; heavy: number } | null; left: number; away: { files: number; bytes: number }; can?: Sum; more?: number; freed?: { files: number; bytes: number } }
const NAME: Record<Kind, string> = { pictures: "Pictures", videos: "Videos" };
const files = (n: number) => `${n} ${n === 1 ? "file" : "files"}`;

export const DriveRoom: React.FC<{ size: (b: number) => string; onFreed: () => void }> = ({ size, onFreed }) => {
  const [now, setNow] = useState<Space | null>(null), [run, setRun] = useState(""), [error, setError] = useState(""), [ask, setAsk] = useState(false), [kinds, setKinds] = useState<Kind[]>(["pictures", "videos"]), [said, setSaid] = useState("");
  const load = useCallback(() => studioApi<Space>(`${BASE}/space`).then(setNow, (e) => setError(e.message)), []);
  useEffect(() => { void load(); }, [load]);
  const work = async (what: () => Promise<void>) => { setError(""); setSaid(""); try { await what(); } catch (e: any) { setError(e.message); } finally { setRun(""); await load(); } };
  const check = () => work(async () => { setRun("Checking"); let r = await send<Space>("space-check", { fresh: true }); while (r.left) { setRun(`Checking, ${files(r.left)} left`); r = await send<Space>("space-check", {}); } });
  const free = () => { setAsk(false); return work(async () => {
    setRun("Making light copies"); let n = 0, b = 0, r: Space;
    do { r = await send<Space>("space-free", { kinds, sure: true }); n += r.freed!.files; b += r.freed!.bytes; setRun(`Making light copies, ${files(r.more || 0)} left`); } while (r.more);
    setSaid(`${files(n)} optimised, ${size(b)} of full-size files removed from Hostinger`); onFreed();
  }); };
  if (!now) return error ? <p role="alert" className="text-[13px]" style={{ color: "var(--sos-red)" }}>{error}</p> : null;
  const can = now.can || [], total = can.reduce((n, x) => n + x.files, 0), ready = now.checked?.whole.filter((x) => x.files) || [], picked = ready.filter((x) => kinds.includes(x.kind)), n = picked.reduce((a, x) => a + x.files, 0), b = picked.reduce((a, x) => a + x.bytes, 0);
  return <section className="sos-tile es-room" aria-label="Optimise for Hostinger" aria-busy={Boolean(run)}>
    <div><h4>Optimise for Hostinger</h4><p>Hostinger keeps a light copy of each Workspace picture and video, and Google Drive keeps the full-size file. Studio OS shows the light copy. Download always gives the full-size file. Files that clients or the website show stay full-size here.</p></div>
    {now.away.files > 0 && <p>{files(now.away.files)} optimised. {size(now.away.bytes)} of full-size files are in Drive only</p>}
    {!total ? <p>{now.away.files ? "Everything is optimised" : "Nothing to optimise yet. Files over 1 MB appear here once they are saved to Drive."}</p>
      : ready.length ? <fieldset disabled={Boolean(run)}><legend><Check aria-hidden />Drive copies match</legend>
        {ready.map((x) => <label key={x.kind}><input type="checkbox" checked={kinds.includes(x.kind)} onChange={(e) => setKinds((k) => (e.target.checked ? [...k, x.kind] : k.filter((y) => y !== x.kind)))} /><span>{NAME[x.kind]}<small>{x.kind === "videos" ? "A light MP4 stays, up to 1280 pixels" : "Light copies stay, up to 2400 pixels"}</small></span><b>{files(x.files)}, {size(x.bytes)}</b></label>)}</fieldset>
      : <ul>{can.filter((x) => x.files).map((x) => <li key={x.kind}><span>{NAME[x.kind]}</span><b>{files(x.files)}, {size(x.bytes)}</b></li>)}</ul>}
    {Boolean(now.checked?.problems) && <p className="es-room-warn"><TriangleAlert aria-hidden />{files(now.checked!.problems)} did not match and will stay on Hostinger</p>}
    {Boolean(now.checked?.heavy) && <p className="es-room-warn"><TriangleAlert aria-hidden />No light copy could be made of {files(now.checked!.heavy)}, so {now.checked!.heavy === 1 ? "it stays" : "they stay"} full-size on Hostinger</p>}
    {error && <p role="alert" className="es-room-warn"><TriangleAlert aria-hidden />{error}</p>}
    <p role="status">{run || said}</p>
    {total > 0 && <div className="es-room-acts">{ready.length > 0 && <button type="button" className="es-room-main" disabled={Boolean(run) || !n} onClick={() => setAsk(true)}>Optimise for Hostinger</button>}<button type="button" className={ready.length ? "es-room-quiet" : "es-room-main"} disabled={Boolean(run)} onClick={() => void check()}>{ready.length ? "Check again" : "Check Drive copies"}</button></div>}
    {ask && <Modal title="Optimise for Hostinger" onClose={() => setAsk(false)}><div className="es es-pair"><p>{files(n)}, {size(b)}. Each one gets a light copy on Hostinger. Then its Drive copy is checked once more, and the full-size file is removed from Hostinger. Keep the full-size files in Drive: if one is deleted there for good, only the light copy is left.</p><button type="button" className="es-btn es-main es-wide" onClick={() => void free()}>Optimise {files(n)}</button><button type="button" className="es-quiet" onClick={() => setAsk(false)}>Not now</button></div></Modal>}
  </section>;
};

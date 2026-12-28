/** In Edit Suite: everything made in Workspace for this project, ready to join the footage. */
import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Loader2, TriangleAlert } from "lucide-react";
import { PreviewImg } from "../../components/PreviewImg";
import { studioApi } from "../api";
import { Modal, portalRoot } from "../components/GoogleDrive";
import { VideoPoster } from "../components/MediaLibrary";
import { BASE, type Item, type Library, type Part, type Saved } from "./data";
import { GROUPS, type Group } from "./groups";

const PLACES: [Part, string][] = [["raw", "Raw footage"], ["assets", "Assets"], ["references", "References"]];
export const Picture: React.FC<{ i: Item }> = ({ i }) => (i.video ? <VideoPoster src={i.url} thumb={i.thumb || undefined} className="es-shot" /> : <PreviewImg url={i.url} width={320} alt="" className="es-shot" />);
export function useLibrary(project: string) {
  const [lib, setLib] = useState<Library | null>(null), [error, setError] = useState("");
  useEffect(() => { let on = true; setLib(null); setError(""); studioApi<Library>(`${BASE}/library?project=${project}`).then((r) => on && setLib(r), (e) => on && setError(e.message)); return () => { on = false; }; }, [project]);
  return { lib, error };
}
export const Shelf: React.FC<{ lib: Library; episode: number; start?: Part; first?: string; saves: Saved[]; busy: boolean; onAdd: (urls: string[], part: Part) => Promise<boolean>; onClose: () => void }> = ({ lib, episode, start, first, saves, busy, onAdd, onClose }) => {
  const mine = lib.items.filter((i) => i.episode === episode).length;
  const [group, setGroup] = useState<Group | "all">("all"), [whole, setWhole] = useState(!mine || !lib.episodes), [picked, setPicked] = useState<string[]>(first ? [first] : []);
  const [to, setTo] = useState<Part | null>(start || null), [shown, setShown] = useState(60);
  const scope = useMemo(() => (whole || !lib.episodes ? lib.items : lib.items.filter((i) => i.episode === episode)), [lib, whole, episode]);
  const list = group === "all" ? scope : scope.filter((i) => i.group === group);
  // Clips are footage, pictures are assets, unless told otherwise.
  const chosen = lib.items.filter((i) => picked.includes(i.url)), part: Part = to || (chosen.length && chosen.every((i) => i.video) ? "raw" : "assets");
  const inside = new Set(saves.filter((s) => s.part === part && s.episode === episode && s.state === "saved").map((s) => s.url));
  return createPortal(<Modal wide title="Media from Workspace" onClose={onClose}><div className="es es-shelf">
    {lib.episodes > 0 && <div className="es-seg" role="group" aria-label="Which files"><button type="button" aria-pressed={!whole} onClick={() => setWhole(false)}>This episode</button><button type="button" aria-pressed={whole} onClick={() => setWhole(true)}>Whole project</button></div>}
    <div className="es-chips" role="group" aria-label="Type">{(["all", ...GROUPS] as const).map((g) => { const n = g === "all" ? scope.length : scope.filter((i) => i.group === g).length; return n || g === "all" ? <button key={g} type="button" aria-pressed={group === g} onClick={() => { setGroup(g); setShown(60); }}>{g === "all" ? "All" : g} {n}</button> : null; })}</div>
    <div className="es-grid">{list.slice(0, shown).map((i) => { const on = picked.includes(i.url); return <button key={i.url} type="button" aria-pressed={on} title={i.name} onClick={() => setPicked((p) => (on ? p.filter((u) => u !== i.url) : [...p, i.url]))}><span className="es-pic"><Picture i={i} />{on && <Check aria-hidden />}</span><b>{i.name}</b><small>{[lib.episodes && whole ? (i.episode ? `Episode ${i.episode}` : "Whole series") : "", inside.has(i.url) ? "Already there" : i.approved ? "Approved" : i.group].filter(Boolean).join(", ")}</small></button>; })}
      {!list.length && <p className="es-lead">Nothing of this type yet</p>}
      {list.length > shown && <div className="es-grid-more"><button type="button" className="es-quiet" onClick={() => setShown((n) => n + 60)}>Show {Math.min(60, list.length - shown)} more</button></div>}</div>
    <div className="es-foot"><div className="es-seg" role="group" aria-label="Add to">{PLACES.map(([p, name]) => <button key={p} type="button" aria-pressed={part === p} onClick={() => setTo(p)}>{name}</button>)}</div>
      <button type="button" className="es-btn es-main" disabled={!picked.length || busy} onClick={async () => { if (await onAdd(picked, part)) onClose(); }}>{busy && <Loader2 className="animate-spin" aria-hidden />}{picked.length ? `Add ${picked.length} ${picked.length === 1 ? "file" : "files"}` : "Choose files"}</button></div>
  </div></Modal>, portalRoot());
};
export const ShelfError: React.FC<{ text: string }> = ({ text }) => <p className="es-warn"><TriangleAlert aria-hidden /><span>{text}</span></p>;

/**
 * The Workspace layout of the "Light Table" theme: an editor's light table.
 *   Reel  — every shot of the project as one small frame, in order; the colour says where it stands.
 *   Shots — the list, sorted by what each shot needs next (lib/shotOrder). On narrow screens it lies down as a strip.
 *   Sheet — all shots as a contact sheet.
 * An approved shot carries a pencil circle, the way an editor marks the picked frame on a contact sheet.
 * Everything here only shows and picks shots; the data and the actions stay in WorkspaceScreen.
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownWideNarrow, ArrowRight, Film, Image as ImageIcon, LayoutGrid, ListOrdered, RectangleHorizontal, Search, X } from "lucide-react";
import { PreviewImg } from "../../components/PreviewImg";
import { isImageUrl } from "../../lib/imagePreview";
import { isVideoUrl, VideoPoster, type LibItem } from "./MediaLibrary";
import { studioVideoPreview } from "./studioVideoPreview";
import { groupShots, nextForYou, type ShotGroup, type ShotIn, type ShotPlace } from "../lib/shotOrder";
import "./cutting-room.css";

export interface CutShot extends ShotIn { code: string; title: string; kind: "image" | "video"; percent?: number | null; beat?: string; frame?: LibItem }

/** One loop drawn by hand: it overshoots its own start, like a wax pencil does. */
export const PencilCircle: React.FC = () => (
  <svg className="cut-pencil" viewBox="0 0 100 60" preserveAspectRatio="none" aria-hidden="true">
    <path d="M22 7C48 1 88 4 95 24c5 17-16 31-47 32C19 57 2 46 4 29 6 13 27 4 58 4c13 0 23 2 30 6" />
  </svg>
);

export const ShotFrame: React.FC<{ shot: Pick<CutShot, "frame" | "kind" | "state">; width?: number }> = ({ shot, width = 160 }) => {
  const it = shot.frame;
  const Icon = shot.kind === "video" ? Film : ImageIcon;
  return (
    <span className="cut-frame" data-empty={it ? undefined : ""}>
      {!it ? <Icon aria-hidden="true" />
        : isVideoUrl(it.url, it.kind) ? <VideoPoster src={it.url} thumb={studioVideoPreview(it.url)?.poster || (it.thumb === it.url ? undefined : it.thumb)} />
        : isImageUrl(it.thumb || it.url) ? <PreviewImg url={it.thumb || it.url} width={width} className="w-full h-full" />
        : <img src={it.thumb || it.url} alt="" loading="lazy" decoding="async" />}
    </span>
  );
};

const short = (code: string) => code.split("-").pop() || code;

/** The whole project at a glance; each frame opens its shot. */
export const CutReel: React.FC<{ shots: CutShot[]; groups: ShotGroup[]; openId: string | null; onOpen: (index: number) => void }> = ({ shots, groups, openId, onOpen }) => {
  const groupOf = useMemo(() => new Map(groups.flatMap((g) => g.shots.map((s) => [s.id, g.id] as const))), [groups]);
  if (!shots.length) return null;
  const n = (id: string) => groups.find((g) => g.id === id)?.shots.length || 0;
  const parts = [[n("you"), "need you", "you"], [n("running"), "generating", "running"], [n("ready") + n("draft"), "to generate", "ready"], [n("approved"), "approved", "approved"]] as const;
  return (
    <div className="cut-reel" data-no-swipe>
      <div className="cut-reel-frames" data-many={shots.length > 60 ? "" : undefined} aria-hidden="true">
        {shots.map((s, i) => <button key={s.id} type="button" tabIndex={-1} data-group={groupOf.get(s.id)} data-open={s.id === openId ? "" : undefined} title={`${short(s.code)} ${s.title}`} onClick={() => onOpen(i)} />)}
      </div>
      <p>{parts.filter((p) => p[0] > 0).map(([count, label, id]) => <span key={id} data-group={id}><b>{count}</b> {label}</span>)}</p>
    </div>
  );
};

const Row: React.FC<{ shot: CutShot; place: ShotPlace; open: boolean; onOpen: () => void }> = ({ shot, place, open, onOpen }) => (
  <button type="button" className="cut-row" data-group={place.group} data-shot={shot.id} aria-current={open ? "true" : undefined} onClick={onOpen} title={`${shot.code} · ${shot.title}`}>
    <span className="cut-row-frame"><ShotFrame shot={shot} />{place.group === "approved" && <PencilCircle />}</span>
    <span className="cut-row-text">
      <span className="cut-row-title">{shot.title}</span>
      <span className="cut-row-note"><span className="cut-code">{short(shot.code)}{shot.beat && ` B${shot.beat}`}</span>{place.group === "running" && shot.percent ? `${place.reason} ${Math.round(shot.percent)}%` : place.reason}</span>
    </span>
  </button>
);

export type CutView = "pages" | "list";
export type CutSort = "needs" | "order";

/** The shot list. `order` hands the visible order back, so the arrow keys follow what is on screen. */
export const CutShots: React.FC<{
  shots: CutShot[]; groups: ShotGroup[]; openId: string | null; onOpen: (index: number) => void;
  sort: CutSort; onSort: (s: CutSort) => void; view: CutView; onView: (v: CutView) => void;
  /** Phone: the filters stand in the heading's place, so one row holds everything. */
  lead?: React.ReactNode;
}> = ({ shots, groups, openId, onOpen, sort, onSort, view, onView, lead }) => {
  const [q, setQ] = useState("");
  const [finding, setFinding] = useState(false);
  const [shut, setShut] = useState<Record<string, boolean>>({ approved: true });
  const box = useRef<HTMLDivElement>(null);
  const hit = (s: CutShot) => !q.trim() || `${s.code} ${s.title}`.toLowerCase().includes(q.trim().toLowerCase());
  const placeOf = useMemo(() => new Map(groups.flatMap((g) => g.shots.map((s) => [s.id, s] as const))), [groups]);
  const next = nextForYou(groups, openId);
  const waiting = groups.find((g) => g.id === "you")?.shots.length || 0;
  // Keep the open shot in sight without moving the page.
  useEffect(() => {
    const list = box.current, row = list?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!list || !row) return;
    const a = list.getBoundingClientRect(), b = row.getBoundingClientRect();
    if (b.top < a.top + 32) list.scrollTop += b.top - a.top - 40; else if (b.bottom > a.bottom) list.scrollTop += b.bottom - a.bottom + 12;
    if (b.left < a.left || b.right > a.right) list.scrollLeft += b.left - a.left - (a.width - b.width) / 2;
  }, [openId, sort, view]);
  const row = (p: ShotPlace) => { const s = shots[p.index]; return s && hit(s) ? <Row key={s.id} shot={s} place={p} open={view === "pages" && s.id === openId} onOpen={() => onOpen(p.index)} /> : null; };
  const none = q.trim() && !shots.some(hit);
  return (
    <aside className="cut-shots" aria-label="Shots" data-lead={lead ? "" : undefined} data-no-swipe>
      <div className="cut-shots-head">
        {finding ? (
          <label className="cut-find"><Search aria-hidden="true" />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a shot" aria-label="Find a shot" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setQ(""); setFinding(false); } }} />
            <button type="button" onClick={() => { setQ(""); setFinding(false); }} aria-label="Close search"><X /></button>
          </label>
        ) : <>
          {lead}<h2 className={lead ? "sr-only" : undefined}>Shots <span>{shots.length}</span></h2>
          <button type="button" className="cut-icon" onClick={() => setFinding(true)} aria-label="Find a shot" title="Find a shot"><Search /></button>
          <button type="button" className="cut-icon" onClick={() => onSort(sort === "needs" ? "order" : "needs")} aria-pressed={sort === "needs"} aria-label={sort === "needs" ? "Sorted by what needs you. Show in shot order" : "In shot order. Sort by what needs you"} title={sort === "needs" ? "Sorted by what needs you" : "In shot order"}>{sort === "needs" ? <ArrowDownWideNarrow /> : <ListOrdered />}</button>
          {lead ? <button type="button" className="cut-icon" onClick={() => onView(view === "pages" ? "list" : "pages")} aria-label={view === "pages" ? "Show the contact sheet" : "Show one shot"}>{view === "pages" ? <LayoutGrid /> : <RectangleHorizontal />}</button> : <span className="cut-switch" role="group" aria-label="View">
            <button type="button" aria-pressed={view === "pages"} onClick={() => onView("pages")} aria-label="One shot" title="One shot"><RectangleHorizontal /></button>
            <button type="button" aria-pressed={view === "list"} onClick={() => onView("list")} aria-label="Contact sheet" title="Contact sheet"><LayoutGrid /></button>
          </span>}
        </>}
      </div>
      {next && <button type="button" className="cut-next" onClick={() => onOpen(next.index)} title={shots[next.index]?.title}>
        <span><b>Next<u> for you</u></b><i>{short(shots[next.index]?.code || "")} {next.reason}</i></span><em>{waiting}</em><ArrowRight aria-hidden="true" />
      </button>}
      <div className="cut-shots-list sos-scroll-thin" ref={box}>
        {none ? <p className="cut-none">No shot matches “{q.trim()}”</p>
          : sort === "order" ? shots.map((s) => { const p = placeOf.get(s.id); return p ? row(p) : null; })
          : groups.map((g) => {
            const closed = !!shut[g.id] && !q.trim() && !g.shots.some((s) => s.id === openId) && groups.length > 1;
            return (
              <section key={g.id} className="cut-group" data-group={g.id}>
                <button type="button" className="cut-group-head" aria-expanded={!closed} onClick={() => setShut((v) => ({ ...v, [g.id]: !closed }))}><span>{g.label}</span><span>{g.shots.length}</span></button>
                {!closed && g.shots.map(row)}
              </section>
            );
          })}
      </div>
    </aside>
  );
};

/** Every shot side by side, in the same groups as the list. */
export const CutSheet: React.FC<{ shots: CutShot[]; groups: ShotGroup[]; sort: CutSort; openId: string | null; onOpen: (index: number) => void }> = ({ shots, groups, sort, openId, onOpen }) => {
  const placeOf = useMemo(() => new Map(groups.flatMap((g) => g.shots.map((s) => [s.id, s] as const))), [groups]);
  const cell = (p: ShotPlace) => {
    const s = shots[p.index];
    return (
      <button key={s.id} type="button" className="cut-cell" data-group={p.group} data-last={s.id === openId ? "" : undefined} onClick={() => onOpen(p.index)}>
        <span className="cut-cell-frame"><ShotFrame shot={s} width={320} />{p.group === "approved" && <PencilCircle />}</span>
        <span className="cut-row-title">{s.title}</span>
        <span className="cut-row-note"><span className="cut-code">{short(s.code)}{s.beat && ` B${s.beat}`}</span>{p.reason}</span>
      </button>
    );
  };
  if (sort === "order") return <div className="cut-sheet"><div className="cut-cells">{shots.map((s) => { const p = placeOf.get(s.id); return p ? cell(p) : null; })}</div></div>;
  return <div className="cut-sheet">{groups.map((g) => <section key={g.id}><h3>{g.label} <span>{g.shots.length}</span></h3><div className="cut-cells">{g.shots.map(cell)}</div></section>)}</div>;
};

/** The order the arrow keys and swipes follow: the same as the list on screen. */
export const visibleOrder = (groups: ShotGroup[], sort: CutSort) => (sort === "needs" ? groups.flatMap((g) => g.shots.map((s) => s.index)) : undefined);
export { groupShots };

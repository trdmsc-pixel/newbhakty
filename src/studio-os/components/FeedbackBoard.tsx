/**
 * Client feedback, shown the same way everywhere: project → section → the exact video or image → what was said.
 * Used by the Client feedback panel, the project's Client feedback tab and Files & versions.
 */
import React, { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowUpRight, Award, Check, ChevronDown, Clapperboard, FileText, Image as ImageIcon, Inbox, Loader2, MessageSquareText, Palette, Play, RotateCcw, Sparkles, Upload, type LucideIcon } from "lucide-react";
import type { ClientFeedbackItem, ClientFeedbackStatus } from "../lib/clientFeedback";
import { groupFeedback, isQuietApproval, momentsIn, SECTION_LABEL, SECTION_ORDER, type FeedbackItemGroup, type FeedbackPlace, type FeedbackSection, type PlacedAsset } from "../lib/feedbackPlacement";
import { feedbackStatusLabel, feedbackStatuses, feedbackTimecode } from "../screens/clientFeedbackPresentation";
import { ThemedSelect } from "../../components/ThemedSelect";
import { PreviewImg } from "../../components/PreviewImg";
import { thumbFor } from "../../review/ProjectThumb";
import { useStudioOS } from "../StudioOSContext";
import { useFocusFlash } from "../lib/focusFlash";
import { useProjectFeedback, useClientFeedback } from "./ClientFeedbackContext";
import type { StudioProject } from "../types";
import "../screens/client-feedback.css";
import "./feedback-board.css";

const SECTION_ICON: Record<FeedbackSection, LucideIcon> = { final: Award, draft: Clapperboard, creative: Palette, working: FileText, talk: MessageSquareText };
const PLACE_ICON: Record<FeedbackPlace["kind"], LucideIcon> = { file: Play, asset: ImageIcon, stage: Clapperboard, upload: Upload, request: Sparkles, talk: MessageSquareText };
const EASE = [0.22, 1, 0.36, 1] as const;
const day = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const when = (iso: string) => { const d = new Date(iso); return Number.isFinite(d.getTime()) ? day.format(d) : "Earlier"; };
const isOld = (e: ClientFeedbackItem) => e.id.startsWith("stage-note:");
const isOpen = (e: ClientFeedbackItem) => e.status !== "resolved" && !isQuietApproval(e);

export interface FeedbackActions {
  onStatus: (e: ClientFeedbackItem, s: ClientFeedbackStatus) => void | Promise<void>;
  onRead?: (e: ClientFeedbackItem, read: boolean) => void | Promise<void>;
  onOpen: (e: ClientFeedbackItem, how?: { source?: boolean }) => void | Promise<void>;
  /** Jump the open video to a moment; without it a moment opens the video. */
  onSeek?: (seconds: number) => void;
  select?: { on: boolean; has: (id: string) => boolean; toggle: (e: ClientFeedbackItem, on: boolean) => void; disabled?: boolean };
}

export const FeedbackThumb: React.FC<{ place: FeedbackPlace; large?: boolean }> = ({ place, large }) => {
  const [broken, setBroken] = useState(false);
  const Icon = PLACE_ICON[place.kind];
  const film = place.kind === "file" && place.url && !place.url.startsWith("storage://") ? thumbFor(place.url) : null;
  useEffect(() => setBroken(false), [place.url]);
  return (
    <span className={`fb-thumb${large ? " is-large" : ""}`} data-kind={place.kind}>
      {film?.kind === "img" && !broken ? <img src={film.src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
        : place.url?.startsWith("storage://") ? <PreviewImg url={place.url} width={large ? 360 : 160} className="fb-thumb-fill" />
        : <Icon size={large ? 22 : 18} aria-hidden="true" />}
      {film && !broken && <span className="fb-thumb-play" aria-hidden="true"><Play size={12} /></span>}
    </span>
  );
};

/** The client's words, with every moment they mention turned into a button. */
function Words({ text, onMoment }: { text: string; onMoment?: (seconds: number) => void }) {
  const [all, setAll] = useState(false);
  const long = text.length > 420 || (text.match(/\n/g)?.length ?? 0) > 5;
  const moments = onMoment ? momentsIn(text) : [];
  const parts: React.ReactNode[] = [];
  let from = 0;
  for (const m of moments) {
    parts.push(text.slice(from, m.at), <button key={m.at} type="button" className="fb-moment" onClick={() => onMoment!(m.seconds)} aria-label={`Go to ${m.label} in the video`}><Play size={10} aria-hidden="true" />{m.label}</button>);
    from = m.end;
  }
  parts.push(text.slice(from));
  return (
    <>
      <p className={`fb-words${long && !all ? " is-cut" : ""}`}>{parts}</p>
      {long && <button type="button" className="fb-link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show less" : "Show all"}</button>}
    </>
  );
}

export const FeedbackNote: React.FC<{ entry: ClientFeedbackItem; place: FeedbackPlace; here?: boolean } & FeedbackActions> = ({ entry: e, place, here, onStatus, onRead, onOpen, onSeek, select }) => {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const run = async (f: () => void | Promise<void>) => { if (busy) return; setBusy(true); setFailed(false); try { await f(); } catch { setFailed(true); } finally { setBusy(false); } };
  const old = isOld(e), done = e.status === "resolved", exact = feedbackTimecode(e.target?.timecode);
  const video = place.kind === "file";
  const moment = !video ? undefined : (s: number) => (onSeek ? onSeek(s) : void run(() => onOpen(e)));
  const source = e.kind === "message" ? "Reply in chat" : e.target?.kind === "gate" ? "Open stage" : null;
  return (
    <div className="fb-note" data-focus={`note:${e.id}`} data-unread={!e.readAt || undefined} data-done={done || undefined}>
      {select?.on && <input type="checkbox" className="fb-check" aria-label={`Select feedback on ${place.title}`} checked={select.has(e.id)} disabled={select.disabled || old} onChange={(x) => select.toggle(e, x.target.checked)} />}
      <div className="fb-note-main">
        <p className="fb-who">
          {!e.readAt && <span className="fb-new">New</span>}
          <b>{e.authorName || (old ? "Client, earlier" : e.clientName || "Client")}</b>
          {e.createdAt && <time dateTime={e.createdAt}>{when(e.createdAt)}</time>}
          {e.decision && <span className="fb-chip" data-tone={e.decision === "approved" || e.decision === "accepted" ? "ok" : "ask"}>{e.decision === "approved" ? "Approved" : e.decision === "accepted" ? "Accepted" : e.decision === "rejected" ? "Declined" : "Changes requested"}</span>}
          {exact && <button type="button" className="fb-moment" onClick={() => moment?.(e.target!.timecode!)}><Play size={10} aria-hidden="true" />{exact}</button>}
          {place.how === "message" && <span className="fb-chip" title="Sent as a chat message. Matched by the episode the client named.">From chat</span>}
        </p>
        {e.body ? <Words text={e.body} onMoment={moment} /> : <p className="fb-words is-empty">{e.kind === "upload" ? "Sent a file." : e.decision === "approved" ? "Approved with no notes." : "No note was added."}</p>}
        {failed && <p className="fb-failed" role="alert">That did not save. Try again.</p>}
        <div className="fb-tools">
          {!here && e.href && <button type="button" className="fb-link" onClick={() => void run(() => onOpen(e))}>{video ? "Open video" : place.kind === "asset" ? "Open image" : place.kind === "talk" ? "Open chat" : "Open"} <ArrowUpRight size={13} aria-hidden="true" /></button>}
          {source && !(place.kind === "talk" || place.kind === "stage") && <button type="button" className="fb-link" onClick={() => void run(() => onOpen(e, { source: true }))}>{source}</button>}
          {onRead && !old && <button type="button" className="fb-link is-quiet" disabled={busy} onClick={() => void run(() => onRead(e, !e.readAt))}>{e.readAt ? "Mark new" : "Mark read"}</button>}
        </div>
      </div>
      {!old && (
        <div className="fb-state">
          <motion.button type="button" className="fb-done" data-on={done || undefined} disabled={busy} whileTap={{ scale: 0.94 }} onClick={() => void run(() => onStatus(e, done ? "new" : "resolved"))} aria-label={done ? "Reopen this feedback" : "Mark this feedback done"}>
            {busy ? <Loader2 size={14} className="scf-spin" aria-hidden="true" /> : done ? <RotateCcw size={14} aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}{done ? "Reopen" : "Done"}
          </motion.button>
          {!done && (
            <ThemedSelect className="fb-stage" aria-label="Status" value={e.status} disabled={busy} onChange={(x) => { const next = x.target.value as ClientFeedbackStatus; if (next !== e.status && feedbackStatuses.includes(next)) void run(() => onStatus(e, next)); }}>
              {feedbackStatuses.map((s) => <option key={s} value={s}>{s === "resolved" ? "Done" : feedbackStatusLabel[s]}</option>)}
            </ThemedSelect>
          )}
        </div>
      )}
    </div>
  );
};

/** One or more notes; they slide away when they leave the list. */
export const FeedbackNotes: React.FC<{ entries: ClientFeedbackItem[]; place: FeedbackPlace; here?: boolean } & FeedbackActions> = ({ entries, ...rest }) => {
  const still = useReducedMotion();
  return (
    <div className="fb-notes">
      <AnimatePresence initial={false}>
        {entries.map((e) => (
          <motion.div key={e.id} className="fb-fold" initial={still ? false : { height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: still ? 0 : 0.26, ease: EASE }}>
            <FeedbackNote entry={e} {...rest} />
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
};

const Item: React.FC<{ group: FeedbackItemGroup<ClientFeedbackItem> } & FeedbackActions> = ({ group, ...act }) => {
  const { place, entries } = group;
  const [more, setMore] = useState(false);
  const shown = more ? entries : entries.slice(0, 3);
  const title = place.kind === "talk" ? "Chat with the client" : place.title;
  const go = entries.find((e) => e.href);
  return (
    <article className="fb-item">
      <button type="button" className="fb-item-head" disabled={!go} onClick={() => go && void act.onOpen(go)} aria-label={`Open ${title}`}>
        <FeedbackThumb place={place} />
        <span className="fb-item-name">
          <strong>{title}</strong>
          <small>{[place.episode ? `Episode ${place.episode}` : "", place.version || "", `${entries.length} note${entries.length === 1 ? "" : "s"}`].filter(Boolean).join(", ")}</small>
        </span>
        {go && <ArrowUpRight size={16} className="fb-item-go" aria-hidden="true" />}
      </button>
      <FeedbackNotes entries={shown} place={place} {...act} />
      {entries.length > 3 && <button type="button" className="fb-link fb-more" aria-expanded={more} onClick={() => setMore(!more)}>{more ? "Show fewer notes" : `Show ${entries.length - 3} older`}</button>}
    </article>
  );
};

/** Approvals without a word: one quiet line of small pictures instead of a card each. */
function QuietApprovals({ groups, onOpen, onAllDone }: { groups: FeedbackItemGroup<ClientFeedbackItem>[]; onOpen: FeedbackActions["onOpen"]; onAllDone?: (e: ClientFeedbackItem[]) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const waiting = groups.flatMap((g) => g.entries).filter((e) => e.status !== "resolved");
  return (
    <div className="fb-quiet">
      <p><Check size={14} aria-hidden="true" /> {groups.length} approved with no notes</p>
      <div className="fb-quiet-row">
        {groups.map((g) => <button key={g.place.key} type="button" title={g.place.title} aria-label={`Open ${g.place.title}, approved`} onClick={() => void onOpen(g.entries[0])}><FeedbackThumb place={g.place} /></button>)}
      </div>
      {onAllDone && waiting.length > 0 && <button type="button" className="fb-link" disabled={busy} onClick={() => { setBusy(true); void onAllDone(waiting).catch(() => undefined).finally(() => setBusy(false)); }}>{busy ? "Saving…" : "Mark all done"}</button>}
    </div>
  );
}

export type FeedbackBoardProps = FeedbackActions & {
  entries: readonly ClientFeedbackItem[];
  placeOf: (e: ClientFeedbackItem) => FeedbackPlace;
  /** Names a project group; leave out inside one project. */
  project?: (id: string) => { title: string; code?: string | null; client?: string } | undefined;
  onProject?: (id: string) => void;
  onAllDone?: (e: ClientFeedbackItem[]) => Promise<void>;
};

export const FeedbackBoard: React.FC<FeedbackBoardProps> = ({ entries, placeOf, project, onProject, onAllDone, ...act }) => {
  const still = useReducedMotion();
  const groups = useMemo(() => groupFeedback(entries.map((entry) => ({ entry, place: placeOf(entry) }))), [entries, placeOf]);
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set());
  return (
    <div className="fb-board">
      {groups.map((g, n) => {
        const named = g.projectId ? project?.(g.projectId) : undefined;
        const first = g.entries[0];
        const title = named?.title || (g.projectId ? first.projectTitle || "Project" : `${first.clientName || "Client"}: general messages`);
        const open = g.entries.filter(isOpen).length, fresh = g.entries.filter((e) => !e.readAt).length;
        const closed = shut.has(g.key);
        const body = g.sections.map((s) => {
          const Icon = SECTION_ICON[s.section];
          const quiet = act.select?.on ? [] : s.items.filter((i) => i.entries.every(isQuietApproval));
          const loud = s.items.filter((i) => !quiet.includes(i));
          return (
            <section key={s.section} className="fb-section" data-section={s.section}>
              <h3><span className="fb-section-icon"><Icon size={15} aria-hidden="true" /></span>{SECTION_LABEL[s.section]}<i>{s.items.reduce((a, i) => a + i.entries.length, 0)}</i></h3>
              {loud.map((i) => <Item key={i.place.key} group={i} {...act} />)}
              {quiet.length > 0 && <QuietApprovals groups={quiet} onOpen={act.onOpen} onAllDone={onAllDone} />}
            </section>
          );
        });
        if (!project) return <React.Fragment key={g.key}>{body}</React.Fragment>;
        return (
          <motion.section key={g.key} className="fb-project" aria-label={title} initial={still ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.36, ease: EASE, delay: Math.min(n, 5) * 0.05 }}>
            <header>
              <button type="button" className="fb-project-name" aria-expanded={!closed} onClick={() => setShut((v) => { const x = new Set(v); if (!x.delete(g.key)) x.add(g.key); return x; })}>
                <ChevronDown size={18} aria-hidden="true" />
                <span><strong>{title}</strong><small>{[named?.client, open ? `${open} open` : "All handled"].filter(Boolean).join(", ")}</small></span>
              </button>
              {fresh > 0 && <span className="fb-new">{fresh} new</span>}
              {g.projectId && onProject && named && <button type="button" className="scf-button" onClick={() => onProject(g.projectId!)}>Open project <ArrowUpRight size={14} aria-hidden="true" /></button>}
            </header>
            <AnimatePresence initial={false}>
              {!closed && <motion.div className="fb-fold" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: still ? 0 : 0.3, ease: EASE }}><div className="fb-project-body">{body}</div></motion.div>}
            </AnimatePresence>
          </motion.section>
        );
      })}
    </div>
  );
};

type ProjectFeed = ReturnType<typeof useProjectFeedback>;

/** The project's own Client feedback tab. */
export const ProjectFeedbackPanel: React.FC<{ project: StudioProject; feed: ProjectFeed; focus?: string }> = ({ project, feed, focus }) => {
  const { placeOf, open, bulkStatus } = useClientFeedback();
  const still = useReducedMotion();
  const [section, setSection] = useState<FeedbackSection | "all">("all");
  const [view, setView] = useState<"open" | "done" | "all">("all");
  useEffect(() => { setSection("all"); setView("all"); }, [project.id]);
  useFocusFlash(focus?.startsWith("note:") ? focus : undefined, feed.items.length > 0);
  const asks = feed.items.filter((e) => !isQuietApproval(e)), done = asks.filter((e) => e.status === "resolved").length;
  const inView = feed.items.filter((e) => (view === "open" ? isOpen(e) : view === "done" ? e.status === "resolved" || isQuietApproval(e) : true));
  const count = (s: FeedbackSection) => inView.filter((e) => placeOf(e).section === s).length;
  const list = section === "all" ? inView : inView.filter((e) => placeOf(e).section === section);
  const pct = asks.length ? Math.round((done / asks.length) * 100) : 100;
  return (
    <div className="sos-client-feedback fb-panel sos-card p-4 md:p-6">
      <header className="fb-panel-head">
        <div><h2 className="sos-display">Client feedback</h2><p>Everything the client said about this project, next to the video or image it is about.</p></div>
        {asks.length > 0 && <div className="fb-progress" role="img" aria-label={`${done} of ${asks.length} requests done`}>
          <span><b>{done}</b> of {asks.length} done</span>
          <i><motion.b initial={still ? false : { width: 0 }} animate={{ width: `${pct}%` }} transition={{ duration: 0.7, ease: EASE }} /></i>
        </div>}
      </header>
      {feed.items.length > 0 && <div className="fb-filters">
        <div className="fb-pills" role="group" aria-label="Section">
          {(["all", ...SECTION_ORDER.filter((s) => feed.items.some((e) => placeOf(e).section === s))] as const).map((s) => <button key={s} type="button" aria-pressed={section === s} onClick={() => setSection(s)}>{s === "all" ? "Everything" : SECTION_LABEL[s]}<i>{s === "all" ? inView.length : count(s)}</i></button>)}
        </div>
        <div className="fb-pills is-small" role="group" aria-label="Status">
          {(["all", "open", "done"] as const).map((v) => <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}>{v === "all" ? "All" : v === "open" ? "Open" : "Done"}</button>)}
        </div>
      </div>}
      {feed.error ? <p className="scf-error" role="alert">Client feedback could not load. Leave this tab and open it again.</p>
        : feed.loading ? <p className="fb-words is-empty" role="status">Loading feedback…</p>
        : list.length ? <FeedbackBoard entries={list} placeOf={placeOf} onStatus={feed.setStatus} onRead={feed.setRead} onOpen={open} onAllDone={async (all) => { await bulkStatus(all, "resolved"); feed.patch(new Set(all.map((e) => e.id)), { status: "resolved" }); }} />
        : <div className="scf-empty"><Inbox size={28} aria-hidden="true" /><h2>{feed.items.length ? "Nothing here" : "No feedback yet"}</h2><p>{feed.items.length ? "Choose another section or status." : "When the client comments on a video, an image or a stage, it appears here."}</p></div>}
    </div>
  );
};

const ASSET_WORD: Record<string, [string, string]> = { in_review: ["Waiting for client", ""], approved: ["Approved", "ok"], locked: ["Locked", "ok"], changes_requested: ["Changes requested", "ask"] };
/** Images sent from the Workspace for approval, beside the project's files. */
export const ApprovalImages: React.FC<{ assets: PlacedAsset[]; notes: (key: string) => ClientFeedbackItem[]; onOpen: (id: string) => void }> = ({ assets, notes, onOpen }) => {
  const [all, setAll] = useState(false);
  const rank = (a: PlacedAsset) => (a.status === "changes_requested" ? 0 : notes(`asset:${a.id}`).some(isOpen) ? 1 : a.status === "in_review" ? 2 : 3);
  const list = [...assets].sort((a, b) => rank(a) - rank(b));
  return (
    <>
      <div className="fb-tiles">
        {(all ? list : list.slice(0, 8)).map((a) => {
          const said = notes(`asset:${a.id}`).filter((e) => e.body?.trim()), [word, tone] = ASSET_WORD[a.status] || ["Shared", ""];
          return (
            <button key={a.id} type="button" className="fb-tile" onClick={() => onOpen(a.id)}>
              <PreviewImg url={a.url} width={300} className="fb-tile-img" alt="" />
              <span className="fb-tile-text">
                <strong>{a.name}</strong>
                <span className="fb-who"><span className="fb-chip" data-tone={tone || undefined}>{word}</span>{said.length > 0 && <span>{said.length} note{said.length > 1 ? "s" : ""}</span>}</span>
                {said[0] && <small>{said[0].body}</small>}
              </span>
            </button>
          );
        })}
      </div>
      {list.length > 8 && <button type="button" className="fb-link fb-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer images" : `Show all ${list.length} images`}</button>}
    </>
  );
};

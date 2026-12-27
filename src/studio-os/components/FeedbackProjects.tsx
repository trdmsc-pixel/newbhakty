/**
 * Client feedback, first screen: one card per project with its pictures, its counts and the newest words.
 * The markup is one; each workspace lays it out its own way (feedback-projects.css).
 */
import React, { useMemo } from "react";
import { FeedbackThumb } from "./FeedbackBoard";
import { useClientFeedback } from "./ClientFeedbackContext";
import type { ClientFeedbackItem, ClientFeedbackProject } from "../lib/clientFeedback";
import type { FeedbackPlace } from "../lib/feedbackPlacement";
import "./feedback-projects.css";

export type FeedbackProjectCard = ClientFeedbackProject & { key: string; title: string; latest?: ClientFeedbackItem };

const day = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const FRAMES = 4;

export const FeedbackProjects: React.FC<{ cards: FeedbackProjectCard[]; onOpen: (card: FeedbackProjectCard) => void }> = ({ cards, onOpen }) => {
  const { entries, placeOf, catalog } = useClientFeedback();
  const frames = useMemo(() => {
    const by = new Map<string, FeedbackPlace[]>();
    const add = (id: string | null | undefined, place: FeedbackPlace) => {
      if (!id || !place.url) return;
      const list = by.get(id) || [];
      if (list.length < FRAMES && !list.some((p) => p.key === place.key || p.url === place.url)) by.set(id, [...list, place]);
    };
    // What the client talked about comes first, then the newest things shared.
    for (const e of entries) { const p = placeOf(e); add(p.projectId || e.projectId, p); }
    const rest = { section: "draft", episode: null, how: "exact" } as const;
    for (const a of catalog.assets) add(a.project_id, { ...rest, kind: "asset", key: `asset:${a.id}`, id: a.id, title: a.name, url: a.url, projectId: a.project_id });
    for (const f of [...catalog.files].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))) add(f.project_id, { ...rest, kind: "file", key: `file:${f.id}`, id: f.id, title: f.title, url: f.url, projectId: f.project_id });
    return by;
  }, [entries, placeOf, catalog]);
  const talk: FeedbackPlace = { kind: "talk", section: "talk", key: "talk", id: null, title: "", url: null, episode: null, projectId: null, how: "exact" };
  return (
    <ul className="fp-grid">
      {cards.map((c) => {
        const pics = (c.projectId && frames.get(c.projectId)) || [];
        const done = c.total - c.open;
        return (
          <li key={c.key}>
            <button type="button" className="fp-card" data-unread={c.unread > 0 || undefined} onClick={() => onOpen(c)}
              aria-label={`${c.title}, ${c.total} feedback, ${c.open} open, ${c.unread} new`}>
              <span className="fp-frames" data-n={pics.length || 1}>{(pics.length ? pics : [talk]).map((p) => <FeedbackThumb key={p.key} place={p} large />)}</span>
              {c.unread > 0 && <span className="fp-badge">{c.unread} new</span>}
              <span className="fp-text">
                <strong>{c.title}</strong>
                <small>{[c.clientName, c.lastAt && day.format(new Date(c.lastAt))].filter(Boolean).join(", ")}</small>
                {c.latest?.body && <q>{c.latest.body.trim()}</q>}
              </span>
              <span className="fp-count">
                <span><b>{c.open}</b> open</span><span><b>{c.total}</b> in all</span>
                <i aria-hidden="true"><b style={{ transform: `scaleX(${c.total ? done / c.total : 0})` }} /></i>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
};

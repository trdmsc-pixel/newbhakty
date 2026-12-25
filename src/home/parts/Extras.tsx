import React, { useState } from "react";
import type { VideoBlock } from "../../types";
import type { Home } from "../useHome";
import { mediaUrl, oneMedia } from "../useHome";
import { track } from "../tracking";
import { AutoVideo, IconArrow, IconPlay, Reveal } from "./Media";
import { Player, StageClose, WorkSection, backdropClose, trapTab, useLightbox } from "./Work";

/** One admin-defined extra section (Homepage → Gallery & sections → Extra sections). */
export interface Extra extends Record<string, string> {
  media?: string;
  type: string; // video | reel | gallery
  after: string;
  eyebrow: string;
  title: string;
  text: string;
  video: string;
  poster: string;
  filter: string;
  layout: string;
  cta: string;
  link: string;
}

const VideoLightbox: React.FC<{ url: string; poster: string; title: string; onClose: () => void }> = ({ url, poster, title, onClose }) => {
  const closeRef = useLightbox(onClose);
  return (
    <div className="hp-lb" role="dialog" aria-modal="true" aria-label={title || "Video"} onKeyDown={trapTab} onClick={backdropClose(onClose)}>
      <div className="hp-lb__top">
        <span className="hp-micro hp-muted">{title}</span>
      </div>
      <div className="hp-lb__body">
        <div className="hp-lb__stage">
          <StageClose ref={closeRef} onClose={onClose} />
          <Player url={url} poster={poster} title={title || "Video"} />
        </div>
      </div>
    </div>
  );
};

export const ExtraSection: React.FC<{ h: Home; x: Extra; i: number; works: VideoBlock[]; onBrief: (t: string) => void; onReel: () => void }> = ({ h, x, i, works, onBrief }) => {
  const [open, setOpen] = useState(false);
  const id = `extra-${i + 1}`;

  if (x.type === "gallery") {
    return (
      <WorkSection
        h={h}
        works={works}
        initialFilter={(x.filter || "all").toLowerCase()}
        fixedFilter={(x.filter || "all").toLowerCase()}
        filterRequest={null}
        onBrief={onBrief}
        layout={x.layout || "bento"}
        eyebrow={x.eyebrow}
        title={x.title || ""}
        text={x.text}
        sectionId={id}
      />
    );
  }

  // A video place shows the video or the image, whichever was picked.
  if (x.type === "video") {
    const m = oneMedia(x.media, x.video, x.poster);
    x = { ...x, video: m.video, poster: m.image };
  }
  if (!x.video && !x.poster) return null;
  const play = () => {
    setOpen(true);
    track("ViewContent", { content_name: x.title || "Video", content_type: x.type });
  };
  return (
    <section id={id} className="hp-section" aria-labelledby={`${id}-title`}>
      <div className="hp-wrap">
        {(x.eyebrow || x.title || x.text) && (
          <Reveal className="hp-head">
            <div>
              {x.eyebrow && <p className="hp-micro hp-eyebrow">{x.eyebrow}</p>}
              {x.title && <h2 id={`${id}-title`} className="hp-h2">{x.title}</h2>}
              {x.text && <p className="hp-statement" style={{ fontSize: "clamp(17px, 1.5vw, 22px)", color: "var(--muted)", marginTop: 16, maxWidth: "52ch" }}>{x.text}</p>}
            </div>
            {x.cta && x.link && (
              <a className="hp-btn hp-btn--ghost" href={x.link}>
                {x.cta} <IconArrow />
              </a>
            )}
          </Reveal>
        )}
        <Reveal>
          <button type="button" className="hp-xvideo" onClick={play} aria-label={`Play ${x.title || "video"} with sound`} style={{ display: "block", width: "100%" }}>
            <div className="hp-gcard__media">
              {x.type === "video" ? (
                <AutoVideo sources={[x.video]} poster={x.poster} label={x.title || "Video"} />
              ) : x.poster ? (
                <img src={mediaUrl(x.poster)} alt="" loading="lazy" decoding="async" />
              ) : (
                <AutoVideo sources={[x.video]} label={x.title || "Showreel"} />
              )}
            </div>
            <div className="hp-gcard__shade" />
            {x.video && (
              <span className="hp-xvideo__btn" aria-hidden="true">
                <IconPlay s={20} />
              </span>
            )}
          </button>
        </Reveal>
      </div>
      {open && x.video && <VideoLightbox url={x.video} poster={x.poster} title={x.title} onClose={() => setOpen(false)} />}
    </section>
  );
};

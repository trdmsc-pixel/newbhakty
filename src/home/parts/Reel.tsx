import React, { useMemo, useRef, useState } from "react";
import type { Home } from "../useHome";
import { toSeconds } from "../useHome";
import { IconClose, LogoMark } from "./Media";
import { Player, trapTab, useLightbox } from "./Work";
import { embedUrl } from "./Media";

interface Cue {
  time: string;
  text: string;
  style: string;
}

/** Full reel with sound, plus HTML title cards timed from the admin's cue list. */
export const ReelLightbox: React.FC<{ h: Home; logoUrl: string; fallbackUrl: string; onClose: () => void }> = ({ h, logoUrl, fallbackUrl, onClose }) => {
  const closeRef = useLightbox(onClose);
  const url = h.s("hp_reel_mp4") || h.s("hp_reel_webm") || fallbackUrl;
  const [t, setT] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const len = Math.max(1, h.n("hp_reel_cue_length", 3.2));
  const showCues = h.s("hp_reel_titles") !== "burned" && !embedUrl(url);
  const cues = useMemo(
    () =>
      (h.items("hp_reel_cues") as Cue[])
        .map((c, i) => ({ ...c, i, at: toSeconds(c.time) }))
        .filter((c) => c.text)
        .sort((a, b) => a.at - b.at),
    [h]
  );
  const active = showCues ? cues.filter((c) => t >= c.at && t < c.at + len).pop() : undefined;

  return (
    <div className="hp-lb" role="dialog" aria-modal="true" aria-label="Showreel" onKeyDown={trapTab}>
      <div className="hp-lb__top">
        <span className="hp-micro hp-muted">{h.s("hp_reel_label")}</span>
        <button ref={closeRef} type="button" className="hp-icon-btn" aria-label="Close reel" onClick={onClose}>
          <IconClose />
        </button>
      </div>
      <div className="hp-lb__body">
        <div className="hp-lb__stage">
          <Player url={url} poster={h.s("hp_reel_poster")} title="The Chanting Studio showreel" onTime={setT} videoRef={videoRef} />
          {active && (
            <div key={active.i} className="hp-cue" data-style={active.style || "display"} style={{ ["--cue-ms" as any]: `${len * 1000}ms` }} aria-live="polite">
              {active.style === "logo" && (logoUrl ? <img src={logoUrl} alt="The Chanting Studio" /> : <span style={{ display: "block", height: "clamp(34px, 5vw, 80px)" }}><LogoMark text={h.s("hp_logo_text")} /></span>)}
              <span>{active.text}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

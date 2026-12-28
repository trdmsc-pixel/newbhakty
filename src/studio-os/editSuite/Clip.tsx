/** One Drive file shown through the studio's own server. Google's embedded player asks for a sign-in wherever its cookies are blocked, as in the iPad app. */
import React, { useEffect, useRef, useState } from "react";
import { ExternalLink, Loader2, RotateCw } from "lucide-react";
import { studioApi } from "../api";
import { BASE, media } from "./data";
import "./clip.css";

const links = new Map<string, { url: string; until: number }>();
/** The address of one file. It is kept while it works, so a refresh of the list never restarts the clip. */
async function linkFor(account: string, file: string, fresh?: boolean) {
  const known = links.get(file);
  if (known && !fresh && known.until > Date.now()) return known.url;
  const { url } = await studioApi<{ url: string }>(`${BASE}/play`, { body: { account_id: account, file_id: file } });
  links.set(file, { url, until: Date.now() + 11 * 3600_000 });
  return url;
}
export const plays = (mime: string) => /^(video|audio|image)\//.test(mime) && !/svg/.test(mime);
const larger = (thumb: string) => thumb.replace(/=s\d+[^=]*$/, "=s1600");

export const Clip: React.FC<{ account: string; id: string; name: string; mime: string; thumb?: string | null; link?: string | null; onClick?: (e: React.MouseEvent) => void }> = ({ account, id, name, mime, thumb, link, onClick }) => {
  const [url, setUrl] = useState(""), [error, setError] = useState(""), [turn, setTurn] = useState(0), [started, setStarted] = useState(false), again = useRef(false);
  const can = plays(mime), kind = mime.split("/")[0];
  useEffect(() => {
    let on = true; setUrl(""); setError(""); setStarted(false);
    if (can) linkFor(account, id, turn > 0).then((u) => on && setUrl(media(u)), (e) => on && setError(e.message || "The file could not be opened"));
    return () => { on = false; };
  }, [account, id, can, turn]);
  useEffect(() => { again.current = false; }, [id]);
  // The address may have run out: ask once for a new one before saying that it does not play.
  const failed = () => { if (!again.current) { again.current = true; setTurn((n) => n + 1); } else setError(kind === "image" ? "This picture does not open in the browser" : "This format does not play in the browser"); };
  const back = thumb && !started ? <img className="sos-clip-back" src={larger(thumb)} alt="" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.display = "none"; }} /> : null;
  return (
    <div className="sos-clip" data-kind={kind} onClick={onClick}>
      {kind !== "image" && back}
      {!can || error ? <p>{error || "This type of file has no preview here"}<span>{error && <button type="button" onClick={() => { again.current = false; setTurn((n) => n + 1); }}><RotateCw aria-hidden />Try again</button>}{link && <a href={link} target="_blank" rel="noreferrer"><ExternalLink aria-hidden />Open in Drive</a>}</span></p>
        : !url ? <p><Loader2 className="animate-spin" aria-label="Loading" /></p>
          : kind === "image" ? <img src={url} alt={name} onError={failed} />
            : kind === "audio" ? <audio src={url} controls preload="metadata" aria-label={name} onError={failed} />
              : <video src={`${url}#t=0.001`} controls playsInline preload="metadata" aria-label={name} onPlaying={() => setStarted(true)} onLoadedData={() => setStarted(true)} onError={failed} />}
    </div>
  );
};

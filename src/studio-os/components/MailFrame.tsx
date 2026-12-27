/** An email with its own design, in a locked frame: no scripts, no forms, and no outside pictures until the person asks (they tell the sender it was opened). */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { studioApi } from "../api";

export const emailPage = (html: string, pictures: boolean) => {
  const csp = `default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:${pictures ? " https:" : ""}`;
  const clean = html.replace(/<script[\s\S]*?(<\/script>|$)/gi, "").replace(/<(meta|base|link|iframe|object|embed)\b[^>]*>/gi, "");
  return `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="referrer" content="no-referrer"><base target="_blank"><style>html,body{margin:0;background:#fff;color:#1b1b1a;font:15px/1.55 system-ui,sans-serif;overflow-wrap:anywhere}body{padding:16px;overflow-x:auto}img{max-width:100%;height:auto}</style></head><body>${clean}</body></html>`;
};

export const MailFrame: React.FC<{ account: string; messageId: string }> = ({ account, messageId }) => {
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [pictures, setPictures] = useState(false);
  const [height, setHeight] = useState(320);
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    let on = true;
    studioApi<{ html: string }>(`/api/studio-os/mail/html?${new URLSearchParams({ account, message_id: messageId })}`).then((r) => on && setHtml(r.html), (e) => on && setError(e?.message || "Could not load the email"));
    return () => { on = false; };
  }, [account, messageId]);
  const page = useMemo(() => (html === null ? "" : emailPage(html, pictures)), [html, pictures]);
  const outside = html !== null && /<img[^>]+src=["']?https?:|url\(["']?https?:/i.test(html);
  const fit = () => { const b = frame.current?.contentDocument?.documentElement; if (b) setHeight(Math.min(6000, Math.max(120, b.scrollHeight))); };
  if (error) return <p className="ml-warn" role="alert">{error}</p>;
  if (html === null) return <div className="ml-empty"><Loader2 className="animate-spin" aria-label="Loading email" /></div>;
  return (
    <div className="ml-frame">
      {outside && !pictures && <button type="button" onClick={() => setPictures(true)}>Show pictures from the internet</button>}
      <iframe ref={frame} title="Email" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" srcDoc={page} style={{ height }} onLoad={() => { fit(); window.setTimeout(fit, 600); }} />
    </div>
  );
};

import React, { useEffect, useState } from "react";
import { useNewVersion } from "../lib/useNewVersion";
import "./updateNotice.css";

/** "A new version is ready", for the website and its admin. It never reloads by itself. */
export function UpdateNotice({ admin = false }: { admin?: boolean }) {
  const ready = useNewVersion(admin ? 60 : 300);
  const [closed, setClosed] = useState(false);
  const [writing, setWriting] = useState(false);
  // A visitor writing a brief is never interrupted.
  useEffect(() => {
    if (!ready || admin) return;
    const look = () => setWriting(Array.from(document.querySelectorAll<HTMLInputElement>("form input:not([type=hidden]):not([type=checkbox]):not([type=radio]), form textarea")).some((x) => x.offsetParent && x.value.trim() !== "" && x.value !== x.defaultValue || x === document.activeElement));
    look();
    const timer = window.setInterval(look, 1500);
    return () => window.clearInterval(timer);
  }, [ready, admin]);
  if (!ready || closed || writing) return null;
  return (
    <div className="update-notice" data-admin={admin || undefined} role="status">
      <span>{admin ? <><b>A new version is ready.</b> Your unpublished draft is kept.</> : <b>We just updated this site.</b>}</span>
      <button type="button" onClick={() => location.reload()}>Refresh</button>
      <button type="button" className="update-notice-close" aria-label="Not now" onClick={() => setClosed(true)}>×</button>
    </div>
  );
}

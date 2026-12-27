import React, { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import "./back.css";

/** The one back button of Studio OS. The words say where it goes; `tight` keeps only the arrow. */
export const Back: React.FC<{ to: string; onClick: () => void; tight?: boolean; className?: string }> = ({ to, onClick, tight, className = "" }) => (
  <button type="button" className={`sos-back ${className}`} data-tight={tight || undefined} aria-label={`Back to ${to}`} title={`Back to ${to}`} onClick={onClick}><ArrowLeft aria-hidden /><span>{to}</span></button>
);

type State = { n?: number; from?: string; sosRoute?: string } | null;
const read = () => { const s = window.history.state as State; return { n: Number(s?.n) || 0, from: s?.from || "", here: s?.sosRoute || "" }; };
const usePlace = () => {
  const [at, setAt] = useState(read);
  useEffect(() => { const f = () => setAt(read()); f(); window.addEventListener("sos-place", f); return () => window.removeEventListener("sos-place", f); }, []);
  return at;
};
/** The section this page was opened from, in words. */
export const useBefore = (otherwise: string) => { const { n, from } = usePlace(); return n && from ? (from[0].toUpperCase() + from.slice(1)).replace(/_/g, " ") : otherwise; };
/** In the top bar of every section: to the section you came from. Opened from a link, there is none, so it goes to Today. */
export const BackBefore: React.FC<{ name: (route: string) => string; home: () => void }> = ({ name, home }) => {
  const at = usePlace();
  if (!at.n && (at.here === "today" || !at.here)) return null;
  return <Back className="sos-back-bar" to={at.n ? name(at.from) || "the last page" : name("today") || "Today"} onClick={() => (at.n ? window.history.back() : home())} />;
};

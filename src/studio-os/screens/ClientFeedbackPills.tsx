import React, { useRef } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

type Pill = { id: string; label: string; tone?: string };
const accents: Record<string, string> = {
  new: "#4e90e7", reviewing: "#a875e1", in_progress: "#d78d35", resolved: "#329c6e",
  change_request: "#de6c80", asset_comment: "#a477df", review_comment: "#589ce1",
  approval: "#36a883", message: "#419dc3", upload: "#d9953f",
};

function hash(value: string) {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) h = Math.imul(h ^ value.charCodeAt(i), 16777619);
  return (h ^ (h >>> 16)) >>> 0;
}
export function feedbackProjectStyle(projectID: string | null | undefined): React.CSSProperties {
  if (!projectID || projectID === "unassigned") {
    return { "--scf-project-tone": "#8493a6" } as React.CSSProperties;
  }
  const h = hash(projectID);
  return { "--scf-project-tone": `hsl(${h % 360} ${68 + ((h >>> 9) % 10)}% ${50 + ((h >>> 17) % 10)}%)` } as React.CSSProperties;
}
function optionStyle(option: Pill): React.CSSProperties {
  if (option.tone === "project") return feedbackProjectStyle(option.id);
  const tone = accents[option.id] || (option.tone === "client" ? "#469fbc" : "#8493a6");
  return { "--scf-project-tone": tone } as React.CSSProperties;
}
export function FeedbackPills({ label, allLabel, value, onChange, options, scroll = false }: {
  label: string;
  allLabel: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly Pill[];
  scroll?: boolean;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const long = scroll || options.length > 7;
  const move = (direction: number) => {
    const el = strip.current;
    if (el) el.scrollBy({ left: direction * Math.max(140, el.clientWidth * .72), behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  };
  return <div className="scf-pill-group" role="group" aria-label={label}>
    <div className="scf-pill-heading"><span>{label}</span>{long && <div className="scf-pill-arrows">
      <button type="button" aria-label={`Scroll ${label.toLowerCase()} filters left`} onClick={() => move(-1)}><ChevronLeft size={15}/></button>
      <button type="button" aria-label={`Scroll ${label.toLowerCase()} filters right`} onClick={() => move(1)}><ChevronRight size={15}/></button>
    </div>}</div>
    <div className={`scf-pill-strip${long ? " scf-pill-strip--scroll" : ""}`} ref={strip}>
      <button type="button" className="scf-pill scf-pill-all" aria-pressed={!value} onClick={() => onChange("")}>{allLabel}</button>
      {options.map(option => <button key={option.id} type="button" className="scf-pill" aria-pressed={value === option.id}
        style={optionStyle(option)} onClick={() => onChange(value === option.id ? "" : option.id)} title={option.label}>
        <span className="scf-tone-dot" aria-hidden="true"/><span className="scf-pill-text">{option.label}</span>
      </button>)}
    </div>
  </div>;
}

export function feedbackEpisodeStyle(episode: number): React.CSSProperties {
  const palette = ["#a875e1","#4e90e7","#329c6e","#d78d35","#de6c80","#419dc3"];
  return { "--scf-episode-tone": palette[(Math.max(1, Math.trunc(episode)) - 1) % palette.length] } as React.CSSProperties;
}
export function FeedbackIdentity({ project, episode }: {project: {id:string; title:string; code?:string}; episode?: number | null}) {
  return <div className="scf-identity" style={feedbackProjectStyle(project.id)}>
    <span className="scf-project" title={project.code || undefined}>{project.title}</span>
    {episode != null && episode > 0 && <span className="scf-episode" style={feedbackEpisodeStyle(episode)}>Episode {episode}</span>}
  </div>;
}

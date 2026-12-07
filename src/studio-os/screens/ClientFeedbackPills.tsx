import React from "react";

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

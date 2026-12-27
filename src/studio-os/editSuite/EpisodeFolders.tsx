import React, { useEffect, useState } from "react";
import { Film, HardDrive } from "lucide-react";
import { studioApi } from "../api";
import { useStudioOS } from "../StudioOSContext";
import { BASE, type State } from "./data";
import { SaveProject } from "./DriveSave";
import "./editSuite.css";

/** In Workspace: the same folders, and the way into Edit Suite. */
export const EpisodeFolders: React.FC<{ project: string; episode: number }> = ({ project, episode }) => {
  const { setRoute } = useStudioOS();
  const [folder, setFolder] = useState<string | null>(null);
  useEffect(() => {
    let on = true; setFolder(null);
    studioApi<State>(`${BASE}?project=${project}&episode=${episode}`).then((s) => on && setFolder(s.folder?.folder_id || null), () => {});
    return () => { on = false; };
  }, [project, episode]);
  return <div className="es es-door">{folder && <a className="es-btn" href={`https://drive.google.com/drive/folders/${encodeURIComponent(folder)}`} target="_blank" rel="noreferrer"><HardDrive aria-hidden />Footage in Drive</a>}<button type="button" className="es-btn" onClick={() => { try { localStorage.setItem("sos-edit-at", `${project}:${episode}`); } catch { /* private mode */ } setRoute("edit_suite"); }}><Film aria-hidden />Open in Edit Suite</button><SaveProject project={project} /></div>;
};

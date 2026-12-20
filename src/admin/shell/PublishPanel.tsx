import React from "react";
import { AlertTriangle, Check, History, RotateCcw, UploadCloud } from "lucide-react";
import { HOME_SCHEMA } from "../../home/schema";
import { type SettingChange, type PublishVersion, type SettingValue, rawValue } from "../adminDraft";
const fields = new Map(HOME_SCHEMA.flatMap((group)=>group.fields.map(field=>[field.key, field.label] as const)));
const textValue = (value: SettingValue) => value === null ? "(uses default)" : value === "" ? "(empty)" : value;

export function PublishPanel({ changes, live, conflicts, versions, busy, submit, undo, redo, canUndo, canRedo, stageRollback, resolve }:{
  changes: SettingChange[]; live: Record<string,string> | null; conflicts: string[]; versions: PublishVersion[]; busy: boolean;
  submit:()=>void; undo:()=>void; redo:()=>void; canUndo:boolean; canRedo:boolean; stageRollback:(v:PublishVersion)=>void; resolve:(key:string, keep:boolean)=>void;
}) {
  return <div className="a-publish-stack">
    <section className="a-publish-panel" aria-labelledby="publish-review-heading">
      <div className="a-publish-title"><div><h2 id="publish-review-heading">Website settings</h2><p>{changes.length ? `${changes.length} change${changes.length === 1 ? "" : "s"} in your browser draft.` : "No unpublished changes."} Publishing applies this reviewed list only. Work, brands, testimonials and navigation records save in their respective editors.</p></div>
        <div className="a-publish-actions"><button type="button" className="a-publish-secondary" disabled={busy || !canUndo} onClick={undo}>Undo</button><button type="button" className="a-publish-secondary" disabled={busy || !canRedo} onClick={redo}>Redo</button><button type="button" className="a-publish-primary sos-jelly" onClick={submit} disabled={busy || !live || !changes.length || !!conflicts.length}><UploadCloud size={16} aria-hidden="true"/>{busy ? "Publishing…" : "Publish reviewed changes"}</button></div>
      </div>
      {!live && <p className="a-publish-warning" role="status"><AlertTriangle size={15}/> Live settings could not be verified yet. Nothing will be published until they load.</p>}
      {!!conflicts.length && <p className="a-publish-warning" role="alert"><AlertTriangle size={15}/> Live values changed after this draft was created. Resolve the affected rows before publishing.</p>}
      {!changes.length ? <p className="a-publish-empty"><Check size={15}/> You’re up to date. Edit a page to start a draft.</p> :
        <div className="a-publish-diffs">{changes.map(({key,before,value}) => {
          const changed = conflicts.includes(key);
          return <article key={key} className="a-publish-diff"><h3>{fields.get(key) || key}<code>{key}</code></h3><dl><div><dt>Before</dt><dd>{textValue(before)}</dd></div><div><dt>Draft</dt><dd>{textValue(value)}</dd></div></dl>
            {changed && live && <div className="a-publish-conflict"><p><strong>Now live:</strong> {textValue(rawValue(live, key))}</p><button type="button" onClick={() => resolve(key, false)}>Use live value</button><button type="button" onClick={() => resolve(key, true)}>Keep my draft</button></div>}
          </article>;
        })}</div>}
    </section>
    <section className="a-publish-panel" aria-label="Publish history">
      <div className="a-publish-title"><div><h2><History size={16}/> Publish history</h2><p>Versions published from this browser. Rollback prepares a new draft; it never changes the live site until reviewed and published.</p></div></div>
      {versions.length ? <ul className="a-publish-versions">{versions.map(v=><li key={v.id}><span>{v.changes.length} change{v.changes.length === 1 ? "" : "s"} · {new Date(v.at).toLocaleString()}</span><button type="button" className="a-publish-secondary" disabled={busy || !live} onClick={()=>stageRollback(v)}><RotateCcw size={14}/> Prepare rollback</button></li>)}</ul> : <p className="a-publish-empty">No publish history saved on this device yet.</p>}
    </section>
  </div>;
}

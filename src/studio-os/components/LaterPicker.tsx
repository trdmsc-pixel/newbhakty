import React, { useState } from "react";
import { fieldValue, laterText, laterTimes } from "./mailLater";
import "./later.css";

/** A short list of times, and a field for any other. */
export const LaterPicker: React.FC<{ title: string; onPick: (at: Date) => void; busy?: boolean }> = ({ title, onPick, busy }) => {
  const [own, setOwn] = useState(""), [now] = useState(() => new Date());
  const at = own ? new Date(own) : null, ok = Boolean(at && at.getTime() > Date.now() + 60_000);
  return (
    <div className="lt-pick" role="group" aria-label={title}>
      <b>{title}</b>
      {laterTimes(now).map((t) => <button key={t.label} type="button" disabled={busy} onClick={() => onPick(t.at)}><span>{t.label}</span><small>{laterText(t.at, now).replace(/^(today|tomorrow), /, "")}</small></button>)}
      <div className="lt-own">
        <input type="datetime-local" aria-label="Another date and time" value={own} min={fieldValue(new Date(now.getTime() + 120_000))} onChange={(e) => setOwn(e.target.value)} />
        <button type="button" disabled={!ok || busy} onClick={() => at && onPick(at)}>Set</button>
      </div>
      {own && !ok && <small role="alert">Choose a time that is still to come</small>}
    </div>
  );
};

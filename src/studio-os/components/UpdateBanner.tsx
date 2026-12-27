/** "New version ready", when the site has a newer build than this tab. On phones and tablets it is a slim line on the dock, so it covers nothing; elsewhere one small pill. */
import React, { useState } from "react";
import { X } from "lucide-react";
import { useNewVersion } from "../../lib/useNewVersion";
import "./UpdateBanner.css";

export const UpdateBanner: React.FC<{ place?: "dock" | "float" }> = ({ place = "float" }) => {
  const ready = useNewVersion(60), [later, setLater] = useState(false);
  if (!ready || later) return null;
  return (
    <div className="sos-up" data-place={place} role="status">
      <span>New version ready</span>
      <button type="button" className="sos-up-go" onClick={() => location.reload()}>Reload</button>
      <button type="button" className="sos-up-x" aria-label="Not now" title="Not now" onClick={() => setLater(true)}><X aria-hidden /></button>
    </div>
  );
};

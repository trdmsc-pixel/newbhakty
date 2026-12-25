/**
 * Shows "A new version of Studio OS is ready — Reload" when the site has a
 * newer build than the one running in this tab.
 */
import React from "react";
import { RefreshCw } from "lucide-react";
import { useNewVersion } from "../../lib/useNewVersion";

export const UpdateBanner: React.FC = () => {
  const ready = useNewVersion(60);
  if (!ready) return null;
  return (
    <div className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-[120] flex items-center gap-3 pl-4 pr-2 py-2 rounded-full shadow-xl text-[13px] font-medium" style={{ background: "#16181D", color: "#fff" }} role="status">
      A new version is ready — reload to get the latest
      <button type="button" onClick={() => location.reload()} className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full font-semibold" style={{ background: "var(--sos-primary-fill)" }}>
        <RefreshCw className="w-3.5 h-3.5" /> Reload
      </button>
    </div>
  );
};

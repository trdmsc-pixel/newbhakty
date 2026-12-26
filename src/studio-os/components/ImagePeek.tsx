/** A closer look at one picture, from a light copy. The original opens only when asked for. */
import React, { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, ChevronLeft, ChevronRight, X } from "lucide-react";
import { PreviewImg } from "../../components/PreviewImg";
import { fullUrl } from "../../lib/imagePreview";

export const ImagePeek: React.FC<{ url: string; name: string; onClose: () => void; onStep?: (n: number) => void }> = ({ url, name, onClose, onStep }) => {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = box.current; if (d && !d.open) d.showModal(); return () => d?.close(); }, []);
  return createPortal(
    <dialog ref={box} className="fb-peek-view" aria-label={name} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={(e) => { if (onStep && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { e.preventDefault(); onStep(e.key === "ArrowLeft" ? -1 : 1); } }}>
      <div>
        <PreviewImg url={url} width={640} first={320} fit="contain" className="fb-peek-img" alt={name} />
        <footer>
          <strong>{name}</strong>
          {onStep && <><button type="button" className="fb-round" aria-label="Previous picture" onClick={() => onStep(-1)}><ChevronLeft className="w-4 h-4" /></button><button type="button" className="fb-round" aria-label="Next picture" onClick={() => onStep(1)}><ChevronRight className="w-4 h-4" /></button></>}
          <button type="button" className="fb-link" onClick={async () => { const u = await fullUrl(url); if (u) window.open(u, "_blank", "noopener"); }}>Original <ArrowUpRight size={13} aria-hidden="true" /></button>
          <button type="button" className="fb-round" aria-label="Close" onClick={onClose}><X className="w-4 h-4" /></button>
        </footer>
      </div>
    </dialog>,
    document.querySelector(".studio-os-root") || document.body,
  );
};

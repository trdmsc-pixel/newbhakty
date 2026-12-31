/** Local canvas preview of the exact generated PDF. Native PDF iframes on iOS
 * can expose only the first page; explicit controls work across screen sizes. */
import React, { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, PDFDocumentLoadingTask, RenderTask } from "pdfjs-dist";

let pdfEngine: Promise<typeof import("pdfjs-dist")> | undefined;
function pdfjs() {
  return pdfEngine ??= Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]).then(([lib, worker]) => {
    lib.GlobalWorkerOptions.workerSrc = worker.default;
    return lib;
  });
}

export function InvoicePdfPreview({ url, title }: { url: string; title: string }) {
  const [loaded, setLoaded] = useState<{ url: string; doc: PDFDocumentProxy } | null>(null);
  const [page, setPage] = useState(1);
  const [width, setWidth] = useState(0);
  const [error, setError] = useState("");
  const [rendered, setRendered] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const document = loaded?.url === url ? loaded.doc : null;

  useEffect(() => {
    let active = true;
    let task: PDFDocumentLoadingTask | undefined;
    setLoaded(null);
    setPage(1);
    setError("");
    setRendered(false);
    void pdfjs().then(async (lib) => {
      if (!active) return;
      task = lib.getDocument({ url, isEvalSupported: false, enableXfa: false });
      const doc = await task.promise;
      if (active) setLoaded({ url, doc });
    }).catch(() => { if (active) setError("Preview could not load. Open the full PDF instead."); });
    return () => { active = false; void task?.destroy().catch(() => {}); };
  }, [url]);

  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!document || !width || !canvas.current) return;
    let active = true;
    let renderTask: RenderTask | undefined;
    setRendered(false);
    setError("");
    const el = canvas.current;
    const current = Math.min(page, document.numPages);
    void document.getPage(current).then((pdfPage) => {
      if (!active) return;
      const original = pdfPage.getViewport({ scale: 1 });
      const cssWidth = Math.min(Math.max(120, width - 24), 1000);
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
      const scale = cssWidth / original.width;
      const bounds = pdfPage.getViewport({ scale: scale * pixelRatio });
      const context = el.getContext("2d");
      if (!context) throw new Error("Canvas unavailable");
      el.width = Math.ceil(bounds.width);
      el.height = Math.ceil(bounds.height);
      el.style.width = `${cssWidth}px`;
      el.style.height = `${bounds.height / pixelRatio}px`;
      renderTask = pdfPage.render({ canvasContext: context, viewport: bounds });
      return renderTask.promise.then(() => { if (active) setRendered(true); });
    }).catch(() => { if (active) setError("This page could not render. Open the full PDF instead."); });
    return () => { active = false; renderTask?.cancel(); };
  }, [document, page, width]);

  const count = document?.numPages || 0;
  const navClass = "min-h-9 px-3 rounded-md bg-white/10 hover:bg-white/20 disabled:opacity-35 disabled:cursor-not-allowed";
  return (
    <div className="flex h-full min-h-0 flex-col" aria-label={title}>
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-[#303336] text-white text-sm">
        <div className="flex items-center gap-2">
          <button type="button" aria-label="Previous PDF page" className={navClass}
            disabled={!count || page <= 1} onClick={() => { setRendered(false); setPage((n) => Math.max(1, n - 1)); }}>‹ Prev</button>
          <span className="tabular-nums" aria-live="polite">{count ? `Page ${page} of ${count}` : "Loading PDF…"}</span>
          <button type="button" aria-label="Next PDF page" className={navClass}
            disabled={!count || page >= count} onClick={() => { setRendered(false); setPage((n) => Math.min(count, n + 1)); }}>Next ›</button>
        </div>
        <a href={url} target="_blank" rel="noopener noreferrer" className="text-xs underline underline-offset-2 min-h-9 flex items-center">Open full PDF ↗</a>
      </div>
      <div ref={viewport} className="relative flex-1 min-h-0 overflow-auto bg-[#525659]" tabIndex={0} aria-label="PDF page area">
        <div className="min-h-full flex flex-col items-center p-3">
          {!rendered && !error && <p className="mt-8 text-sm text-white/80" role="status">Rendering page…</p>}
          {error && <p className="mt-8 text-center text-sm text-white/90" role="alert">{error}</p>}
          <canvas ref={canvas} aria-label={`${title}, page ${page} of ${count || "unknown"}`}
            className="bg-white shadow-lg max-w-none" style={{ display: rendered && !error ? "block" : "none" }} />
        </div>
      </div>
    </div>
  );
}

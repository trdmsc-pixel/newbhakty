import React, { useEffect, useLayoutEffect, useRef, useState } from "react";

/** Renders just the visible fixed-height rows plus overscan, without eagerly fetching video tiles. */
export function MediaWindow<T>({ items, itemKey, render, rowHeight, minWidth = 155, resetKey, label, height = "min(58vh, 570px)" }: {
  items: T[]; itemKey: (item: T) => string; render: (item: T) => React.ReactNode;
  rowHeight: number; minWidth?: number; resetKey: string; label: string; height?: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ y: 0, width: 400, height: 400 });
  const [heldIndex, setHeldIndex] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const update = () => setView((old) => ({ ...old, width: el.clientWidth, height: el.clientHeight }));
    update();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : undefined;
    observer?.observe(el);
    return () => observer?.disconnect();
  }, []);
  useEffect(() => {
    if (root.current) root.current.scrollTop = 0;
    setView((old) => ({ ...old, y: 0 }));
    setHeldIndex(null);
  }, [resetKey]);
  const columns = Math.max(1, Math.floor(view.width / minWidth));
  const rows = Math.ceil(items.length / columns);
  const rowFrom = Math.max(0, Math.floor(view.y / rowHeight) - 2);
  const rowTo = Math.min(rows, Math.ceil((view.y + view.height) / rowHeight) + 2);
  const indices = new Set(Array.from({ length: Math.max(0, rowTo - rowFrom) }, (_, i) => rowFrom + i));
  if (heldIndex != null && heldIndex < items.length) indices.add(Math.floor(heldIndex / columns));
  const page = (direction: number) => {
    const el = root.current;
    if (el) el.scrollTop += direction * Math.max(rowHeight, el.clientHeight - rowHeight);
  };
  return <div>
    <div ref={root} onScroll={(event) => {
      const y = event.currentTarget.scrollTop;
      setView((old) => old.y === y ? old : { ...old, y });
    }} tabIndex={0} role="region" aria-label={label} className="relative overflow-auto overscroll-contain" style={{ height: `min(${height}, ${Math.max(rowHeight, rows * rowHeight)}px)` }}>
      <div role="list" style={{ height: rows * rowHeight, position: "relative" }}>
        {[...indices].sort((a, b) => a - b).map((row) => <div key={row} role="presentation" style={{ position: "absolute", inset: `${row * rowHeight}px 0 auto`, height: rowHeight, display: "grid", gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gap: 6, padding: "2px 4px" }}>
          {items.slice(row * columns, (row + 1) * columns).map((item, offset) => {
            const index = row * columns + offset;
            return <div key={itemKey(item)} role="listitem" aria-posinset={index + 1} aria-setsize={items.length} className="min-w-0 min-h-0" onFocusCapture={() => setHeldIndex(index)} onBlurCapture={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setHeldIndex(null); }}>{render(item)}</div>;
          })}
        </div>)}
      </div>
    </div>
    {rows * rowHeight > view.height + 1 && <div className="flex gap-2 items-center justify-end mt-1 px-1 text-xs text-[var(--a-text-2)]">
      <span aria-hidden="true">{Math.min(items.length, Math.floor(view.y / rowHeight) * columns + 1)}–{Math.min(items.length, Math.ceil((view.y + view.height) / rowHeight) * columns)} of {items.length}</span>
      <button type="button" className="min-h-9 px-2 rounded-md border border-[var(--a-line)] disabled:opacity-50" disabled={view.y <= 0} onClick={() => page(-1)}>Previous files</button>
      <button type="button" className="min-h-9 px-2 rounded-md border border-[var(--a-line)] disabled:opacity-50" disabled={view.y + view.height >= rows * rowHeight - 1} onClick={() => page(1)}>More files</button>
    </div>}
  </div>;
}

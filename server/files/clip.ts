export interface Clip { seconds: number; width: number; height: number; sound: boolean }
/** Length, size and sound of an MP4 or MOV from its index alone. Null when it cannot be read as a video. */
export async function readClip(read: (from: number, to: number) => Promise<Buffer>, size: number): Promise<Clip | null> {
  let at = 0, moov: Buffer | null = null;
  for (let i = 0; i < 200 && at + 8 <= size; i++) {
    const h = await read(at, Math.min(at + 15, size - 1));
    let n = h.readUInt32BE(0); const type = h.toString("latin1", 4, 8);
    if (n === 1 && h.length >= 16) n = Number(h.readBigUInt64BE(8)); else if (n === 0) n = size - at;
    if (n < 8 || at + n > size || (i === 0 && !["ftyp", "wide", "mdat", "moov", "free", "skip"].includes(type))) return null;
    if (type === "moov") { if (n > 64e6) return null; moov = await read(at, at + n - 1); break; }
    at += n;
  }
  if (!moov) return null;
  const boxes = (from: number, to: number) => { const out: { type: string; from: number; to: number }[] = []; for (let p = from; p + 8 <= to;) { const n = moov!.readUInt32BE(p); if (n < 8 || p + n > to) break; out.push({ type: moov!.toString("latin1", p + 4, p + 8), from: p + 8, to: p + n }); p += n; } return out; };
  try {
    const top = boxes(8, moov.length), mv = top.find((b) => b.type === "mvhd");
    if (!mv) return null;
    const long = moov[mv.from] === 1, scale = moov.readUInt32BE(mv.from + (long ? 20 : 12)), length = long ? Number(moov.readBigUInt64BE(mv.from + 24)) : moov.readUInt32BE(mv.from + 16);
    let width = 0, height = 0, sound = false;
    for (const t of top.filter((b) => b.type === "trak")) {
      const inner = boxes(t.from, t.to), md = inner.find((b) => b.type === "mdia"), hd = md && boxes(md.from, md.to).find((b) => b.type === "hdlr"), tk = inner.find((b) => b.type === "tkhd");
      const kind = hd && moov.toString("latin1", hd.from + 8, hd.from + 12);
      if (kind === "soun") sound = true;
      if (kind === "vide" && tk && !width) {
        const m = tk.from + (moov[tk.from] === 1 ? 52 : 40), turned = moov.readInt32BE(m) === 0 && moov.readInt32BE(m + 4) !== 0, w = moov.readUInt32BE(m + 36) / 65536, h = moov.readUInt32BE(m + 40) / 65536;
        [width, height] = turned ? [h, w] : [w, h];
      }
    }
    return width && height && scale && length ? { seconds: length / scale, width: Math.round(width), height: Math.round(height), sound } : null;
  } catch { return null; }
}

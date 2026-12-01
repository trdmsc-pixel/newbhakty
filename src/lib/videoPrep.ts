/**
 * Video preparation for the site, in the browser (WebCodecs via Mediabunny).
 *
 *  1. Anything longer than 30 s is trimmed to the first 30 s. The trim copies the
 *     original frames (no re-encode), so quality is untouched.
 *  2. Only if the file is still over the upload limit is it re-encoded: H.264 at
 *     the highest bitrate that fits (never above the source's own bitrate), long
 *     side capped at 1920 px only when the budget is too small for more.
 *  3. If even that doesn't fit, the clip is shortened until it does.
 *
 * Works on a local file (Blob) or a URL that answers range requests (our
 * /api/drive/<id> stream), reading only the parts it needs.
 */
import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  Conversion,
  Input,
  MATROSKA,
  Mp4OutputFormat,
  Output,
  UrlSource,
  WEBM,
  WebMOutputFormat,
  canEncodeVideo,
} from "mediabunny";

export const MAX_VIDEO_SECONDS = 30;
const AUDIO_BPS = 192_000;
const MAX_VIDEO_BPS = 25_000_000;
/** Below this, 1080p starts to look soft — trim instead of going lower. */
const MIN_VIDEO_BPS = 8_000_000;

export interface PreparedVideo {
  blob: Blob;
  ext: "mp4" | "webm";
  seconds: number;
  trimmed: boolean;
  compressed: boolean;
  /** Re-encoded from HEVC (or another codec browsers can't all play) to H.264. */
  converted?: boolean;
}

type Progress = (msg: string) => void;

const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;

async function run(input: Input, end: number, webm: boolean, video: Record<string, unknown> | undefined, label: string, onProgress?: Progress) {
  const target = new BufferTarget();
  const output = new Output({ format: webm ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: "in-memory" }), target });
  const conv = await Conversion.init({
    input,
    output,
    trim: { start: 0, end },
    video: video as any,
 // Audio is copied untouched whenever the container allows it.
    showWarnings: false,
  });
  if (!conv.isValid) throw new Error("This browser can't process that video format.");
  conv.onProgress = (p: number) => onProgress?.(`${label} ${Math.min(99, Math.round(p * 100))}%`);
  await conv.execute();
  if (!target.buffer) throw new Error("Video processing produced no output.");
  return new Blob([target.buffer], { type: webm ? "video/webm" : "video/mp4" });
}

/**
 * Returns the prepared video, or null when the original can be uploaded as is
 * (≤ 30 s and within the limit).
 */
export async function prepareVideo(src: Blob | string, limitBytes: number, onProgress?: Progress): Promise<PreparedVideo | null> {
  const source = typeof src === "string" ? new UrlSource(src) : new BlobSource(src);
  const input = new Input({ source, formats: ALL_FORMATS });
  try {
    onProgress?.("Reading video…");
    const duration = await input.computeDuration();
    if (!duration || !isFinite(duration)) throw new Error("Could not read the video's length.");
    const size = typeof src === "string" ? await source.getSizeOrNull().catch(() => null) : src.size;
    const needsTrim = duration > MAX_VIDEO_SECONDS + 0.25;
    let len = Math.min(duration, MAX_VIDEO_SECONDS);

    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error("No video track found.");
    // HEVC / H.265 (iPhone, many AI tools) doesn't play in Firefox or on many PCs and
    // Android phones — always convert it to H.264, which plays everywhere.
    const codec = String(track.codec || "");
    const webSafe = ["avc", "vp9", "vp8", "av1"].includes(codec);
    if (!webSafe && !(await track.canDecode())) {
      throw new Error(`This browser can't read ${codec === "hevc" ? "HEVC (H.265)" : codec || "this"} video. Open the admin in Chrome or Safari on a Mac, or export the video as H.264 MP4.`);
    }

    if (typeof src !== "string" && webSafe && !needsTrim && src.size <= limitBytes) return null;

    const format = await input.getFormat();
    const srcIsWebm = format === WEBM || format === MATROSKA;
    // H.264 needs roughly 1.8× HEVC's bitrate for the same picture.
    const sourceBps = size ? ((size * 8) / duration) * (codec === "hevc" ? 1.8 : 1) : Infinity;

    // 1. Lossless trim (frames copied as they are).
    if (webSafe && (needsTrim || typeof src === "string")) {
      const estimate = size ? (size * len) / duration : 0;
      if (!size || estimate <= limitBytes * 1.05) {
        const blob = await run(input, len, srcIsWebm, undefined, needsTrim ? `Trimming to ${MAX_VIDEO_SECONDS}s (no quality loss)…` : "Preparing…", onProgress);
        if (blob.size <= limitBytes) return { blob, ext: srcIsWebm ? "webm" : "mp4", seconds: len, trimmed: needsTrim, compressed: false };
      }
    }

    // 2. Re-encode at the best bitrate that fits; 3. shorten if it still doesn't.
    if (!webSafe) onProgress?.("Converting to H.264 so it plays on every browser…");
    const w = track.displayWidth;
    const h = track.displayHeight;
    let overshoot = 1; // encoders can overshoot their target on very detailed footage
    for (let attempt = 0; attempt < 4; attempt++) {
      const budget = ((limitBytes * 0.94 * 8) / len - AUDIO_BPS) / overshoot;
      const bitrate = Math.floor(Math.min(MAX_VIDEO_BPS, budget, Math.max(MIN_VIDEO_BPS, sourceBps * 0.98)));
      const long = Math.max(w, h);
      const scale = long > 1920 && bitrate < 16_000_000 ? 1920 / long : 1;
      const width = Math.round((w * scale) / 2) * 2;
      const height = Math.round((h * scale) / 2) * 2;
      const avc = await canEncodeVideo("avc", { width, height, bitrate });
      const webm = !avc;
      const codec = avc ? "avc" : "vp9";
      const blob = await run(
        input,
        len,
        webm,
        { codec, bitrate, ...(scale < 1 ? { width, height, fit: "contain" } : {}), keyFrameInterval: 2, forceTranscode: true, hardwareAcceleration: "no-preference" },
        `Optimising${len < duration ? ` ${Math.round(len)}s` : ""} at ${(bitrate / 1e6).toFixed(1)} Mbps${scale < 1 ? `, ${width}×${height}` : ""}…`,
        onProgress
      );
      if (blob.size <= limitBytes) {
        onProgress?.(`Optimised to ${mb(blob.size)}.`);
        return { blob, ext: webm ? "webm" : "mp4", seconds: len, trimmed: len < duration - 0.25, compressed: true, converted: !webSafe };
      }
      // Too big: first lower the bitrate (while it stays high enough to look clean), then shorten.
      const ratio = blob.size / (limitBytes * 0.94);
      if (bitrate / ratio >= MIN_VIDEO_BPS) overshoot *= ratio;
      else len = Math.max(3, len * ((limitBytes * 0.92) / blob.size));
    }
    throw new Error(`Couldn't fit the video under ${mb(limitBytes)}.`);
  } finally {
    input.dispose();
  }
}

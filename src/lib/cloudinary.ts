import { adminAuthHeaders } from "./adminAuth";
/**
 * GitHub Media Upload Uploader (Transparent Replacement for Cloudinary)
 * Reads media files on the client and uploads them to the GitHub media branch repository.
 */

// Keep isCloudinaryConfigured true so that AdminPanel enables uploading
export const isCloudinaryConfigured = true;
export const cloudinaryCloudName = "github-cdn";
export const cloudinaryUploadPreset = "github-cdn";

const compressImage = async (file: File): Promise<Blob | File> => {
  const isPng = file.type === "image/png" || file.name.toLowerCase().endsWith(".png");
  const isSvg = file.type === "image/svg+xml" || file.name.toLowerCase().endsWith(".svg");
  const isGif = file.type === "image/gif" || file.name.toLowerCase().endsWith(".gif");
  const isWebp = file.type === "image/webp" || file.name.toLowerCase().endsWith(".webp");

  // PERMANENT FIX: Never touch, convert, or compress PNG, SVG, GIF, or WebP files!
  // Always return the exact original file bytes to preserve 100% alpha transparency and original resolution.
  if (isPng || isSvg || isGif || isWebp) {
    return file;
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.src = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(img.src);
      const canvas = document.createElement("canvas");
      let width = img.width;
      let height = img.height;

      // Downscale if image is excessively large (e.g. > 2000px)
      const MAX_WIDTH = 2000;
      const MAX_HEIGHT = 2000;
      if (width > MAX_WIDTH || height > MAX_HEIGHT) {
        if (width > height) {
          height = Math.round((height * MAX_WIDTH) / width);
          width = MAX_WIDTH;
        } else {
          width = Math.round((width * MAX_HEIGHT) / height);
          height = MAX_HEIGHT;
        }
      } else if (isPng) {
        // Under dimensions, return original file without modifying
        resolve(file);
        return;
      }

      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(file); // Fallback
        return;
      }

      // Explicitly clear transparent canvas buffer so transparent pixels are NOT filled with black
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);

      // CRITICAL: PNG must always be exported as "image/png" to preserve full alpha transparency.
      // Never use "image/jpeg" for PNGs because JPEG lacks alpha and turns transparent pixels solid black!
      const outputMime = isPng
        ? "image/png"
        : file.type === "image/webp"
        ? "image/webp"
        : "image/jpeg";
      const quality = isPng ? undefined : 0.85;

      canvas.toBlob(
        (blob) => {
          if (blob) {
            resolve(blob.size < file.size ? blob : file);
          } else {
            resolve(file);
          }
        },
        outputMime,
        quality
      );
    };
    img.onerror = () => {
      resolve(file); // Fallback
    };
  });
};

const compressVideo = async (
  file: File,
  onProgress?: (progress: string) => void
): Promise<Blob | File> => {
  if (typeof MediaRecorder === "undefined" || !HTMLCanvasElement.prototype.captureStream) {
    console.warn("MediaRecorder or Canvas captureStream not supported in this browser.");
    return file;
  }

  return new Promise((resolve) => {
    const video = document.createElement("video");
    
    // Safety timeout: 10 seconds to load video metadata
    const loadTimeout = setTimeout(() => {
      console.warn("Video metadata loading timed out. Using original file.");
      cleanup();
      resolve(file);
    }, 10000);

    let audioCtx: AudioContext | null = null;
    let animationFrameId: number;

    const cleanup = () => {
      clearTimeout(loadTimeout);
      cancelAnimationFrame(animationFrameId);
      if (video.src) {
        URL.revokeObjectURL(video.src);
      }
      if (video.parentNode) {
        video.parentNode.removeChild(video);
      }
      if (audioCtx && audioCtx.state !== "closed") {
        audioCtx.close();
      }
    };

    video.style.position = "fixed";
    video.style.left = "-9999px";
    video.style.top = "-9999px";
    video.style.width = "100px";
    video.style.height = "100px";
    video.style.opacity = "0";
    video.style.pointerEvents = "none";
    document.body.appendChild(video);

    video.src = URL.createObjectURL(file);
    video.muted = true;
    video.playsInline = true;

    video.onloadedmetadata = async () => {
      clearTimeout(loadTimeout);
      
      const duration = video.duration;
      if (!duration || isNaN(duration)) {
        cleanup();
        resolve(file);
        return;
      }

      // Dynamic Bitrate computation to fit inside 24 MB target (safely under 25 MB limit)
      const targetSize = 46 * 1024 * 1024; // just under the 50 MB upload limit
      let targetBitrate = Math.floor((targetSize * 8) / duration);
      targetBitrate = Math.max(4000000, Math.min(16000000, targetBitrate)); // 4–16 Mbps: keeps it sharp

      // Resolution optimization (max 1280px width or height)
      let width = video.videoWidth;
      let height = video.videoHeight;
      const MAX_RESOLUTION = 1920;
      if (width > MAX_RESOLUTION || height > MAX_RESOLUTION) {
        if (width > height) {
          height = Math.round((height * MAX_RESOLUTION) / width);
          width = MAX_RESOLUTION;
        } else {
          width = Math.round((width * MAX_RESOLUTION) / height);
          height = MAX_RESOLUTION;
        }
      }

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        cleanup();
        resolve(file);
        return;
      }

      // Capture canvas stream at 30fps
      const videoStream = canvas.captureStream(30);

      // Extract and mix Audio using Web Audio API
      let audioStream: MediaStream | null = null;
      try {
        audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
        const source = audioCtx.createMediaElementSource(video);
        const dest = audioCtx.createMediaStreamDestination();
        source.connect(dest);
        
        // If suspended (common in browser auto-play policies), resume it
        if (audioCtx.state === "suspended") {
          await audioCtx.resume();
        }
        audioStream = dest.stream;
      } catch (e) {
        console.warn("AudioContext setup failed, compressing silent video", e);
      }

      // Mix tracks
      const tracks: MediaStreamTrack[] = [...videoStream.getVideoTracks()];
      if (audioStream) {
        tracks.push(...audioStream.getAudioTracks());
      }
      const combinedStream = new MediaStream(tracks);

      // Detect supported container format
      let mimeType = "video/webm;codecs=vp9";
      if (!MediaRecorder.isTypeSupported(mimeType)) {
        mimeType = "video/webm;codecs=vp8";
      }
      if (!MediaRecorder.isTypeSupported(mimeType)) {
        mimeType = "video/webm";
      }
      if (!MediaRecorder.isTypeSupported(mimeType)) {
        mimeType = "video/mp4;codecs=h264";
      }
      if (!MediaRecorder.isTypeSupported(mimeType)) {
        mimeType = ""; // Browser fallback
      }

      const chunks: Blob[] = [];
      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(combinedStream, {
          mimeType: mimeType || undefined,
          videoBitsPerSecond: targetBitrate
        });
      } catch (e) {
        console.warn("MediaRecorder configuration failed, using default", e);
        try {
          recorder = new MediaRecorder(combinedStream);
        } catch (err) {
          cleanup();
          resolve(file);
          return;
        }
      }

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          chunks.push(e.data);
        }
      };

      recorder.onstop = () => {
        const finalBlob = new Blob(chunks, { type: mimeType || "video/webm" });
        cleanup();
        resolve(finalBlob.size < file.size ? finalBlob : file);
      };

      const drawFrame = () => {
        if (video.paused || video.ended) return;
        ctx.drawImage(video, 0, 0, width, height);

        if (onProgress) {
          const pct = Math.min(99, Math.round((video.currentTime / duration) * 100));
          onProgress(`Compressing video: ${pct}% (${Math.round(video.currentTime)}s / ${Math.round(duration)}s)...`);
        }

        animationFrameId = requestAnimationFrame(drawFrame);
      };

      video.onplay = () => {
        animationFrameId = requestAnimationFrame(drawFrame);
      };

      video.onended = () => {
        recorder.stop();
      };

      video.onerror = (err) => {
        console.error("Video processing playback error:", err);
        cleanup();
        resolve(file);
      };

      try {
        recorder.start();
        video.currentTime = 0;
        video.play().catch((err) => {
          console.warn("Unmuted autoplay blocked, retrying muted...", err);
          video.muted = true;
          video.play().catch((playErr) => {
            console.error("Playback failed entirely:", playErr);
            cleanup();
            resolve(file);
          });
        });
      } catch (err) {
        console.error("Recorder start error:", err);
        cleanup();
        resolve(file);
      }
    };

    video.onerror = (e) => {
      console.error("Failed to load video file source.", e);
      cleanup();
      resolve(file);
    };
  });
};

export const MEDIA_UPLOAD_LIMIT_MB = 50;
const SINGLE_REQUEST_MAX_BYTES = 3 * 1024 * 1024;
const CHUNK_BYTES = 2.5 * 1024 * 1024; // ~3.4 MB once base64-encoded, under Vercel's 4.5 MB

/** Final file name: keep the original, adjusting the extension when we re-encoded. */
function targetNameFor(file: File, blob: Blob): string {
  let name = file.name;
  const setExt = (ext: string) => {
    const parts = name.split(".");
    if (parts.length > 1) {
      parts[parts.length - 1] = ext;
      name = parts.join(".");
    } else name += `.${ext}`;
  };
  if (file.type === "image/jpeg" && blob.type === "image/jpeg" && !/\.(jpe?g)$/i.test(name)) setExt("jpg");
  if (file.type.startsWith("video/") && blob.type.includes("webm") && !/\.webm$/i.test(name)) setExt("webm");
  return name;
}

const blobToBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] || "");
    r.onerror = () => reject(new Error("Failed to read local file contents."));
    r.readAsDataURL(blob);
  });

async function postJson(url: string, body: unknown, timeoutMs: number) {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method: "POST", headers: { ...(await adminAuthHeaders()), "Content-Type": "application/json" }, body: JSON.stringify(body), signal: controller.signal });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || data?.message || `Server media upload error (HTTP ${res.status}).`);
    return data;
  } catch (err: any) {
    if (err?.name === "AbortError") throw new Error("Upload timed out — please check your connection and try again.");
    throw err;
  } finally {
    clearTimeout(t);
  }
}

/** Large files: send ~2.5 MB chunks, then ask the server to assemble and commit to GitHub. */
async function uploadInChunks(blob: Blob, fileName: string, onProgress?: (p: string) => void): Promise<string> {
  const total = Math.ceil(blob.size / CHUNK_BYTES);
  const parts: string[] = new Array(total);
  let done = 0;
  const sendChunk = async (i: number) => {
    const data = await blobToBase64(blob.slice(i * CHUNK_BYTES, Math.min(blob.size, (i + 1) * CHUNK_BYTES)));
    let lastErr: any;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await postJson("/api/media-upload/chunk", { data }, 60000);
        parts[i] = res.sha;
        done++;
        onProgress?.(`Uploading ${Math.round((done / total) * 100)}% (${(blob.size / 1048576).toFixed(1)} MB)…`);
        return;
      } catch (err) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
      }
    }
    throw lastErr;
  };
  onProgress?.(`Uploading 0% (${(blob.size / 1048576).toFixed(1)} MB)…`);
  // Three chunks in flight at a time.
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(3, total) }, async () => {
      while (next < total) await sendChunk(next++);
    })
  );
  onProgress?.("Saving file to the media library…");
  const res = await postJson("/api/media-upload/finish", { fileName, parts }, 90000);
  onProgress?.("File uploaded successfully!");
  return res.url;
}

export const uploadToCloudinary = async (
  file: File,
  onProgress?: (progress: string) => void,
  opts: { skipVideoPrep?: boolean } = {}
): Promise<string> => {
  let activeBlob: Blob | File = file;

  const isPng = file.type === "image/png" || file.name.toLowerCase().endsWith(".png");
  const isSvg = file.type === "image/svg+xml" || file.name.toLowerCase().endsWith(".svg");
  const isGif = file.type === "image/gif" || file.name.toLowerCase().endsWith(".gif");
  const isWebp = file.type === "image/webp" || file.name.toLowerCase().endsWith(".webp");

  // PERMANENT FIX: PNGs, SVGs, GIFs, and WebPs ALWAYS retain their original untouched file bytes!
  // NEVER convert PNG to JPEG or touch canvas!
  if (isPng || isSvg || isGif || isWebp) {
    activeBlob = file;
  } else if (file.type.startsWith("image/") && file.size > 2 * 1024 * 1024) {
    // Only compress large non-PNG images (e.g. huge JPEGs > 2MB)
    if (onProgress) {
      onProgress("Compressing and optimizing JPEG image quality...");
    }
    try {
      activeBlob = await compressImage(file);
    } catch (e) {
      console.warn("Image compression failed, using original file", e);
    }
  }

  let uploadName = file.name;
  const isVideoFile = file.type.startsWith("video/") || /\.(mp4|webm|mov|m4v|mkv)$/i.test(file.name);
  if (isVideoFile && !opts.skipVideoPrep) {
    // Over 30 s → trimmed to 30 s (frames copied, no quality loss). Over the limit →
    // re-encoded at the best bitrate that fits, then shortened only if still too big.
    try {
      const { prepareVideo } = await import("./videoPrep");
      const prepared = await prepareVideo(file, MEDIA_UPLOAD_LIMIT_MB * 1024 * 1024, onProgress);
      if (prepared) {
        activeBlob = prepared.blob;
        uploadName = file.name.replace(/\.[^.]+$/, "") + `.${prepared.ext}`;
      }
    } catch (e: any) {
      console.warn("Video preparation failed", e);
      // HEVC in a browser that can't decode it: say so rather than upload a file many visitors can't play.
      if (/can't read/i.test(e?.message || "")) throw e;
      if (file.size > MEDIA_UPLOAD_LIMIT_MB * 1024 * 1024) {
        onProgress?.("Optimizing video bitrate and resolution...");
        try {
          activeBlob = await compressVideo(file, onProgress);
        } catch {
          /* fall through to the size check */
        }
      }
    }
  }

  // Per-file limit: 50 MB (GitHub's recommended maximum for a single file).
  const limitBytes = MEDIA_UPLOAD_LIMIT_MB * 1024 * 1024;
  if (activeBlob.size > limitBytes) {
    throw new Error(`File is too large (${(activeBlob.size / 1024 / 1024).toFixed(1)} MB) even after compression. Maximum upload size is ${MEDIA_UPLOAD_LIMIT_MB} MB.`);
  }

  // Vercel caps each request at 4.5 MB, so anything above ~3 MB goes up in chunks.
  if (activeBlob.size > SINGLE_REQUEST_MAX_BYTES) {
    return uploadInChunks(activeBlob, uploadName !== file.name ? uploadName : targetNameFor(file, activeBlob), onProgress);
  }

  if (onProgress) {
    onProgress("Initiating upload stream...");
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    
    reader.onload = async () => {
      try {
        if (onProgress) {
          onProgress("Uploading file to media server...");
        }

        const base64Data = reader.result as string;

        let targetName = uploadName;
        // Adjust image extensions only if original was JPEG and compressed to JPEG
        if (
          file.type === "image/jpeg" &&
          activeBlob.type === "image/jpeg" &&
          !targetName.toLowerCase().endsWith(".jpg") &&
          !targetName.toLowerCase().endsWith(".jpeg")
        ) {
          const parts = targetName.split(".");
          if (parts.length > 1) {
            parts[parts.length - 1] = "jpg";
            targetName = parts.join(".");
          } else {
            targetName += ".jpg";
          }
        }
        // Adjust video extensions if compressed to WebM
        if (file.type.startsWith("video/") && activeBlob.type.includes("webm") && !targetName.toLowerCase().endsWith(".webm")) {
          const parts = targetName.split(".");
          if (parts.length > 1) {
            parts[parts.length - 1] = "webm";
            targetName = parts.join(".");
          } else {
            targetName += ".webm";
          }
        }

        // Upload through server-side media endpoint
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 90000); // 90s timeout

        try {
          const res = await fetch("/api/media-upload", {
            method: "POST",
            headers: {
              ...(await adminAuthHeaders()), "Content-Type": "application/json"
            },
            body: JSON.stringify({
              fileName: targetName,
              fileType: activeBlob.type,
              fileData: base64Data
            }),
            signal: controller.signal
          });
          clearTimeout(timeoutId);

          if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData?.error || errData?.message || `Server media upload error (HTTP ${res.status}).`);
          }

          const data = await res.json();
          if (onProgress) {
            onProgress("File uploaded successfully to CDN!");
          }
          resolve(data.url);
        } catch (fetchErr: any) {
          clearTimeout(timeoutId);
          if (fetchErr.name === "AbortError") {
            throw new Error("Upload request timed out after 90 seconds.");
          }
          throw fetchErr;
        }
      } catch (err: any) {
        console.error("Upload error:", err);
        reject(err);
      }
    };

    reader.onerror = (err) => {
      console.error("File reading error:", err);
      reject(new Error("Failed to read local file contents."));
    };

    // Read the file as data URL (base64 string)
    reader.readAsDataURL(activeBlob);
  });
};

/**
 * Optimizes a video URL.
 * Simply returns the URL as is since jsDelivr serves the raw file.
 */
export const optimizeVideoUrl = (url: string): string => {
  return url || "";
};

/**
 * Optimizes an image URL.
 */
export const optimizeImageUrl = (url: string): string => {
  return url || "";
};

/**
 * Optimizes a hero background video URL.
 */
export const optimizeHeroVideoUrl = (url: string): string => {
  return url || "";
};

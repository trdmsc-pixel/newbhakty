import React, { createContext, useContext, useRef, useState } from "react";
import { Upload, FolderOpen, Copy, Check, X, Film, Image as ImageIcon, Link2, Loader2 } from "lucide-react";
import { useToast } from "../../context/ToastContext";
import { Button } from "./Button";
import { driveId, drivePoster, mediaUrl } from "../../home/useHome";
import { uploadToCloudinary, MEDIA_UPLOAD_LIMIT_MB } from "../../lib/cloudinary";
import { LibraryPicker } from "./LibraryPicker";
import { uploadDigest, rememberUpload, resolveDuplicate, renameFile, type LibAsset } from "../mediaDuplicate";
import { describeMedia, imagePreview, pickPosterFrame, type MediaMeta } from "./mediaAI";

/**
 * Lets the admin shell register every upload in the global asset library,
 * without each tab having to wire it up.
 */
export const MediaUploadContext = createContext<{
  onUploaded?: (name: string, url: string, kind: "image" | "video") => void | Promise<unknown>;
  /** The media library — used to spot re-uploads of the same file. */
  assets?: LibAsset[];
  /** Removes a library file without prompting; false if it's still used somewhere. */
  removeAsset?: (id: string) => Promise<boolean>;
}>({});

export const uploadLimitHint = (type: "image" | "video" | "auto" = "auto") =>
  type === "video"
    ? `MP4 / WebM / MOV · over 30 s is trimmed to 30 s · over ${MEDIA_UPLOAD_LIMIT_MB} MB is optimised to fit, keeping quality`
    : type === "image"
    ? `Max ${MEDIA_UPLOAD_LIMIT_MB} MB per file · JPG / PNG / WebP / AVIF / GIF / SVG`
    : `Images up to ${MEDIA_UPLOAD_LIMIT_MB} MB · videos trimmed to 30 s and optimised to fit`;

export interface MediaFieldProps {
  value: string;
  onChange: (url: string) => void;
  onOpenLibrary?: () => void;
  /** @deprecated Uploads are handled inside MediaField; kept for compatibility. */
  onUpload?: () => void;
  placeholder?: string;
  label?: string;
  type?: "image" | "video" | "auto";
  className?: string;
  /** Called with an AI-picked poster frame (already uploaded) after a video upload. */
  onPoster?: (url: string) => void;
  /** What this media is used for (helps the AI write alt text / SEO). */
  aiContext?: string;
}

const looksLikeVideo = (url: string) => /\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(url) || /youtu\.?be|vimeo\.com|drive\.google\.com/i.test(url);

export const MediaField: React.FC<MediaFieldProps> = ({
  value,
  onChange,
  onOpenLibrary,
  placeholder = "No media selected",
  label,
  type = "auto",
  className = "",
  onPoster,
  aiContext,
}) => {
  const [ai, setAi] = useState<{ busy: string; meta?: MediaMeta; poster?: { url: string; preview: string; reason: string }; error?: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState("");
  const { onUploaded, assets = [], removeAsset } = useContext(MediaUploadContext);
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [linkMode, setLinkMode] = useState(false);
  const [picking, setPicking] = useState(false);
  const [draft, setDraft] = useState("");
  const videoRef = useRef<HTMLVideoElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const cleanUrl = (value || "").trim();
  const isVideo = type === "video" || (type === "auto" && looksLikeVideo(cleanUrl));
  const isEmbed = /youtu\.?be|vimeo\.com/i.test(cleanUrl);
  const isDrive = !!driveId(cleanUrl);
  const fileName = isDrive ? "Google Drive · share as “Anyone with the link”" : cleanUrl ? cleanUrl.split("/").pop()?.split("?")[0] || cleanUrl : placeholder;
  const accept = type === "video" ? "video/*" : type === "image" ? "image/*" : "image/*,video/*";

  const handleCopy = () => {
    if (!cleanUrl) return;
    navigator.clipboard.writeText(cleanUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleFile = async (file: File) => {
    const isVid = file.type.startsWith("video/") || /\.(mp4|webm|mov|m4v|mkv)$/i.test(file.name);
    // Videos are trimmed / optimised to fit (only the first 30 s is read); images are not.
    const tooBig = isVid ? file.size > 8 * 1024 * 1024 * 1024 : file.size > MEDIA_UPLOAD_LIMIT_MB * 1024 * 1024;
    if (tooBig) {
      toast.error(`${file.name} is ${(file.size / 1048576).toFixed(1)} MB — the limit is ${MEDIA_UPLOAD_LIMIT_MB} MB per file.`);
      return;
    }
    const kind0: "image" | "video" = isVid ? "video" : "image";
    const digest=await uploadDigest(file);
    const decision = await resolveDuplicate(file.name, kind0, assets,digest);
    if (!decision) {
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    if (decision.kind === "use") {
      onChange(decision.asset.url);
      toast.success(`Using “${decision.asset.name}” from the library — nothing uploaded. Remember to save.`);
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    file = renameFile(file, decision.name);
    setBusy(true);
    setProgress("Preparing…");
    try {
      const url = await uploadToCloudinary(file, (p) => setProgress(p));
      rememberUpload(digest,url,file.size);
      onChange(url);
      const kind = file.type.startsWith("video") || /\.(mp4|webm|mov)$/i.test(file.name) ? "video" : "image";
      try {
        await onUploaded?.(file.name, url, kind);
      } catch {
        /* library registration is best-effort; the field already has the file */
      }
      if (decision.replace) {
        const gone = await removeAsset?.(decision.replace.id).catch(() => false);
        toast.success(gone ? `Replaced “${file.name}” in the library. Remember to save.` : `Uploaded the new “${file.name}”. The old copy is still used elsewhere, so it was kept.`);
      } else toast.success(`Uploaded ${file.name} — applied to this field. Remember to save.`);
      void runAI(file, url, kind);
    } catch (err: any) {
      toast.error(err?.message || "Upload failed.");
    } finally {
      setBusy(false);
      setProgress("");
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  /** Drive link → trim to 30 s / optimise in the browser → host on the site (GitHub storage). */
  const hostDrive = async () => {
    const id = driveId(cleanUrl);
    if (!id) return;
    const decision = await resolveDuplicate(`drive_${id.slice(0, 10)}.mp4`, "video", assets);
    if (!decision) return;
    if (decision.kind === "use") {
      onChange(decision.asset.url);
      toast.success(`This Drive video is already hosted — using “${decision.asset.name}” from the library. Remember to save.`);
      return;
    }
    setBusy(true);
    setProgress("Reading Drive video…");
    try {
      const { prepareVideo } = await import("../../lib/videoPrep");
      const prepared = await prepareVideo(`/api/drive/${id}`, MEDIA_UPLOAD_LIMIT_MB * 1024 * 1024, (p) => setProgress(p));
      if (!prepared) throw new Error("Could not read the Drive video.");
      const name = decision.name.replace(/\.[^.]+$/, "") + `.${prepared.ext}`;
      const file = new File([prepared.blob], name, { type: prepared.blob.type });
      const url = await uploadToCloudinary(file, (p) => setProgress(p), { skipVideoPrep: true });
      onChange(url);
      try {
        await onUploaded?.(name, url, "video");
      } catch {
        /* best-effort */
      }
      if (decision.replace) await removeAsset?.(decision.replace.id).catch(() => false);
      const notes = [prepared.trimmed ? `trimmed to ${Math.round(prepared.seconds)} s` : "", prepared.converted ? "converted to H.264 so it plays everywhere" : prepared.compressed ? "optimised" : "kept original quality"].filter(Boolean).join(", ");
      toast.success(`Drive video hosted on the site (${(prepared.blob.size / 1048576).toFixed(1)} MB, ${notes}). Remember to save.`);
      void runAI(file, url, "video");
    } catch (err: any) {
      toast.error(err?.message || "Couldn't process the Drive video. Check it's shared as “Anyone with the link”.");
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  /** After upload: smart poster frame (videos) + alt text / SEO / tags (Gemini). Best-effort. */
  const runAI = async (file: File, url: string, kind: "image" | "video") => {
    try {
      let preview: string | undefined;
      let poster: { url: string; preview: string; reason: string } | undefined;
      if (kind === "video") {
        setAi({ busy: "Picking the best poster frame…" });
        const pick = await pickPosterFrame(file);
        const posterUrl = await uploadToCloudinary(pick.poster);
        try {
          await onUploaded?.(pick.poster.name, posterUrl, "image");
        } catch {
          /* best-effort */
        }
        poster = { url: posterUrl, preview: pick.preview, reason: pick.reason };
        preview = pick.preview;
        setAi({ busy: "Writing alt text & SEO…", poster });
      } else {
        setAi({ busy: "Writing alt text & SEO…" });
        preview = await imagePreview(file);
      }
      const meta = await describeMedia({ url, kind, name: file.name, poster: preview, context: aiContext || label });
      setAi({ busy: "", meta, poster });
    } catch (e: any) {
      setAi((a) => ({ ...(a || {}), busy: "", error: e?.message || "AI step skipped" }));
    }
  };

  const copy = (k: string, text: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedKey(k);
    setTimeout(() => setCopiedKey(""), 1500);
  };

  const applyLink = () => {
    const url = draft.trim();
    if (!url) return;
    if (!/^(https?:\/\/|\/api\/media\/|\/)/i.test(url)) {
      toast.error("Paste a full link (https://…) or a /api/media/… path.");
      return;
    }
    onChange(url);
    setLinkMode(false);
    setDraft("");
  };

  return (
    <div className={`a-media-input rounded-[1.25rem] bg-[var(--a-surface-2)] border border-[var(--a-line)] p-3 sm:p-4 space-y-3 transition-all duration-150 hover:border-[var(--a-line-strong)] ${className}`}>
      <div className="flex flex-col xl:flex-row xl:items-center gap-3">
        {/* Thumbnail + Name details */}
        <div className="flex items-center gap-3.5 min-w-0 w-full overflow-hidden">
          <div
            onMouseEnter={e => { if(e.currentTarget.closest('[data-sos-fx="full"]') && !matchMedia("(prefers-reduced-motion: reduce)").matches) videoRef.current?.play().catch(() => {}); }}
            onMouseLeave={() => {
              if (videoRef.current) {
                videoRef.current.pause();
                videoRef.current.currentTime = 0;
              }
            }}
            className="w-[5rem] h-[2.8rem] rounded-[12px] bg-[var(--a-surface-2)] border border-[var(--a-line)] overflow-hidden shrink-0 flex items-center justify-center relative shadow-inner"
          >
            {busy ? (
              <Loader2 className="w-5 h-5 animate-spin text-[var(--a-accent)]" />
            ) : cleanUrl && !isEmbed ? (
              isVideo ? (
                isDrive ? (
                  <img src={drivePoster(cleanUrl)} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                ) : (
                  <video ref={videoRef} src={mediaUrl(cleanUrl)} muted loop playsInline preload="metadata" className="w-full h-full object-cover" />
                )
              ) : (
                <img src={cleanUrl} alt="" className="w-full h-full object-contain p-0.5" referrerPolicy="no-referrer" />
              )
            ) : (
              <div className="text-[var(--a-text-3)]">{isVideo ? <Film className="w-5 h-5" /> : <ImageIcon className="w-5 h-5" />}</div>
            )}
          </div>

          <div className="min-w-0 flex-1">
            {label && <p className="text-admin-meta text-[var(--a-text-3)] font-medium mb-0.5 truncate">{label}</p>}
            <div className="flex items-center gap-2 min-w-0">
              <span
                title={cleanUrl || "Empty"}
                className="text-admin-body font-mono text-sm text-[var(--a-text)] font-medium truncate block min-w-0 flex-1"
              >
                {busy ? progress || "Uploading…" : fileName}
              </span>
              {cleanUrl && !busy && (
                <button
                  type="button"
                  onClick={handleCopy}
                  aria-label="Copy URL"
                  className="p-1 rounded-full text-[var(--a-text-3)] hover:text-[var(--a-text)] hover:bg-[var(--a-surface-2)] transition-colors cursor-pointer shrink-0"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-[var(--a-ok-text)]" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Action buttons */}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {isDrive && !busy && (
            <Button size="sm" variant="accent" onClick={hostDrive} title="Trims to 30 s and optimises to fit 50 MB, then hosts it on the site. Faster for visitors and saves Vercel bandwidth.">
              Host on site · trim & optimise
            </Button>
          )}
          {(assets.length > 0 || onOpenLibrary) && (
            <Button size="sm" variant="secondary" onClick={() => (assets.length ? setPicking(true) : onOpenLibrary?.())} icon={<FolderOpen className="w-3.5 h-3.5 text-[var(--a-accent)]" />}>
              {cleanUrl ? "Change" : "From library"}
            </Button>
          )}
          {picking && (
            <LibraryPicker
              assets={assets}
              type={type}
              current={cleanUrl}
              onClose={() => setPicking(false)}
              onPick={(a) => {
                setPicking(false);
                onChange(a.url);
                toast.success(`Using “${a.name}” from the library. Remember to save.`);
              }}
            />
          )}
          <details className="a-media-more">
            <summary aria-label="More media actions">•••</summary>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setDraft(cleanUrl);
              setLinkMode((v) => !v);
            }}
            icon={<Link2 className="w-3.5 h-3.5 text-[var(--a-accent)]" />}
          >
            Paste link
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => !busy && fileRef.current?.click()}
            icon={busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5 text-[var(--a-accent)]" />}
          >
            {busy ? "Uploading…" : "Upload"}
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept={accept}
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFile(f);
            }}
          />
          {cleanUrl && !busy && (
            <button
              type="button"
              onClick={() => onChange("")}
              aria-label="Clear media"
              className="w-8 h-8 rounded-full bg-[var(--a-surface-2)] hover:bg-[var(--a-danger-bg)] text-[var(--a-text-2)] hover:text-[var(--a-danger-text)] border border-[var(--a-line)] flex items-center justify-center transition-colors cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          </details>
        </div>
      </div>

      {linkMode && (
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                applyLink();
              } else if (e.key === "Escape") setLinkMode(false);
            }}
            placeholder={type === "video" ? "Google Drive link, https://… .mp4 / .webm, YouTube / Vimeo, or /api/media/…" : "https://… image link or /api/media/…"}
            className="flex-1 min-w-0 h-10 px-3.5 rounded-[12px] border border-[var(--a-line)] bg-[var(--a-surface)] text-[var(--a-text)] text-sm font-mono outline-none focus:border-[var(--a-accent)]"
            aria-label="Media link"
          />
          <div className="flex gap-2">
            <Button size="sm" variant="primary" onClick={applyLink}>
              Apply link
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setLinkMode(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {ai && (
        <div className="rounded-[14px] border border-[var(--a-line)] bg-[var(--a-surface-1)] p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[0.75rem] font-semibold text-[var(--a-text)] inline-flex items-center gap-1.5">
              {ai.busy ? <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--a-accent)]" /> : <span aria-hidden>✨</span>} {ai.busy || "AI for this upload"}
            </p>
            {!ai.busy && (
              <button type="button" onClick={() => setAi(null)} aria-label="Close" className="p-1 rounded-full text-[var(--a-text-3)] hover:text-[var(--a-text)] cursor-pointer">
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          {ai.poster && (
            <div className="flex items-center gap-3">
              <img src={ai.poster.preview} alt="Suggested poster frame" className="w-28 h-auto rounded-[8px] border border-[var(--a-line)]" />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-[0.75rem] text-[var(--a-text-2)]">Poster frame{ai.poster.reason ? ` — ${ai.poster.reason}` : ""}</p>
                <div className="flex flex-wrap gap-1.5">
                  {onPoster && (
                    <Button size="sm" variant="primary" onClick={() => { onPoster(ai.poster!.url); toast.success("Poster applied — remember to save."); }}>
                      Use as poster
                    </Button>
                  )}
                  <Button size="sm" variant="secondary" onClick={() => copy("poster", ai.poster!.url)}>
                    {copiedKey === "poster" ? "Copied" : "Copy poster link"}
                  </Button>
                </div>
              </div>
            </div>
          )}
          {ai.meta && (
            <div className="space-y-1.5 text-[0.75rem]">
              {([
                ["Alt text", ai.meta.alt_text],
                ["SEO title", ai.meta.seo_title],
                ["SEO description", ai.meta.seo_description],
                ["Tags", ai.meta.tags.join(", ")],
              ] as const).map(([k, v]) =>
                v ? (
                  <div key={k} className="flex items-start gap-2">
                    <span className="w-24 shrink-0 text-[var(--a-text-3)]">{k}</span>
                    <span className="flex-1 min-w-0 text-[var(--a-text)]">{v}</span>
                    <button type="button" onClick={() => copy(k, v)} className="shrink-0 p-1 rounded-full text-[var(--a-text-3)] hover:text-[var(--a-text)] cursor-pointer" aria-label={`Copy ${k}`}>
                      {copiedKey === k ? <Check className="w-3.5 h-3.5 text-[var(--a-ok-text)]" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                ) : null
              )}
              <p className="text-[0.75rem] text-[var(--a-text-3)]">Saved to this file in the asset library.</p>
            </div>
          )}
          {ai.error && <p className="text-[0.75rem] text-[var(--a-text-3)]">{ai.error}</p>}
        </div>
      )}

      <p className="text-[0.75rem] text-[var(--a-text-3)]">{uploadLimitHint(type as "image" | "video" | "auto")}</p>
    </div>
  );
};

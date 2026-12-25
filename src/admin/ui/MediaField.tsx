import React, { useContext, useRef, useState } from "react";
import { Upload, Images, Copy, Check, Film, Image as ImageIcon, Link2, Loader2, Trash2 } from "lucide-react";
import { useToast } from "../../context/ToastContext";
import { Button } from "./Button";
import { driveId, drivePoster, mediaUrl } from "../../home/useHome";
import { uploadToCloudinary, MEDIA_UPLOAD_LIMIT_MB } from "../../lib/cloudinary";
import { LibraryPicker } from "./LibraryPicker";
import { uploadDigest, rememberUpload, resolveDuplicate, renameFile } from "../mediaDuplicate";
import { mediaIdentity } from "../mediaCatalogue";
import { Slide, Tabs } from "./Tabs";
import { MediaUploadContext, looksLikeImage, looksLikeVideo } from "../mediaContext";
import { describeMedia, imagePreview, pickPosterFrame, type MediaMeta } from "./mediaAI";

type Kind = "image" | "video";
const hint = (type: Kind | "auto") =>
  type === "video" ? `Any video. Over 30 s is trimmed, over ${MEDIA_UPLOAD_LIMIT_MB} MB is made smaller for you.`
  : type === "image" ? `Any image up to ${MEDIA_UPLOAD_LIMIT_MB} MB.`
  : `Images up to ${MEDIA_UPLOAD_LIMIT_MB} MB. Videos are trimmed to 30 s and made to fit.`;

export interface MediaFieldProps {
  value: string;
  /** `kind` is what the chosen file really is, so one box can take either. */
  onChange: (url: string, kind: Kind) => void;
  /** Shows an Image / Video switch in the box; the box then takes both. */
  switcher?: { value: Kind; onChange: (kind: Kind) => void };
  placeholder?: string;
  label?: string;
  type?: "image" | "video" | "auto";
  className?: string;
  /** Called with a cover picked from an uploaded video (already uploaded). */
  onPoster?: (url: string) => void;
  /** Use that cover straight away instead of offering it. */
  autoPoster?: boolean;
  /** What this media is used for (helps the AI write alt text / SEO). */
  aiContext?: string;
}

export const MediaField: React.FC<MediaFieldProps> = ({
  value,
  onChange,
  switcher,
  placeholder,
  label,
  type = "auto" as Kind | "auto",
  className = "",
  onPoster,
  autoPoster = false,
  aiContext,
}) => {
  const [ai, setAi] = useState<{ busy: string; meta?: MediaMeta; poster?: { url: string; preview: string; reason: string }; error?: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState("");
  const { onUploaded, assets = [], extra = [], removeAsset } = useContext(MediaUploadContext);
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [linkMode, setLinkMode] = useState(false);
  const [picking, setPicking] = useState(false);
  const [draft, setDraft] = useState("");
  const [over, setOver] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const cleanUrl = (value || "").trim();
  const isVideo = type === "video" || (type === "auto" && looksLikeVideo(cleanUrl));
  const isEmbed = /youtu\.?be|vimeo\.com/i.test(cleanUrl);
  const isDrive = !!driveId(cleanUrl);
  const inGallery = [...assets, ...extra].find((a) => cleanUrl && mediaIdentity(a.url) === mediaIdentity(cleanUrl));
  const fileName = inGallery ? inGallery.name : isDrive ? "Google Drive · share as “Anyone with the link”" : cleanUrl ? cleanUrl.split("/").pop()?.split("?")[0] || cleanUrl : placeholder;
  const accept = switcher ? "image/*,video/*" : type === "video" ? "video/*" : type === "image" ? "image/*" : "image/*,video/*";

  const handleCopy = () => {
    if (!cleanUrl) return;
    navigator.clipboard.writeText(cleanUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleFile = async (file: File) => {
    const isVid = file.type.startsWith("video/") || /\.(mp4|webm|mov|m4v|mkv)$/i.test(file.name);
    if (!switcher && type !== "auto" && isVid !== (type === "video")) {
      toast.error(type === "video" ? "This place needs a video." : "This place needs an image.");
      return;
    }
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
      onChange(decision.asset.url, kind0);
      toast.success(`Already in your gallery: using “${decision.asset.name}”.`);
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    file = renameFile(file, decision.name);
    setBusy(true);
    setProgress("Preparing…");
    try {
      const url = await uploadToCloudinary(file, (p) => setProgress(p));
      rememberUpload(digest,url,file.size);
      onChange(url, kind0);
      const kind = file.type.startsWith("video") || /\.(mp4|webm|mov)$/i.test(file.name) ? "video" : "image";
      try {
        await onUploaded?.(file.name, url, kind);
      } catch {
        /* library registration is best-effort; the field already has the file */
      }
      if (decision.replace) {
        const gone = await removeAsset?.(decision.replace.id).catch(() => false);
        toast.success(gone ? `Replaced “${file.name}” in your gallery.` : `Uploaded the new “${file.name}”. The old copy is still used elsewhere, so it was kept.`);
      } else toast.success(`${file.name} is in place and saved in your gallery.`);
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
      onChange(decision.asset.url, "video");
      toast.success(`This Drive video is already on the site: using “${decision.asset.name}”.`);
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
      onChange(url, "video");
      try {
        await onUploaded?.(name, url, "video");
      } catch {
        /* best-effort */
      }
      if (decision.replace) await removeAsset?.(decision.replace.id).catch(() => false);
      const notes = [prepared.trimmed ? `trimmed to ${Math.round(prepared.seconds)} s` : "", prepared.converted ? "converted to H.264 so it plays everywhere" : prepared.compressed ? "optimised" : "kept original quality"].filter(Boolean).join(", ");
      toast.success(`Drive video hosted on the site (${(prepared.blob.size / 1048576).toFixed(1)} MB, ${notes}).`);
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
        setAi({ busy: onPoster ? "Picking a cover…" : "Writing alt text…" });
        const pick = await pickPosterFrame(file);
        preview = pick.preview;
        // A separate cover image is only made where one is really used.
        if (onPoster) {
          const posterUrl = await uploadToCloudinary(pick.poster);
          try {
            await onUploaded?.(pick.poster.name, posterUrl, "image");
          } catch {
            /* best-effort */
          }
          poster = { url: posterUrl, preview: pick.preview, reason: pick.reason };
          if (autoPoster) onPoster(posterUrl);
        }
        setAi({ busy: "Writing alt text…", poster });
      } else {
        setAi({ busy: "Writing alt text…" });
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
    const kind: Kind = looksLikeVideo(url) ? "video" : looksLikeImage(url) ? "image" : type === "auto" ? "image" : type;
    if (!switcher && type !== "auto" && kind !== type) {
      toast.error(type === "video" ? "That link is an image. This place needs a video." : "That link is a video. This place needs an image.");
      return;
    }
    onChange(url, kind);
    setLinkMode(false);
    setDraft("");
    // Direct files join the gallery too, so they can be picked again anywhere.
    const known = assets.some((x) => mediaIdentity(x.url) === mediaIdentity(url));
    if (!known && /^https:\/\//i.test(url) && (looksLikeImage(url) || (looksLikeVideo(url) && !/youtu\.?be|vimeo\.com/i.test(url))))
      void Promise.resolve(onUploaded?.(driveId(url) ? "Google Drive video" : decodeURIComponent(url.split("/").pop()?.split(/[?#]/)[0] || "Linked file"), url, kind)).catch(() => {});
  };

  const openLink = () => { setDraft(cleanUrl); setLinkMode((v) => !v); };
  const dropped = (e: React.DragEvent) => {
    e.preventDefault();
    setOver(false);
    const f = e.dataTransfer.files?.[0];
    if (f && !busy) void handleFile(f);
  };
  const pasted = (e: React.ClipboardEvent) => {
    if (busy || (e.target as HTMLElement).closest("input,textarea")) return;
    const f = e.clipboardData.files?.[0];
    if (f) { e.preventDefault(); void handleFile(f); }
  };

  return (
    <div className={`a-media-box ${over ? "is-over" : ""} ${className}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }} onDrop={dropped} onPaste={pasted}>
      {label && <span className="a-media-label">{label}</span>}
      {switcher && <Tabs look="folder" className="a-media-tabs" label="Show an image or a video here" value={switcher.value} onChange={switcher.onChange}
        options={[{ id: "image", label: "Image", icon: <ImageIcon size={15} aria-hidden /> }, { id: "video", label: "Video", icon: <Film size={15} aria-hidden /> }]} />}
      <div className="a-media-body">
      <Slide id={switcher?.value || "one"} order={switcher?.value === "video" ? 1 : 0}>
      <button
        type="button"
        className="a-media-view"
        disabled={busy}
        onClick={() => setPicking(true)}
        aria-label={cleanUrl ? "Change this from the gallery" : "Choose from the gallery"}
        onMouseEnter={(e) => { if (e.currentTarget.closest('[data-sos-fx="full"]') && !matchMedia("(prefers-reduced-motion: reduce)").matches) videoRef.current?.play().catch(() => {}); }}
        onMouseLeave={() => { const v = videoRef.current; if (v) { v.pause(); v.currentTime = 0; } }}
      >
        {cleanUrl && !isEmbed ? (
          isVideo ? (
            isDrive ? <img key={cleanUrl} src={drivePoster(cleanUrl)} alt="" referrerPolicy="no-referrer" />
              : <video key={cleanUrl} ref={videoRef} src={`${mediaUrl(cleanUrl)}#t=0.1`} muted loop playsInline preload="metadata" />
          ) : <img key={cleanUrl} src={mediaUrl(cleanUrl)} alt="" referrerPolicy="no-referrer" />
        ) : (
          <span className="a-media-empty">{isVideo ? <Film size={20} aria-hidden /> : <ImageIcon size={20} aria-hidden />}{isEmbed ? "YouTube / Vimeo video" : over ? "Drop it here" : `Drop ${switcher || type === "auto" ? "an image or video" : type === "video" ? "a video" : "an image"} here`}</span>
        )}
        {busy && <span className="a-media-busy" role="status"><Loader2 size={18} className="animate-spin" aria-hidden /> {progress || "Uploading…"}</span>}
      </button>
      </Slide>
      <div className="a-media-actions">
        <button type="button" disabled={busy} onClick={() => fileRef.current?.click()}><Upload size={15} aria-hidden /> Upload</button>
        <button type="button" disabled={busy} onClick={() => setPicking(true)}><Images size={15} aria-hidden /> Gallery</button>
        <button type="button" disabled={busy} aria-expanded={linkMode} onClick={openLink}><Link2 size={15} aria-hidden /> Link</button>
        <input
          ref={fileRef}
          type="file"
          accept={accept}
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleFile(f);
            e.target.value = "";
          }}
        />
      </div>
      <div className="a-media-name">
        <span title={cleanUrl || undefined}>{cleanUrl ? fileName : placeholder || hint(type)}</span>
        {cleanUrl && !busy && <>
          <button type="button" onClick={handleCopy} aria-label="Copy the link" title="Copy the link">{copied ? <Check size={14} /> : <Copy size={14} />}</button>
          <button type="button" onClick={() => onChange("", isVideo ? "video" : "image")} aria-label="Remove from here" title="Remove from here (the file stays in your gallery)"><Trash2 size={14} /></button>
        </>}
      </div>
      {isDrive && !busy && (
        <Button size="sm" variant="secondary" onClick={hostDrive} title="Copies the video to your own site, trimmed and made to fit. It then starts much faster.">
          Copy to the site (faster)
        </Button>
      )}
      {picking && (
        <LibraryPicker
          assets={[...assets, ...extra]}
          type={switcher ? "auto" : type}
          prefer={switcher?.value}
          current={cleanUrl}
          onClose={() => setPicking(false)}
          onUpload={(f) => { setPicking(false); void handleFile(f); }}
          onPick={(a) => {
            setPicking(false);
            onChange(a.url, a.type);
          }}
        />
      )}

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
        <details className="a-media-ai">
          <summary>
            {ai.busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden /> : null} {ai.busy || (ai.error ? "Alt text could not be written" : ai.poster && autoPoster ? "Cover chosen and alt text written" : "Alt text written")}
          </summary>
          {ai.poster && (
            <div className="flex items-center gap-3">
              <img src={ai.poster.preview} alt="Suggested poster frame" className="w-28 h-auto rounded-[8px] border border-[var(--a-line)]" />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-[0.75rem] text-[var(--a-text-2)]">Cover{ai.poster.reason ? ` — ${ai.poster.reason}` : ""}</p>
                <div className="flex flex-wrap gap-1.5">
                  {onPoster && (
                    <Button size="sm" variant="primary" onClick={() => { onPoster(ai.poster!.url); toast.success("Cover applied."); }}>
                      Use as cover
                    </Button>
                  )}
                  <Button size="sm" variant="secondary" onClick={() => copy("poster", ai.poster!.url)}>
                    {copiedKey === "poster" ? "Copied" : "Copy cover link"}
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
              <p className="text-[0.75rem] text-[var(--a-text-3)]">Saved with this file in your gallery.</p>
            </div>
          )}
          {ai.error && <p className="text-[0.75rem] text-[var(--a-text-3)]">{ai.error}</p>}
        </details>
      )}
      </div>
    </div>
  );
};

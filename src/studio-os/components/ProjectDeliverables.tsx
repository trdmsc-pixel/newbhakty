import React, { useCallback, useEffect, useRef, useState } from "react";
import { format, parseISO } from "date-fns";
import { Award, Copy, Download, Eye, EyeOff, HardDrive, Image as ImageIcon, Link2, Loader2, MessageSquare, Play, Plus, Send, Trash2, Upload, X } from "lucide-react";
import { thumbFor } from "../../review/ProjectThumb";
import { ReviewMedia, type ReviewMediaHandle, fmtTime, parseMedia, parseNote } from "../../review/ReviewMedia";
import { supabase } from "../../lib/supabase";
import { useStudioOS } from "../StudioOSContext";
import { DeliverableAI } from "./DeliverableAI";
import { downloadZip } from "../../review/zipDownload";
import { StudioGate, StudioProject } from "../types";
import { ThemedSelect } from "../../components/ThemedSelect";
import { askConfirm, askPrompt } from "../../components/ConfirmDialog";
import { useClientFeedback, type useProjectFeedback } from "./ClientFeedbackContext";
import { ApprovalImages, FeedbackNotes, FeedbackThumb } from "./FeedbackBoard";
import { ReviewCommentsAdmin } from "./ProductionAdmin";
import { sectionOfFile, SECTION_LABEL, type FeedbackPlace, type FeedbackSection } from "../lib/feedbackPlacement";
import type { ClientFeedbackItem } from "../lib/clientFeedback";
import { useFocusFlash } from "../lib/focusFlash";
import { DrivePickerModal, makeDrivePublic, type DrivePick } from "./GoogleDrive";

export interface Deliverable {
  id: string;
  project_id: string;
  gate_id: string | null;
  title: string;
  url: string;
  version: string | null;
  shared_with_client: boolean;
  created_at: string;
  is_final?: boolean;
  download_url?: string | null;
  category?: string | null;
}

export function useProjectDeliverables(projectId: string) {
  const { supabaseSyncStatus } = useStudioOS();
  const [items, setItems] = useState<Deliverable[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (supabaseSyncStatus !== "synced" || !supabase) {
      setItems([]);
      setLoading(false);
      return;
    }
    const { data } = await supabase
      .from("studio_deliverables")
      .select("id, project_id, gate_id, title, url, version, shared_with_client, created_at, is_final, download_url, category")
      .eq("project_id", projectId)
      .is("archived_at", null)
      .order("created_at", { ascending: false });
    setItems((data || []) as Deliverable[]);
    setLoading(false);
  }, [projectId, supabaseSyncStatus]);

  useEffect(() => {
    setLoading(true);
    load();
  }, [load]);

  return { items, loading, reload: load };
}

const inputStyle = { background: "var(--sos-surface-2)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" };

/** Signed URL for a private review image (storage://studio-review/…). */
export const resolveStudioReviewUrl = async (url: string) => {
  if (!supabase || !url.startsWith("storage://studio-review/")) return null;
  const { data } = await supabase.storage.from("studio-review").createSignedUrl(url.replace("storage://studio-review/", ""), 3600);
  return data?.signedUrl || null;
};

/** Upload an image for client review to the private bucket; returns its storage:// url. */
export async function uploadReviewImage(projectId: string, file: File): Promise<string> {
  if (!supabase) throw new Error("Cloud sync is off");
  if (!/^image\/(jpeg|png|webp|gif|avif)$/.test(file.type)) throw new Error("Use a JPG, PNG, WebP, GIF or AVIF image");
  if (file.size > 25 * 1024 * 1024) throw new Error("Images must be 25 MB or smaller");
  const ext = file.name.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
  const path = `${projectId}/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from("studio-review").upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw new Error(error.message);
  return `storage://studio-review/${path}`;
}

const KIND_LABEL: Record<string, string> = { youtube: "YouTube", vimeo: "Vimeo", video: "Video", image: "Image", iframe: "Embed", link: "Link" };

/** Player + the client's timestamped / pinned notes for one deliverable. */
type Feed = ReturnType<typeof useProjectFeedback>;
const DeliverableReview: React.FC<{ d: Deliverable; place: FeedbackPlace; said: ClientFeedbackItem[]; feed?: Feed; note?: string }> = ({ d, place, said, feed, note: noteFocus }) => {
  const { tasks, updateTask, toggleTaskDone, pushToast } = useStudioOS();
  const { open } = useClientFeedback();
  const written = said.filter((e) => e.kind !== "review_comment");
  const stages = new Set([d.gate_id, ...said.map((e) => (e.target?.kind === "gate" ? e.target.id : null))].filter(Boolean));
  useFocusFlash(noteFocus?.startsWith("note:") ? noteFocus : undefined, written.length > 0);
  const seek = (s: number) => {
    if (!player.current?.supportsTime) return pushToast(`This player can't jump by itself. Go to ${fmtTime(s)} in the video.`, "info");
    player.current.seek(s);
  };
  const player = useRef<ReviewMediaHandle>(null);
  const [active, setActive] = useState<string | null>(null);
  const notes = tasks
    .filter((t) => t.gate_id && stages.has(t.gate_id) && t.source === "portal")
    .map((t) => ({ task: t, note: parseNote(t.title) }))
    .filter((x) => x.note)
    .sort((a, b) => (a.note!.time ?? a.note!.pin?.n ?? 0) - (b.note!.time ?? b.note!.pin?.n ?? 0));
  return (
    <div className={`pt-3 grid gap-4 items-start${said.length ? " xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]" : ""}`}>
    <div className="space-y-3 min-w-0">
      <ReviewMedia
        ref={player}
        url={d.url}
        resolveUrl={resolveStudioReviewUrl}
        pins={notes.filter((n) => n.note!.pin).map((n) => ({ ...n.note!.pin!, active: n.task.id === active }))}
      />
      {notes.length > 0 ? (
        <div className="space-y-1.5">
          <p className="text-[12px] font-semibold flex items-center gap-1.5" style={{ color: "var(--sos-text-2)" }}>
            <MessageSquare className="w-3.5 h-3.5" /> Client notes ({notes.filter((n) => n.task.status !== "done").length} open)
          </p>
          {notes.map(({ task, note }) => (
            <div key={task.id} className="flex items-center gap-2.5 px-3 py-2 rounded-[12px]" style={{ background: "var(--sos-surface)", opacity: task.status === "done" ? 0.55 : 1 }} onMouseEnter={() => setActive(task.id)} onMouseLeave={() => setActive(null)}>
              {note!.time !== undefined ? (
                <button type="button" onClick={() => player.current?.seek(note!.time!)} className="shrink-0 inline-flex items-center gap-1 px-2 h-7 rounded-full text-[12px] font-semibold sos-tabular text-white" style={{ background: "var(--sos-primary-fill)" }} title="Jump to this moment">
                  <Play className="w-3 h-3" /> {fmtTime(note!.time!)}
                </button>
              ) : (
                <span className="shrink-0 px-2 h-7 rounded-full text-[12px] font-semibold flex items-center text-white" style={{ background: task.id === active ? "#B42318" : "var(--sos-primary-fill)" }}>
                  Pin {note!.pin!.n}
                </span>
              )}
              <span className="flex-1 min-w-0 text-[13px]" style={{ color: "var(--sos-text-1)", textDecoration: task.status === "done" ? "line-through" : undefined }}>
                {note!.text}
              </span>
              <span className="text-[11px] shrink-0" style={{ color: "var(--sos-text-3)" }}>{task.key}</span>
              <button
                type="button"
                onClick={() => (task.status === "done" ? updateTask(task.id, { status: "todo" }) : toggleTaskDone(task.id))}
                className="shrink-0 px-2.5 h-7 rounded-full text-[11px] font-semibold"
                style={task.status === "done" ? { background: "#E7F7EE", color: "#17663F" } : { background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }}
              >
                {task.status === "done" ? "Fixed ✓" : "Mark fixed"}
              </button>
            </div>
          ))}
        </div>
      ) : (
        !said.length && <p className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>Client notes with timestamps or pins appear here, live.</p>
      )}
      <DeliverableAI
        deliverableId={d.id}
        hasGate={Boolean(d.gate_id)}
        onSeek={(s) => player.current?.seek(s)}
        onMarkFixed={(ids) => ids.forEach((id) => tasks.find((t) => t.id === id && t.status !== "done") && toggleTaskDone(id))}
      />
    </div>
    {said.length > 0 && feed && (
      <div className="fb-file-notes">
        <p className="text-[13px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Client feedback on this version</p>
        {written.length > 0 && <FeedbackNotes here entries={written} place={place} onStatus={feed.setStatus} onRead={feed.setRead} onOpen={open} onSeek={seek} />}
        {said.length > written.length && <ReviewCommentsAdmin projectId={d.project_id} only={d.id} focus={noteFocus} onSeek={(_, s) => seek(s)} />}
      </div>
    )}
    </div>
  );
};

export const portalLinkFor = (projectId: string) => `${window.location.origin}/portal?project=${projectId}`;

// ---------------------------------------------------------------------------
// Deliverables tab
// ---------------------------------------------------------------------------
export const FILE_CATEGORIES: Array<{ id: string; label: string }> = [
  { id: "brief", label: "Briefs" },
  { id: "script", label: "Scripts" },
  { id: "storyboard", label: "Storyboards" },
  { id: "character_ref", label: "Character references" },
  { id: "environment", label: "Environments" },
  { id: "brand", label: "Brand guidelines" },
  { id: "audio", label: "Audio" },
  { id: "music", label: "Music" },
  { id: "raw_footage", label: "Raw footage" },
  { id: "review_video", label: "Review videos" },
  { id: "final", label: "Final deliverables" },
];
const catLabel = (c?: string | null) => FILE_CATEGORIES.find((x) => x.id === c)?.label;

/** Files the client uploaded through the portal (private Supabase bucket). Download, recategorise, delete (frees the storage). */
const ClientUploadsPanel: React.FC<{ projectId: string; focus?: string }> = ({ projectId, focus }) => {
  const { pushToast } = useStudioOS();
  const [items, setItems] = useState<Array<{ id: string; name: string; path: string; size: number | null; mime: string | null; note: string | null; category: string | null; contact_name: string | null; created_at: string }>>([]);
  const [downloaded, setDownloaded] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [zipPct, setZipPct] = useState<number | null>(null);
  const load = useCallback(() => {
    if (!supabase) return;
    supabase.from("studio_client_uploads").select("id, name, path, size, mime, note, category, contact_name, created_at").eq("project_id", projectId).is("archived_at", null).order("created_at", { ascending: false }).then(({ data }) => setItems((data || []) as any));
  }, [projectId]);
  useEffect(() => {
    load();
    if (!supabase) return;
    const ch = supabase.channel(`uploads-${projectId}`).on("postgres_changes", { event: "*", schema: "public", table: "studio_client_uploads", filter: `project_id=eq.${projectId}` }, () => load()).subscribe();
    return () => {
      supabase?.removeChannel(ch);
    };
  }, [load, projectId]);
  useEffect(() => {
    if (!focus?.startsWith("upload:") || !items.length) return;
    const el = document.querySelector(`[data-focus="${focus}"]`) as HTMLElement | null;
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.add("sos-focus-flash");
    window.setTimeout(() => el.classList.remove("sos-focus-flash"), 2600);
  }, [focus, items.length]);
  if (!items.length) return null;
  const download = async (it: (typeof items)[number]) => {
    const { data } = await supabase!.storage.from("client-uploads").createSignedUrl(it.path, 600, { download: it.name });
    if (!data?.signedUrl) return pushToast("Couldn't open the file", "warn");
    const a = document.createElement("a");
    a.href = data.signedUrl;
    a.download = it.name;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setDownloaded((s) => new Set(s).add(it.id));
  };
  const view = async (it: (typeof items)[number]) => {
    const { data } = await supabase!.storage.from("client-uploads").createSignedUrl(it.path, 600);
    if (data?.signedUrl) window.open(data.signedUrl, "_blank", "noopener");
  };
  const remove = async (it: (typeof items)[number]) => {
    const warn = downloaded.has(it.id) ? "" : "\n\nYou haven't downloaded it in this session — make sure you have a copy.";
    if (!await askConfirm(`Delete “${it.name}” permanently?\n\nIt is removed from storage (frees ${it.size ? `${(it.size / 1048576).toFixed(1)} MB` : "the space"}) and disappears from the client portal.${warn}`)) return;
    setBusy(it.id);
    const { error: e1 } = await supabase!.storage.from("client-uploads").remove([it.path]);
    if (e1) {
      setBusy(null);
      return pushToast(e1.message, "warn");
    }
    await supabase!.from("studio_client_uploads").update({ archived_at: new Date().toISOString() }).eq("id", it.id);
    setBusy(null);
    pushToast("File deleted and storage freed", "success");
    load();
  };
  const setCategory = async (id: string, category: string) => {
    await supabase!.from("studio_client_uploads").update({ category: category || null }).eq("id", id);
    load();
  };
  const total = items.reduce((a, x) => a + (x.size || 0), 0);
  const downloadAll = async () => {
    setZipPct(0);
    try {
      const signed = await Promise.all(items.map(async (it) => ({ name: it.name, url: (await supabase!.storage.from("client-uploads").createSignedUrl(it.path, 600)).data?.signedUrl || "" })));
      await downloadZip(signed.filter((x) => x.url), `client-uploads-${new Date().toISOString().slice(0, 10)}`, setZipPct);
      setDownloaded(new Set(items.map((x) => x.id)));
    } catch (e: any) {
      pushToast(e?.message || "Zip failed", "warn");
    } finally {
      setZipPct(null);
    }
  };
  return (
    <div className="sos-card p-5 space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="sos-display text-[18px] font-semibold" style={{ color: "var(--sos-text-1)" }}>From the client · {items.length}</h3>
        <span className="flex items-center gap-2">
          <span className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>{(total / 1048576).toFixed(1)} MB in private storage</span>
          {items.length > 1 && (
            <button type="button" disabled={zipPct != null} onClick={downloadAll} className="inline-flex items-center gap-1 px-3 h-8 rounded-full text-[12px] font-semibold" style={{ background: "var(--sos-ink)", color: "var(--sos-ink-text)" }}>
              {zipPct != null ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> {Math.round(zipPct * 100)}%</> : <><Download className="w-3.5 h-3.5" /> Download all (.zip)</>}
            </button>
          )}
        </span>
      </div>
      {items.map((it) => (
        <div key={it.id} data-focus={`upload:${it.id}`} className="flex flex-wrap md:flex-nowrap items-center gap-3 p-3 rounded-[14px]" style={{ background: "var(--sos-surface-2)" }}>
          <button type="button" onClick={() => view(it)} className="min-w-0 flex-1 text-left">
            <span className="block text-[14px] font-medium truncate" style={{ color: "var(--sos-text-1)" }}>{it.name}</span>
            <span className="block text-[12px] truncate" style={{ color: "var(--sos-text-3)" }}>{[it.note, it.contact_name, format(parseISO(it.created_at), "d MMM, HH:mm"), it.size ? `${(it.size / 1048576).toFixed(1)} MB` : ""].filter(Boolean).join(" · ")}</span>
          </button>
          <ThemedSelect value={it.category || ""} onChange={(e) => setCategory(it.id, e.target.value)} className="h-8 px-2 rounded-full border text-[12px]" style={{ borderColor: "var(--sos-border)", color: "var(--sos-text-2)", background: "var(--sos-surface)" }} aria-label="Category">
            <option value="">Uncategorised</option>
            {FILE_CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </ThemedSelect>
          <button type="button" onClick={() => download(it)} className="inline-flex items-center gap-1 px-3 h-8 rounded-full text-[12px] font-semibold" style={downloaded.has(it.id) ? { background: "#E7F7EE", color: "#17663F" } : { background: "var(--sos-violet-soft)", color: "var(--sos-primary)" }}>
            <Download className="w-3.5 h-3.5" /> {downloaded.has(it.id) ? "Downloaded" : "Download"}
          </button>
          <button type="button" disabled={busy === it.id} onClick={() => remove(it)} className="inline-flex items-center gap-1 px-3 h-8 rounded-full text-[12px] font-semibold" style={{ background: "#FDECEC", color: "#B42318" }} aria-label={`Delete ${it.name}`}>
            {busy === it.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />} Delete
          </button>
        </div>
      ))}
    </div>
  );
};

export const ProjectDeliverablesTab: React.FC<{ project: StudioProject; gates: StudioGate[]; focus?: string; feed?: Feed }> = ({ project, gates, focus: target, feed }) => {
  const { pushToast, updateProject, openProject } = useStudioOS();
  const { placeOf } = useClientFeedback();
  const [focus, noteFocus] = (target || "").split("|", 2);
  const [isFinal, setIsFinal] = useState(false);
  const [downloadUrl, setDownloadUrl] = useState("");
  const { items, loading, reload } = useProjectDeliverables(project.id);
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [version, setVersion] = useState("v1");
  const [gateId, setGateId] = useState("");
  const [shared, setShared] = useState(true);
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState<string | null>(focus?.startsWith("deliverable:") ? focus.slice(12) : null);
  const [category, setCategory] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const [drivePick, setDrivePick] = useState(false);
  const [driveName, setDriveName] = useState<string | null>(null);
  const pickFromDrive = async (p: DrivePick) => {
    setDrivePick(false);
    setBusy(true);
    try {
      // Clients open deliverables without a Google login, so a shared item gets an "anyone with the link" view.
      const f = shared ? await makeDrivePublic(p) : p.file;
      setUrl(f.webViewLink || p.file.webViewLink || "");
      setDriveName(f.name);
      if (!title.trim()) setTitle(f.name.replace(/\.[a-z0-9]{2,5}$/i, ""));
      if (!downloadUrl.trim() && f.mimeType && !f.mimeType.startsWith("application/vnd.google-apps")) setDownloadUrl(`https://drive.google.com/uc?export=download&id=${f.id}`);
      pushToast(shared ? "Drive file picked — anyone with the link can view it" : "Drive file picked", "success");
    } catch (err: any) {
      pushToast(err?.message || "Couldn't use that Drive file", "warn");
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (focus?.startsWith("deliverable:")) setOpenId(focus.slice(12));
  }, [focus, noteFocus]);
  useFocusFlash(focus?.startsWith("deliverable:") && !noteFocus ? focus : undefined, !loading);
  const said = React.useMemo(() => {
    const by = new Map<string, ClientFeedbackItem[]>();
    for (const e of feed?.items || []) { const k = placeOf(e).key; by.set(k, [...(by.get(k) || []), e]); }
    return by;
  }, [feed?.items, placeOf]);
  const images = (feed?.catalog.assets || []).filter((a) => a.project_id === project.id);
  const sections = (["final", "draft", "creative", "working"] as FeedbackSection[])
    .map((id) => ({ id, files: items.filter((d) => sectionOfFile(d, gates.find((g) => g.id === d.gate_id)?.name) === id) }))
    .filter((s) => s.files.length || (s.id === "creative" && images.length));

  const uploadImage = async (file: File) => {
    setBusy(true);
    try {
      const storageUrl = await uploadReviewImage(project.id, file);
      setUrl(storageUrl);
      if (!title.trim()) setTitle(file.name.replace(/\.[^.]+$/, ""));
      pushToast("Image uploaded — add it below", "success");
    } catch (err: any) {
      pushToast(err?.message || "Upload failed", "warn");
    } finally {
      setBusy(false);
    }
  };

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !title.trim() || !/^(https?:\/\/|storage:\/\/studio-review\/)/.test(url.trim())) {
      pushToast("Add a title and a link (or upload an image)", "warn");
      return;
    }
    setBusy(true);
    const { error } = await supabase.from("studio_deliverables").insert({
      project_id: project.id,
      gate_id: gateId || null,
      title: title.trim(),
      url: url.trim(),
      version: version.trim() || null,
      shared_with_client: shared,
      is_final: isFinal,
      download_url: downloadUrl.trim() || null,
      category: category || (isFinal ? "final" : null),
    });
    setBusy(false);
    if (error) return pushToast(error.message, "warn");
    setTitle("");
    setUrl("");
    setDownloadUrl("");
    setDriveName(null);
    setIsFinal(false);
    pushToast(shared ? "Added & shared in the client portal" : "Added (internal only)", "success");
    reload();
  };

  const toggleFinal = async (d: Deliverable) => {
    // A delivered project keeps at least one final file — the client was told it's done.
    const closed = project.closed_at || ["delivered", "paid"].includes(project.status);
    if (d.is_final && closed && items.filter((x) => x.is_final).length <= 1) {
      pushToast(`${project.code} is delivered, so it needs at least one final file. Mark another file final first, or reopen the project.`, "warn");
      return;
    }
    await supabase?.from("studio_deliverables").update({ is_final: !d.is_final, ...(d.is_final ? {} : { shared_with_client: true }) }).eq("id", d.id);
    pushToast(d.is_final ? "No longer marked final" : "Marked as final delivery — visible in the client portal", "success");
    reload();
  };
  const editDownload = async (d: Deliverable) => {
    const next = await askPrompt("Direct download link for the master file (Drive, Dropbox, WeTransfer…). Leave empty to remove.", d.download_url || "");
    if (next === null) return;
    await supabase?.from("studio_deliverables").update({ download_url: next.trim() || null }).eq("id", d.id);
    reload();
  };
  const useAsCover = (d: Deliverable) => {
    const t = thumbFor(d.url);
    const cover = t?.kind === "img" && !d.url.startsWith("storage://") ? t.src : null;
    if (!cover) return pushToast("This one can't be a cover — use a YouTube/Vimeo/Drive link or a public image.", "warn");
    updateProject(project.id, { cover_image_url: cover });
    pushToast("Project cover updated", "success");
  };

  const toggleShare = async (d: Deliverable) => {
    await supabase?.from("studio_deliverables").update({ shared_with_client: !d.shared_with_client }).eq("id", d.id);
    reload();
  };
  const archive = async (d: Deliverable) => {
    if (!await askConfirm(`Remove “${d.title}”?`)) return;
    await supabase?.from("studio_deliverables").update({ archived_at: new Date().toISOString() }).eq("id", d.id);
    reload();
  };

  return (
    <div className="space-y-5">
    <ClientUploadsPanel projectId={project.id} focus={focus} />
    <div className="sos-card p-5 md:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="sos-display text-[22px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
            Deliverables &amp; versions
          </h2>
          <p className="text-[13px]" style={{ color: "var(--sos-text-2)" }}>
            Shared items appear in the client portal. YouTube, Vimeo and images open in the review player; clients leave timestamped notes and pins.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            navigator.clipboard?.writeText(portalLinkFor(project.id));
            pushToast("Portal link copied", "info");
          }}
          className="sos-pill-btn h-9 px-3.5 text-[12px] font-medium border inline-flex items-center gap-1.5"
          style={{ borderColor: "var(--sos-border)", color: "var(--sos-text-2)" }}
        >
          <Copy className="w-3.5 h-3.5" /> Copy portal link
        </button>
      </div>

      <form onSubmit={add} className="grid grid-cols-1 md:grid-cols-6 gap-2.5 p-3 rounded-[18px]" style={{ background: "var(--sos-surface-2)" }}>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title (e.g. Fine cut)" className="md:col-span-2 h-10 px-3 rounded-[12px] border text-[13px]" style={inputStyle} />
        <div className="md:col-span-2 flex gap-1.5">
          <input value={url.startsWith("storage://") ? "🖼 Uploaded image" : url} readOnly={url.startsWith("storage://")} onChange={(e) => { setUrl(e.target.value); setDriveName(null); }} placeholder="YouTube / Vimeo / image / Drive link" className="flex-1 min-w-0 h-10 px-3 rounded-[12px] border text-[13px]" style={inputStyle} />
          <button type="button" onClick={() => (url.startsWith("storage://") ? setUrl("") : fileRef.current?.click())} className="shrink-0 h-10 px-3 rounded-[12px] border text-[12px] font-semibold inline-flex items-center gap-1" style={inputStyle} title="Upload an image for review">
            {url.startsWith("storage://") ? <X className="w-3.5 h-3.5" /> : <Upload className="w-3.5 h-3.5" />} {url.startsWith("storage://") ? "" : "Image"}
          </button>
          <button type="button" onClick={() => setDrivePick(true)} className="shrink-0 h-10 px-3 rounded-[12px] border text-[12px] font-semibold inline-flex items-center gap-1" style={inputStyle} title="Choose, upload or manage files in Google Drive">
            <HardDrive className="w-3.5 h-3.5" /> Drive
          </button>
          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadImage(f); e.target.value = ""; }} />
        </div>
        <input value={version} onChange={(e) => setVersion(e.target.value)} placeholder="v1" className="h-10 px-3 rounded-[12px] border text-[13px]" style={inputStyle} />
        <ThemedSelect value={gateId} onChange={(e) => setGateId(e.target.value)} className="h-10 px-2 rounded-[12px] border text-[13px]" style={inputStyle}>
          <option value="">No stage</option>
          {gates.map((g) => (
            <option key={g.id} value={g.id}>
              {g.code} · {g.name}
            </option>
          ))}
        </ThemedSelect>
        <ThemedSelect value={category} onChange={(e) => setCategory(e.target.value)} className="md:col-span-2 h-10 px-2 rounded-[12px] border text-[13px]" style={inputStyle} aria-label="Category">
          <option value="">Category (optional)</option>
          {FILE_CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </ThemedSelect>
        <input value={downloadUrl} onChange={(e) => setDownloadUrl(e.target.value)} placeholder="Optional: master-file download link (Drive / Dropbox / WeTransfer)" className="md:col-span-4 h-10 px-3 rounded-[12px] border text-[13px]" style={inputStyle} />
        <div className="md:col-span-4 flex flex-wrap items-center gap-x-5 gap-y-2">
          <label className="inline-flex items-center gap-2 text-[13px]" style={{ color: "var(--sos-text-2)" }}>
            <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} className="w-4 h-4 accent-[var(--sos-primary)]" />
            Share with client in the portal
          </label>
          <label className="inline-flex items-center gap-2 text-[13px]" style={{ color: "var(--sos-text-2)" }}>
            <input type="checkbox" checked={isFinal} onChange={(e) => { setIsFinal(e.target.checked); if (e.target.checked) setShared(true); }} className="w-4 h-4 accent-[#1F7A52]" />
            Final delivery (client can download)
          </label>
        </div>
        <button type="submit" disabled={busy} className="md:col-span-2 sos-pill-btn h-10 text-[13px] font-semibold text-white inline-flex items-center justify-center gap-1.5 disabled:opacity-50" style={{ background: "var(--sos-primary-fill)" }}>
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Add deliverable
        </button>
      </form>

      {driveName && url && <p className="-mt-3 text-[12px] inline-flex items-center gap-1.5" style={{ color: "var(--sos-text-2)" }}><HardDrive className="w-3.5 h-3.5" /> From Google Drive: <b className="font-semibold">{driveName}</b></p>}
      {drivePick && <DrivePickerModal title={`Google Drive → ${project.code || project.title} deliverables`} onPick={pickFromDrive} onClose={() => setDrivePick(false)} />}
      {loading ? (
        <p className="text-[13px]" style={{ color: "var(--sos-text-3)" }}>Loading…</p>
      ) : sections.length === 0 ? (
        <p className="text-[13px]" style={{ color: "var(--sos-text-3)" }}>No deliverables yet.</p>
      ) : (
        <div className="fb-board">
        {sections.map((s) => (
        <section key={s.id} className="fb-section" data-section={s.id}>
          <h3>{SECTION_LABEL[s.id]}<i>{s.files.length + (s.id === "creative" ? images.length : 0)}</i></h3>
          {s.files.map((d) => {
            const gate = gates.find((g) => g.id === d.gate_id);
            const notes = said.get(`file:${d.id}`) || [];
            const waiting = notes.filter((e) => e.status !== "resolved").length;
            const place: FeedbackPlace = { kind: "file", section: s.id, key: `file:${d.id}`, id: d.id, title: d.title, url: d.url, version: d.version, episode: null, projectId: project.id, how: "exact" };
            return (
              <div key={d.id} data-focus={`deliverable:${d.id}`} className="px-3.5 py-3 rounded-[22px] sos-tile">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <button type="button" onClick={() => setOpenId(openId === d.id ? null : d.id)} aria-label={`Review ${d.title}`}><FeedbackThumb place={place} /></button>
                <div className="min-w-[45%] flex-1">
                  <button type="button" onClick={() => setOpenId(openId === d.id ? null : d.id)} className="text-[14px] font-semibold truncate block hover:underline text-left max-w-full" style={{ color: "var(--sos-text-1)" }} aria-expanded={openId === d.id}>
                    {d.is_final && <span className="inline-flex items-center gap-1 mr-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold align-middle" style={{ background: "#E7F7EE", color: "#17663F" }}><Award className="w-3 h-3" /> FINAL</span>}
                    {d.title} {d.version && <span className="text-[11px] font-semibold" style={{ color: "var(--sos-text-3)" }}>{d.version}</span>}
                    <span className="text-[11px] font-medium ml-1.5" style={{ color: "var(--sos-text-3)" }}>{KIND_LABEL[parseMedia(d.url)?.kind || "link"]} · {openId === d.id ? "Hide" : "Review"}</span>
                  </button>
                  <p className="text-[11px]" style={{ color: "var(--sos-text-3)" }}>
                    {[gate ? `${gate.code} ${gate.name}` : null, format(parseISO(d.created_at), "d MMM yyyy")].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => toggleFinal(d)}
                  className="inline-flex items-center gap-1 px-2.5 h-7 rounded-full text-[11px] font-semibold"
                  style={d.is_final ? { background: "#1F7A52", color: "#FFFFFF" } : { background: "var(--sos-surface)", color: "var(--sos-text-2)" }}
                  title="The final delivery appears at the top of the client portal with a download button"
                >
                  <Award className="w-3 h-3" /> {d.is_final ? "Final" : "Mark final"}
                </button>
                <button
                  type="button"
                  onClick={() => editDownload(d)}
                  className="inline-flex items-center gap-1 px-2.5 h-7 rounded-full text-[11px] font-semibold"
                  style={d.download_url ? { background: "var(--sos-violet-soft)", color: "var(--sos-primary)" } : { background: "var(--sos-surface)", color: "var(--sos-text-3)" }}
                  title={d.download_url || "Add a master-file download link"}
                >
                  <Download className="w-3 h-3" /> {d.download_url ? "Download link" : "Add download"}
                </button>
                <button
                  type="button"
                  onClick={() => useAsCover(d)}
                  className="inline-flex items-center gap-1 px-2.5 h-7 rounded-full text-[11px] font-semibold"
                  style={project.cover_image_url && thumbFor(d.url)?.src === project.cover_image_url ? { background: "var(--sos-ink)", color: "var(--sos-ink-text)" } : { background: "var(--sos-surface)", color: "var(--sos-text-3)" }}
                  title="Use this as the project thumbnail"
                >
                  <ImageIcon className="w-3 h-3" /> Cover
                </button>
                <button
                  type="button"
                  onClick={() => toggleShare(d)}
                  className="inline-flex items-center gap-1 px-2.5 h-7 rounded-full text-[11px] font-semibold"
                  style={d.shared_with_client ? { background: "#E7F7EE", color: "#17663F" } : { background: "var(--sos-surface)", color: "var(--sos-text-3)" }}
                  title="Toggle client visibility"
                >
                  {d.shared_with_client ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                  {d.shared_with_client ? "In portal" : "Internal"}
                </button>
                <button type="button" onClick={() => archive(d)} className="w-8 h-8 rounded-full flex items-center justify-center" style={{ color: "var(--sos-text-3)" }} aria-label="Remove">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
              {openId !== d.id && notes.length > 0 && (
                <button type="button" className="fb-peek" onClick={() => setOpenId(d.id)}>
                  <MessageSquare size={15} aria-hidden="true" />
                  <span>{notes[0].body || "Approved with no notes."}</span>
                  <span className="fb-chip" data-tone={waiting ? "ask" : "ok"}>{notes.length} note{notes.length > 1 ? "s" : ""}{waiting ? `, ${waiting} open` : ", done"}</span>
                </button>
              )}
              {openId === d.id && <DeliverableReview d={d} place={place} said={notes} feed={feed} note={focus === `deliverable:${d.id}` ? noteFocus : undefined} />}
              </div>
            );
          })}
          {s.id === "creative" && images.length > 0 && <ApprovalImages assets={images} notes={(k) => said.get(k) || []} onOpen={(id) => openProject(project.id, { tab: "assets", focus: `asset:${id}` })} />}
        </section>
        ))}
        </div>
      )}
    </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Send for approval
// ---------------------------------------------------------------------------
export const SendForApprovalModal: React.FC<{ project: StudioProject; gate: StudioGate; onClose: () => void }> = ({ project, gate, onClose }) => {
  const { updateGate, pushToast } = useStudioOS();
  const { items } = useProjectDeliverables(project.id);
  const latest = items.find((d) => d.gate_id === gate.id);
  const nextVersion = `v${gate.revision_round + 1}`;
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState(`${gate.name} ${nextVersion}`);
  const [reuse, setReuse] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const [drivePick, setDrivePick] = useState(false);
  const [driveName, setDriveName] = useState<string | null>(null);
  const defaultTitle = `${gate.name} ${nextVersion}`;
  const pickFromDrive = async (p: DrivePick) => {
    setDrivePick(false);
    setBusy(true);
    try {
      // The client opens this from the portal without a Google login, so give it an "anyone with the link" view.
      const f = await makeDrivePublic(p);
      setUrl(f.webViewLink || p.file.webViewLink || "");
      setDriveName(f.name);
      setReuse(false);
      if (!title.trim() || title === defaultTitle) setTitle(f.name.replace(/\.[a-z0-9]{2,5}$/i, ""));
      pushToast("Drive file attached — anyone with the link can view it", "success");
    } catch (err: any) {
      pushToast(err?.message || "Couldn't use that Drive file", "warn");
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (latest && !url) {
      setReuse(true);
    } else if (!latest && !url && project.review_link_url) {
      setUrl(project.review_link_url);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latest?.id]);

  const send = async () => {
    if (!reuse && url.trim() && !/^(https?:\/\/|storage:\/\/studio-review\/)/.test(url.trim())) {
      pushToast("Use a full https:// review link", "warn");
      return;
    }
    setBusy(true);
    try {
      if (!reuse && url.trim() && supabase) {
        const { error } = await supabase.from("studio_deliverables").insert({
          project_id: project.id,
          gate_id: gate.id,
          title: title.trim() || `${gate.name} ${nextVersion}`,
          url: url.trim(),
          version: nextVersion,
          shared_with_client: true,
        });
        if (error) throw new Error(error.message);
      }
      if (note.trim() && supabase && project.client_id) {
        const { error } = await supabase.from("studio_portal_messages").insert({
          client_id: project.client_id,
          project_id: project.id,
          gate_id: gate.id,
          body: note.trim(),
          from_studio: true,
          author_name: "The Chanting Studio",
          via: "studio",
        });
        if (error) throw new Error(error.message);
      }
      if (gate.needs_client_approval) {
        updateGate(gate.id, { status: "waiting_on_client", portal_visible: true });
        navigator.clipboard?.writeText(portalLinkFor(project.id)).catch(() => {});
        pushToast(`${gate.name} sent for approval — portal link copied`, "success");
      } else {
        if (!gate.portal_visible) updateGate(gate.id, { portal_visible: true });
        pushToast(`Sent to the client — ${gate.name}`, "success");
      }
      onClose();
    } catch (err: any) {
      pushToast(err?.message || "Could not send", "warn");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/40 backdrop-blur-[2px] p-0 md:p-4" onClick={onClose}>
      <div className="w-full md:max-w-xl max-h-[92dvh] overflow-y-auto overscroll-contain rounded-t-[28px] md:rounded-[28px] p-5 sm:p-6 shadow-2xl border space-y-4" style={{ background: "var(--sos-surface)", borderColor: "var(--sos-border)", paddingBottom: "max(1.25rem, env(safe-area-inset-bottom))" }} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <div>
            <h3 className="sos-display text-[18px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
              {gate.needs_client_approval ? `Send ${gate.name} for approval` : `Send ${gate.name} to the client`}
            </h3>
            <p className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>
              Appears instantly in the client portal with Approve / Request changes.
            </p>
          </div>
          <button type="button" onClick={onClose} className="w-9 h-9 rounded-full flex items-center justify-center" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }} aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>

        {latest && (
          <label className="flex items-start gap-2 text-[13px] p-3 rounded-[14px]" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }}>
            <input type="checkbox" checked={reuse} onChange={(e) => setReuse(e.target.checked)} className="w-4 h-4 mt-0.5 accent-[var(--sos-primary)]" />
            <span>
              Use the latest shared version: <strong style={{ color: "var(--sos-text-1)" }}>{latest.title}</strong>
            </span>
          </label>
        )}
        {!reuse && (
          <div className="space-y-2.5">
            <div className="flex gap-2">
              <input
                value={url.startsWith("storage://") ? "🖼 Image uploaded" : url}
                readOnly={url.startsWith("storage://")}
                onChange={(e) => { setUrl(e.target.value); setDriveName(null); }}
                placeholder="YouTube, Vimeo or Google Drive link"
                className="flex-1 min-w-0 h-11 px-3.5 rounded-[14px] border text-[14px]"
                style={inputStyle}
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => (url.startsWith("storage://") ? setUrl("") : fileRef.current?.click())}
                className="shrink-0 h-11 px-3.5 rounded-[14px] border text-[13px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                style={inputStyle}
              >
                {url.startsWith("storage://") ? <X className="w-4 h-4" /> : <ImageIcon className="w-4 h-4" />} {url.startsWith("storage://") ? "Remove" : "Image"}
              </button>
              {!url.startsWith("storage://") && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setDrivePick(true)}
                  className="shrink-0 h-11 px-3.5 rounded-[14px] border text-[13px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                  style={inputStyle}
                  title="Attach a file from Google Drive"
                >
                  <HardDrive className="w-4 h-4" /> Drive
                </button>
              )}
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
                hidden
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (!f) return;
                  setBusy(true);
                  try {
                    setUrl(await uploadReviewImage(project.id, f));
                  } catch (err: any) {
                    pushToast(err?.message || "Upload failed", "warn");
                  } finally {
                    setBusy(false);
                  }
                }}
              />
            </div>
            {driveName && url && (
              <p className="text-[12px] inline-flex items-center gap-1.5" style={{ color: "var(--sos-text-2)" }}>
                <HardDrive className="w-3.5 h-3.5" /> From Google Drive: <b className="font-semibold">{driveName}</b>
              </p>
            )}
            {url && parseMedia(url) && parseMedia(url)!.kind !== "link" && (
              <ReviewMedia url={url} resolveUrl={resolveStudioReviewUrl} />
            )}
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title shown to the client" className="w-full h-11 px-3.5 rounded-[14px] border text-[14px]" style={inputStyle} />
          </div>
        )}
        <label className="block space-y-1.5">
          <span className="text-[12px] font-semibold" style={{ color: "var(--sos-text-2)" }}>Note to the client (optional)</span>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            maxLength={4000}
            placeholder={`e.g. "Here's the ${gate.name.toLowerCase()} with the logo change you asked for — please check the ending at 0:42."`}
            className="w-full px-3.5 py-2.5 rounded-[14px] border text-[14px] resize-y"
            style={inputStyle}
          />
          <span className="block text-[11px]" style={{ color: "var(--sos-text-3)" }}>Shown on their review card and in Messages, emailed with the review link, and kept in this stage's history.</span>
        </label>
        <p className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>
          Revision rounds used: {gate.revision_round} of {gate.revisions_included} included.
        </p>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="sos-pill-btn px-4 h-11 text-[14px] font-medium border" style={{ borderColor: "var(--sos-border)", color: "var(--sos-text-2)" }}>
            Cancel
          </button>
          <button type="button" disabled={busy} onClick={send} className="sos-pill-btn px-5 h-11 text-[14px] font-semibold text-white inline-flex items-center gap-2 disabled:opacity-50" style={{ background: "var(--sos-primary-fill)" }}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Send to client
          </button>
        </div>
        {drivePick && <DrivePickerModal title={`Google Drive → send ${gate.name} to the client`} onPick={pickFromDrive} onClose={() => setDrivePick(false)} />}
      </div>
    </div>
  );
};

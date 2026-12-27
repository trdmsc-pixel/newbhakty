import { LaunchReview } from "./shell/LaunchReview";
import { rememberUpload, uploadDigest, resolveDuplicate, renameFile } from "./mediaDuplicate";
import { DraftContext, SearchTarget, readFaq } from "./editorContext";
import { SeoCenter } from "./tabs/SeoCenter";
import React, { useState, useEffect, useRef, useMemo } from "react";
import { AdminCopilot } from "./copilot/AdminCopilot";
import { type RecordEdit, type Records } from "./copilot/adminRecords";
import { adminAuthHeaders } from "../lib/adminAuth";
import { motion, AnimatePresence } from "motion/react";
import "./ui/tokens.css";

// Context & Libs
import { useSiteData, NavigationMenuItem, MediaAsset, BrandLogo, Testimonial } from "../context/SiteDataContext";
import { useToast } from "../context/ToastContext";
import { uploadToCloudinary, isCloudinaryConfigured } from "../lib/cloudinary";
import { MediaUploadContext } from "./mediaContext";
import { Loading, SafeArea } from "./ui/SafeArea";
import { mediaIdentity } from "./mediaCatalogue";
import { StudioLogo } from "../brand/StudioLogo";
import { supabase, isSupabaseConfigured } from "../lib/supabase";
import { keep } from "../lib/roomyStorage";
import { VideoBlock, PortfolioTab as PortfolioTabType } from "../types";

// Shell & UI
import { AdminShell } from "./shell/AdminShell";
import { AdminAppearance, useAdminAppearance } from "./shell/AdminAppearance";
import { UpdateNotice } from "../components/UpdateNotice";
import { AiControl } from "./shell/AiControl";
import "./shell/workspace.css";
import "./shell/look.css";
import "./shell/boards.css";
import { PublishPanel } from "./shell/PublishPanel";
import { ADMIN_ROUTES, adminHref, readAdminLocation, resolveAdminTab } from "./adminRoutes";
import { type PublishVersion, type SettingPatch, draftConflicts, editPatch, emptyDraft, invertVersion, overlaySettings, parseSavedDraft, patchEntries, rawValue, redoDraft, replacePatch, serializeDraft, undoDraft } from "./adminDraft";
import { CommandItem } from "./ui/CommandPalette";
import { Button } from "./ui/Button";
import { TextInput } from "./ui/TextInput";
import { Field } from "./ui/Field";
import { Chip } from "./ui/Chip";

// Tabs
import { HomepageTab, launchTodos } from "./tabs/HomepageTab";
import { HOME_DEFAULTS, HOME_SCHEMA, ADMIN_GROUPS, groupOf, type AdminGroup } from "../home/schema";
import { BrandLogosTab } from "./tabs/BrandLogosTab";
import { PortfolioTab } from "./tabs/PortfolioTab";
import { TestimonialsTab } from "./tabs/TestimonialsTab";
import { NavigationTab } from "./tabs/NavigationTab";
import { InquiriesTab, SubmissionItem } from "./tabs/InquiriesTab";
import { leadDbStatus } from "./tabs/growthMetrics";
import { AssetsTab } from "./tabs/AssetsTab";
import { AnalyticsTab } from "./tabs/AnalyticsTab";

import {
  Lock,
  FileText,
  Film,
  Inbox,
  FolderOpen,
  BarChart3,
  Users,
  MessageSquare,
  Sliders,
  Upload,
  AlertTriangle,
  Loader2,
  Sparkles,
} from "lucide-react";
import { askConfirm, askPrompt } from "../components/ConfirmDialog";

// Notification Audio Context
let notificationAudioContext: AudioContext | null = null;

function getNotificationAudioContext() {
  if (typeof window === "undefined") return null;
  const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
  if (!AudioContextClass) return null;
  if (!notificationAudioContext) {
    notificationAudioContext = new AudioContextClass();
  }
  return notificationAudioContext;
}

function unlockNotificationAudio() {
  const ctx = getNotificationAudioContext();
  if (!ctx || ctx.state !== "suspended") return;
  ctx.resume().catch((err) => {
    console.warn("AudioContext failed to unlock notification sound:", err);
  });
}

function playToneSequence(notes: number[], stepSeconds: number, peakGain: number) {
  try {
    const ctx = getNotificationAudioContext();
    if (!ctx) return;
    const play = () => {
      const startTime = ctx.currentTime;
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, startTime + idx * stepSeconds);
        gain.gain.setValueAtTime(0.0001, startTime + idx * stepSeconds);
        gain.gain.exponentialRampToValueAtTime(peakGain, startTime + idx * stepSeconds + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, startTime + (idx + 1) * stepSeconds);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(startTime + idx * stepSeconds);
        osc.stop(startTime + (idx + 1) * stepSeconds);
      });
    };
    if (ctx.state === "suspended") {
      ctx.resume().then(play).catch(() => {});
    } else {
      play();
    }
  } catch (err) {
    console.warn("Audio error:", err);
  }
}


export default function AdminApp({ onNavigateHome }: { onNavigateHome?: () => void }) {
  const {
    siteSettings, isLoading,
    portfolioWorks,
    portfolioTabs = [],
    pricingTiers,
    brandLogos,
    testimonials,
    navigationMenu,
    mediaAssets,

    updateNavigationMenu,
    updatePortfolioWorks,
    updatePortfolioTabs,
    updatePricingTiers,
    updateBrandLogos,
    updateTestimonials,
    addMediaAsset,
    deleteMediaAsset,
    refreshAllData,
  } = useSiteData();

  const toast = useToast();

  // Larger, responsive base size for the admin only (everything is rem-based).
  useEffect(() => {
    document.documentElement.classList.add("tcs-admin-root");
    return () => document.documentElement.classList.remove("tcs-admin-root");
  }, []);

  const appearance = useAdminAppearance();
  const darkMode = appearance.dark;

  // Authentication State
  const [email, setEmail] = useState(() => localStorage.getItem("tcs_admin_email") || "studio@thechantingstudio.in");
  const [ownerIdentity, setOwnerIdentity] = useState("");
  const [password, setPassword] = useState("");
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [authError, setAuthError] = useState("");
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  /** true or false is the server's answer; null means it could not be asked (slow network, site restarting). */
  const askAdminAccess=async (headers?:Record<string,string>):Promise<boolean|null>=>{
    const stop=new AbortController(),timer=window.setTimeout(()=>stop.abort(),12000);
    try{
      const response=await fetch("/api/admin/copilot/access",{headers:headers??await adminAuthHeaders(),cache:"no-store",signal:stop.signal});
      return response.status===204?true:response.status===401||response.status===403?false:null;
    }catch{return null;}
    finally{window.clearTimeout(timer);}
  };
  const verifyAdminAccess=async (headers?:Record<string,string>)=>(await askAdminAccess(headers))===true;
  useEffect(()=>{
    let active=true, known=false;
    const validate=(attempt=0):void=>void askAdminAccess().then(async ok=>{
      if(!active) return;
      if(ok===null){
        // No answer is not a "no": keep the page as it is and ask again.
        if(attempt<5) window.setTimeout(()=>active&&validate(attempt+1),1500*(attempt+1));
        if(attempt>=2&&!known) setCheckingAuth(false);
        return;
      }
      known=true;
      if(ok) {
        const account = await supabase?.auth.getSession().catch(() => null);
        if(!active) return;
        setOwnerIdentity(account?.data?.session?.user?.id ?? "website-owner");
      }
      setIsAuthenticated(ok);
      setCheckingAuth(false);
    });
    validate();
    const subscription=supabase?.auth?.onAuthStateChange(()=>window.setTimeout(()=>validate(),0)).data.subscription;
    return ()=>{active=false;subscription?.unsubscribe();};
  },[]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if(isLoggingIn)return;
    setIsLoggingIn(true);setAuthError("");
    try{
      sessionStorage.removeItem("bhakty_admin_password");
      let ok=await verifyAdminAccess({"x-admin-key":password});
      if(ok)sessionStorage.setItem("bhakty_admin_password",password);
      else if(supabase){
        const {data,error}=await supabase.auth.signInWithPassword({email:email.trim(),password});
        if(!error&&data.session?.access_token)ok=await verifyAdminAccess({Authorization:"Bearer "+data.session.access_token});
      }
      if(!ok){setAuthError("Use the studio owner account or the configured server admin password.");return;}
      const account = await supabase?.auth.getSession().catch(() => null);
      setOwnerIdentity(account?.data?.session?.user?.id ?? "website-owner");
      setIsAuthenticated(true);setPassword("");
      keep("tcs_admin_email",email.trim());unlockNotificationAudio();
      toast.success("Studio Administrator authenticated.");
    }catch{setAuthError("Unable to verify admin credentials.");}
    finally{setIsLoggingIn(false);}
  };

  const handleLogout = async () => {
    if (supabase) {
      try {
        await supabase.auth.signOut();
      } catch (err) {
        console.warn("Sign out error:", err);
      }
    }
    localStorage.removeItem("bhakty_admin_auth");
    sessionStorage.removeItem("bhakty_admin_auth");
    sessionStorage.removeItem("bhakty_admin_password");
    setIsAuthenticated(false);
    setOwnerIdentity("");
    toast.success("Signed out of Studio Admin.");
  };

  const [route, setRoute] = useState(() => readAdminLocation(window.location.pathname, window.location.search));
  const [target, setTarget] = useState<{type:string;id:string}|null>(null);
  const activeTab = route.tab;
  useEffect(() => {
    const update = () => { setTarget(null); setRoute(readAdminLocation(window.location.pathname, window.location.search)); };
    window.addEventListener("popstate", update);
    if (window.location.pathname === "/admin" || window.location.pathname === "/admin/" || window.location.hash === "#admin") {
      window.history.replaceState(window.history.state, "", adminHref("pages"));
      update();
    }
    return () => window.removeEventListener("popstate", update);
  }, []);
  const handleTabChange = (input: string, options?: { workId?: string; pageField?: string }) => {
    setTarget(null);
    const tab = input === "media" ? "pages" : resolveAdminTab(input);
    const href = adminHref(tab, options);
    if (href === window.location.pathname + window.location.search) return;
    window.history.pushState(null, "", href);
    setRoute(readAdminLocation(window.location.pathname, window.location.search));
  };

  // Project videos that were never added to the gallery can still be picked from it.
  const workOnly = useMemo(() => {
    const seen = new Set(mediaAssets.map((x) => mediaIdentity(x.url)));
    return portfolioWorks.flatMap((w) => {
      const url = w.highResVideoUrl || w.videoUrl;
      if (!url || seen.has(mediaIdentity(url))) return [];
      seen.add(mediaIdentity(url));
      return [{ id: "work:" + w.id, name: w.title || "Untitled film", url, type: "video" as const }];
    });
  }, [mediaAssets, portfolioWorks]);

  // Drafts never update live settings until the owner reviews the diff.
  const storageKey = ownerIdentity ? "tcs:admin:draft:v1:" + ownerIdentity : "";
  const [draftScope, setDraftScope] = useState("");
  const [draft, setDraft] = useState(emptyDraft);
  const [liveSettings, setLiveSettings] = useState<Record<string,string> | null>(null);
  const [draftSaved, setDraftSaved] = useState(true);
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const publishBusy = useRef(false);
  const { patch, past: settingsHistory, future: settingsFuture } = draft;
  const changes = useMemo(()=>patchEntries(patch),[patch]);
  const conflicts = useMemo(()=>liveSettings ? draftConflicts(patch, liveSettings) : [],[patch,liveSettings]);
  const editSettings = useMemo(()=>overlaySettings(siteSettings ?? {},liveSettings,patch),[siteSettings,liveSettings,patch]);
  const hasUnsavedSettings = changes.length > 0;
  const [verification, setVerification] = useState<"pending"|"done"|"failed">("pending");
  const [retry, setRetry] = useState(0);
  const fetchLiveSettings = async (signal?: AbortSignal) => {
    const response = await fetch("/api/admin/publish", { headers: await adminAuthHeaders(), cache: "no-store", signal });
    if (!response.ok) throw new Error("The live setting values could not be verified.");
    const body = await response.json();
    if (!body.settings || typeof body.settings !== "object" || Array.isArray(body.settings)) throw new Error("Live settings are unavailable.");
    return body.settings as Record<string,string>;
  };
  useEffect(() => {
    if (!isAuthenticated || !storageKey) { setDraft(emptyDraft()); setDraftScope(""); setLiveSettings(null); setVerification("pending"); return; }
    if(draftScope!==storageKey){
      let saved: string | null = null;
      try { saved = localStorage.getItem(storageKey); } catch {}
      setDraft(parseSavedDraft(saved));
      setDraftScope(storageKey);
    }
    const controller = new AbortController();
    let sequence = 0;
    const read = () => {
      const request = ++sequence;
      void fetchLiveSettings(controller.signal).then(v => {
        if(!controller.signal.aborted && request === sequence) { setLiveSettings(v); setVerification("done"); }
      }).catch(() => { if(!controller.signal.aborted && request === sequence) setVerification("failed"); });
    };
    read();
    window.addEventListener("focus", read);
    return () => { controller.abort(); window.removeEventListener("focus", read); };
  }, [isAuthenticated,storageKey,retry]);
  useEffect(() => {
    if (!storageKey || draftScope !== storageKey) return;
    try {
      const json = serializeDraft(draft);
      if (json.length > 2_000_000) throw new Error("draft exceeds browser budget");
      localStorage.setItem(storageKey,json);
      setDraftSaved(true);
    } catch { setDraftSaved(false); }
  }, [storageKey,draftScope,draft.patch,draft.versions]);

  const handleSettingChange = (key: string, value: string) => {
    if (publishBusy.current) { toast.error("Please wait for publishing to finish."); return; }
    if (!liveSettings || draftScope !== storageKey) {
      toast.error("Live settings are still loading. No draft edit was saved.");
      return;
    }
    setDraft(prev => editPatch(prev,key,value,liveSettings));
  };
  const handleUndoSettings = () => {if(!publishBusy.current) setDraft(undoDraft);};
  const handleRedoSettings = () => {if(!publishBusy.current) setDraft(redoDraft);};
  const reviewSettings = () => handleTabChange("publish");
  const resolveSetting = (key: string, keep: boolean) => {
    if (!liveSettings) return;
    setDraft(prev => {
      if (publishBusy.current) return prev;
      const next: SettingPatch = { ...prev.patch };
      if (!keep || rawValue(liveSettings,key) === next[key]?.value) delete next[key];
      else if (next[key]) next[key] = { ...next[key], before: rawValue(liveSettings,key) };
      return replacePatch(prev,next);
    });
  };
  const stageRollback = async (version: PublishVersion) => {
    if (hasUnsavedSettings && !await askConfirm("Replace the current browser draft with this rollback? Nothing changes live until you publish.")) return;
    setDraft(prev => replacePatch(prev,invertVersion(version)));
  };
  const handleSaveSettings = async () => {
    if (!changes.length || !liveSettings || conflicts.length || publishBusy.current) return false;
    publishBusy.current = true;
    try {
      if (!await askConfirm(`Publish ${changes.length} reviewed website setting change${changes.length === 1 ? "" : "s"} to the live site?`)) return false;
      setIsSavingSettings(true);
      const response = await fetch("/api/admin/publish", { method: "POST", headers: { ...await adminAuthHeaders(), "Content-Type": "application/json" }, body: JSON.stringify({ changes }) });
      const body = await response.json();
      if (!response.ok || body.ok !== true) {
        if (response.status === 409) {
          try { setLiveSettings(await fetchLiveSettings()); } catch {}
        }
        throw new Error(body.error || "Publish failed. The draft has been kept.");
      }
      const at = new Date().toISOString();
      const version = { id: globalThis.crypto.randomUUID(), at, changes };
      setLiveSettings(prev => overlaySettings({}, prev, Object.fromEntries(changes.map(c=>[c.key,c]))));
      setDraft(prev => ({ ...emptyDraft(), versions: [version,...prev.versions].slice(0,8) }));
      toast.success("Reviewed changes published.");
      void refreshAllData();
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "The draft was not published.");
      return false;
    } finally {
      publishBusy.current = false;
      setIsSavingSettings(false);
    }
  };
  useEffect(() => {
    if (!isAuthenticated) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (activeTab==="system" && (e.metaKey || e.ctrlKey) && e.key.toLowerCase()==="s") {
        e.preventDefault(); appearance.apply(); return;
      }
      if (e.defaultPrevented || document.querySelector("dialog[open]")) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase()==="z" && !(e.target as HTMLElement)?.closest("input,textarea,[contenteditable=true]")) {
        e.preventDefault();
        if(!publishBusy.current) e.shiftKey ? handleRedoSettings() : handleUndoSettings();
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        reviewSettings();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isAuthenticated,activeTab,appearance.preview]);

  // Inquiries / Form Submissions
  const [leadError,setLeadError] = useState(false);
  const [submissions, setSubmissions] = useState<SubmissionItem[]>([]);
  const [isLoadingSubmissions, setIsLoadingSubmissions] = useState(false);

  const fetchSubmissions = async () => {
    if (!supabase) { setLeadError(true); return; }
    setLeadError(false);
    setIsLoadingSubmissions(true);
    try {
      const { data, error } = await supabase
        .from("form_submissions")
        .select("*")
        .order("created_at", { ascending: false });
      if (data && !error) setSubmissions(data); else setLeadError(true);
    } catch (err) {
      setLeadError(true);
      console.warn("Submissions fetch error:", err);
    } finally {
      setIsLoadingSubmissions(false);
    }
  };

  useEffect(() => {
    if (isAuthenticated) {
      fetchSubmissions();
    } else { setSubmissions([]); }
  }, [isAuthenticated]);

  const handleUpdateSubmissionStatus = async (id:string,status:string)=>{
    if(!supabase)return false;
    try{
      const {data,error}=await supabase.from("form_submissions").update({status:leadDbStatus(status)}).eq("id",id).select("id").maybeSingle();
      if(error||!data)return false;
      setSubmissions(prev=>prev.map(s=>s.id===id?{...s,status}:s));
      toast.success(`Inquiry marked as ${status}`);
      return true;
    }catch{return false;}
  };

  const handleDeleteSubmission = async (id: string) => {
    if (!await askConfirm("Are you sure you want to delete this inquiry?")) return false;
    if (!supabase) return false;
    try {
      const { data, error } = await supabase.from("form_submissions").delete().eq("id", id).select("id").maybeSingle();
      if (error || !data) { toast.error("Could not delete the inquiry."); return false; }
      setSubmissions((prev) => prev.filter((s) => s.id !== id));
      toast.success("Inquiry removed");
      return true;
    } catch {
      toast.error("Could not delete the inquiry.");
      return false;
    }
  };

  const handleAddWork = async (w: Partial<VideoBlock>) => {
    const newWork: VideoBlock = {
      id: "work_" + Date.now(),
      title: w.title || "Untitled Film",
      category: w.category || "Commercial",
      creator: w.creator || "The Chanting Studio",
      videoUrl: w.videoUrl || "",
      highResVideoUrl: w.highResVideoUrl || w.videoUrl || "",
      imageUrl: w.imageUrl || "",
      duration: w.duration || "01:00",
      ratio: (w.ratio as any) || "landscape",
      aspectRatioClass: w.aspectRatioClass || "aspect-video",
      tags: w.tags || ["AI Production"],
      tab_id: w.tab_id || portfolioTabs[0]?.id || "commercials",
      description: w.description || "",
      page: "ai",
      ...w,
    };
    const updated = [...portfolioWorks, newWork];
    await updatePortfolioWorks(updated);
    toast.success("Added film to curation");
    return newWork;
  };

  const handleUpdateWork = async (id: string, updates: Partial<VideoBlock>) => {
    const updated = portfolioWorks.map((w) =>
      w.id === id ? { ...w, ...updates } : w
    );
    await updatePortfolioWorks(updated);
    toast.success("Saved film details");
    return true;
  };

  const handleDeleteWork = async (id: string) => {
    if (!await askConfirm("Are you sure you want to remove this film from the portfolio?")) return false;
    const updated = portfolioWorks.filter((w) => w.id !== id);
    await updatePortfolioWorks(updated, id);
    toast.success("Film removed from curation");
    return true;
  };

  const handleReorderWorks = async (reordered: VideoBlock[]) => {
    await updatePortfolioWorks(reordered);
    toast.success("Updated film sequence");
    return true;
  };

  const handleAddTab = async (type: "video" | "image") => {
    const newTab: PortfolioTabType = {
      id: "tab_" + Date.now(),
      tab_title: type === "video" ? "New Reel" : "New Curation",
      tab_type: type,
      page: "ai",
      display_order: portfolioTabs.length + 1,
    };
    const updated = [...portfolioTabs, newTab];
    await updatePortfolioTabs(updated);
    toast.success("Added portfolio category tab");
    return newTab;
  };

  const handleUpdateTab = async (id: string, name: string) => {
    const updated = portfolioTabs.map((t) =>
      t.id === id ? { ...t, tab_title: name } : t
    );
    await updatePortfolioTabs(updated);
    toast.success("Updated portfolio tab title");
    return true;
  };

  const handleDeleteTab = async (id: string) => {
    if (!await askConfirm("Delete this portfolio category? Films under this category will remain.")) return false;
    const updated = portfolioTabs.filter((t) => t.id !== id);
    await updatePortfolioTabs(updated, id);
    toast.success("Portfolio category removed");
    return true;
  };

  // Brand Logos Handlers
  const handleAddBrandLogo = async (name: string, logoUrl: string) => {
    const newLogo: BrandLogo = {
      id: "logo_" + Date.now(),
      name,
      url: logoUrl,
      display_order: brandLogos.length + 1,
      page: "ai",
      is_visible: true,
      display_mode: "auto",
    };
    const updated = [...brandLogos, newLogo];
    await updateBrandLogos(updated);
    toast.success(`Added ${name} to brand marquee`);
    return newLogo;
  };

  const handleUpdateBrandLogo = async (id: string, updates: Partial<BrandLogo>) => {
    const updated = brandLogos.map((l) =>
      l.id === id ? { ...l, ...updates } : l
    );
    await updateBrandLogos(updated);
    toast.success("Updated brand logo");
    return true;
  };

  const handleDeleteBrandLogo = async (id: string) => {
    if (!await askConfirm("Remove this client logo from the marquee?")) return false;
    const updated = brandLogos.filter((l) => l.id !== id);
    await updateBrandLogos(updated, id);
    toast.success("Client logo removed");
    return true;
  };

  // Testimonials Handlers
  const handleAddTestimonial = async (t: Partial<Testimonial>) => {
    const newT: Testimonial = {
      id: "testimonial_" + Date.now(),
      client_name: t.client_name || "Client Name",
      role: t.role || "Director",
      company: t.company || "Brand Partner",
      text: (t as any).quote || t.text || "Outstanding cinematic work.",
      video_url: t.video_url || "",
      rating: t.rating || 5,
      display_order: testimonials.length + 1,
      ...t,
    };
    const updated = [...testimonials, newT];
    await updateTestimonials(updated);
    toast.success("Added client endorsement");
    return newT;
  };

  const handleUpdateTestimonial = async (id: string, updates: Partial<Testimonial>) => {
    const updated = testimonials.map((t) =>
      t.id === id ? { ...t, ...updates } : t
    );
    await updateTestimonials(updated);
    toast.success("Updated endorsement");
    return true;
  };

  const handleDeleteTestimonial = async (id: string) => {
    if (!await askConfirm("Delete this testimonial?")) return false;
    const updated = testimonials.filter((t) => t.id !== id);
    await updateTestimonials(updated, id);
    toast.success("Testimonial removed");
    return true;
  };

  // Navigation Links Handlers
  const handleAddNavItem = async (item: Partial<NavigationMenuItem>) => {
    const newItem: NavigationMenuItem = {
      id: "nav_" + Date.now(),
      label: item.label || "New Link",
      target_url: (item as any).href || item.target_url || "#",
      display_order: navigationMenu.length + 1,
      is_visible: true,
      ...item,
    };
    const updated = [...navigationMenu, newItem];
    await updateNavigationMenu(updated);
    toast.success("Added navigation link");
    return newItem;
  };

  const handleUpdateNavItem = async (id: string, updates: Partial<NavigationMenuItem>) => {
    const updated = navigationMenu.map((item) =>
      item.id === id ? { ...item, ...updates } : item
    );
    await updateNavigationMenu(updated);
    toast.success("Updated navigation link");
    return true;
  };

  const handleDeleteNavItem = async (id: string) => {
    if (!await askConfirm("Delete this navigation item?")) return false;
    const updated = navigationMenu.filter((item) => item.id !== id);
    await updateNavigationMenu(updated, id);
    toast.success("Navigation link removed");
    return true;
  };

  const handleReorderNavItems = async (newOrder: NavigationMenuItem[]) => {
    const reordered = newOrder.map((item, idx) => ({
      ...item,
      display_order: idx + 1,
    }));
    await updateNavigationMenu(reordered);
    toast.success("Reordered navigation links");
    return true;
  };

  // Upload Modal State
  const [uploadModal, setUploadModal] = useState({
    active: false,
    filename: "",
    filesize: "",
    percentage: 0,
    statusText: "",
    targetKey: "",
  });

  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleOpenUpload = (targetKey: string = "") => {
    setUploadModal((prev) => ({ ...prev, targetKey }));
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    let file = e.target.files?.[0];
    let replaceOld: string | undefined;
    if (!file) return;
    e.target.value = "";
    const digest=await uploadDigest(file);
    {
      const isVid = file.type.startsWith("video") || /\.(mp4|webm|mov|m4v)$/i.test(file.name);
      const d = await resolveDuplicate(file.name, isVid ? "video" : "image", mediaAssets, digest);
      if (!d) return;
      if (d.kind === "use") {
        if (uploadModal.targetKey) handleSettingChange(uploadModal.targetKey, d.asset.url);
        toast.success(`Using “${d.asset.name}” from the library — nothing uploaded.`);
        return;
      }
      file = renameFile(file, d.name);
      replaceOld = d.replace?.id;
    }

    setUploadModal({
      active: true,
      filename: file.name,
      filesize: `${(file.size / (1024 * 1024)).toFixed(1)} MB`,
      percentage: 20,
      statusText: "Processing media buffer...",
      targetKey: uploadModal.targetKey,
    });

    try {
      setUploadModal((prev) => ({ ...prev, percentage: 60, statusText: "Distributing to CDN..." }));
      const uploadedUrl = await uploadToCloudinary(file, (p) => setUploadModal((prev) => ({ ...prev, statusText: p })));
      setUploadModal((prev) => ({ ...prev, percentage: 100, statusText: "Complete!" }));

      // Add to global media assets
      const isVideo = file.type.startsWith("video") || file.name.endsWith(".mp4") || file.name.endsWith(".webm");
      rememberUpload(digest,uploadedUrl,file.size);
      await addMediaAsset(file.name, uploadedUrl, isVideo ? "video" : "image");
      if (replaceOld) await deleteMediaAsset(replaceOld, { silent: true });

      // If tied to a specific setting or work
      if (uploadModal.targetKey) {
        handleSettingChange(uploadModal.targetKey, uploadedUrl);
      }

      toast.success(`Uploaded ${file.name} successfully!`);
    } catch (err: any) {
      toast.error(err?.message || "Upload failed. Please verify credentials.");
    } finally {
      setTimeout(() => {
        setUploadModal((prev) => ({ ...prev, active: false }));
      }, 900);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const inspect = (type:string, id:string) => { handleTabChange(type); setTarget({type,id}); };
  const dirty = useMemo(()=>new Set(changes.map(change=>change.key)),[changes]);
  const dirtyTabs = new Set<string>();
  for(const section of HOME_SCHEMA) for(const field of section.fields) if(dirty.has(field.key)) {
    const group = groupOf(section.id,field);
    dirtyTabs.add(["design","text","media"].includes(group) ? "pages" : ADMIN_GROUPS.find(g=>g.id===group)?.tab || "pages");
  }
  if(appearance.dirty) dirtyTabs.add("system");
  const commandItems: CommandItem[] = [
    ...submissions.map(s=>({ id:"lead:"+s.id,title:s.full_name || s.email || "Inquiry",subtitle:["Lead",s.company,s.email].filter(Boolean).join(" · "),action:()=>inspect("submissions",s.id) })),
    ...mediaAssets.map(a=>({ id:"asset:"+a.id,title:a.name || "Media file",subtitle:"Media · "+a.type,action:()=>inspect("assets",a.id) })),
    ...readFaq(editSettings.hp_faq ?? HOME_DEFAULTS.hp_faq).flatMap((row,i)=>row.q ? [{id:"faq:"+i,title:row.q,subtitle:"FAQ · "+row.a,action:()=>inspect("faq",String(i))}] : []),
    ...ADMIN_ROUTES.map(([id, , title, subtitle]) => ({ id: "route:" + id, title, subtitle, action: () => handleTabChange(id) })),
    ...portfolioWorks.map((w) => ({ id: "work:" + w.id, title: w.title || "Untitled film", subtitle: ["Work",w.client,w.category].filter(Boolean).join(" · "), icon: <Film size={16}/>, action: () => handleTabChange("portfolio", { workId: w.id }) })),
    ...HOME_SCHEMA.flatMap(section => section.fields.map(field => {
      const group = groupOf(section.id,field);
      const tab = ["design","text","media"].includes(group) ? "pages" : ADMIN_GROUPS.find(g=>g.id===group)?.tab ?? "pages";
      return { id: "field:" + field.key, title: field.label, subtitle: section.title + " · " + field.key, icon: <FileText size={16}/>, action: () => handleTabChange(tab, { pageField: field.key }) };
    })),
    ...brandLogos.map(logo => ({ id:"brand:" + logo.id,title:logo.name || "Brand",subtitle:"Brands", action:()=>inspect("brand_logos",logo.id) })),
    ...testimonials.map(entry => ({ id:"testimonial:"+entry.id,title:entry.client_name || "Testimonial",subtitle:entry.company || "Testimonials",action:()=>inspect("testimonials",entry.id) })),
    { id:"upload",title:"Upload media",subtitle:"Add a film or still to the media library",action:()=>handleOpenUpload("") },
  ];

  // "Needs input" counts per website tab (launch checklist).
  const websiteBadges = useMemo(() => {
    const out: Record<string, number> = {};
    launchTodos(editSettings).open.forEach(({ g }) => {
      const tab = ADMIN_GROUPS.find((x) => x.id === g)?.tab;
      if (tab) { const resolved = ["design","content","media"].includes(tab) ? "pages" : tab; out[resolved] = (out[resolved] || 0) + 1; }
    });
    return out;
  }, [editSettings]);

  // 1. Unauthenticated Login Screen
  if (checkingAuth) return <div className={appearance.className + " grid place-items-center"} {...appearance.attributes} role="status"><div className="a-skeleton" aria-label="Opening Website Admin"><i/><i/><i/><i/></div></div>;
  if (!isAuthenticated) {
    return (
      <div className={appearance.className + " min-h-screen flex items-center justify-center p-6 text-[var(--a-text)] relative overflow-hidden"} {...appearance.attributes}>
        {/* Subtle Ambient Backlight Glow */}
        <div className="absolute w-[500px] h-[500px] bg-[var(--a-accent-soft)] rounded-full filter blur-[140px] pointer-events-none" />

        <div className="w-full max-w-md rounded-[1.75rem] bg-[var(--a-surface-1)] border border-[var(--a-line)] p-8 sm:p-10 shadow-admin-floating relative z-10 space-y-8">
          <div className="text-center space-y-4">
            <div className="flex justify-center">
              <StudioLogo surface={darkMode ? "dark" : "light"} height={30} />
            </div>
            <div>
              <p className="text-admin-eyebrow text-[var(--a-accent)] font-mono tracking-widest">
                STUDIO ADMINISTRATOR
              </p>
              <h2 className="text-admin-h2 text-[var(--a-text)] font-semibold tracking-tight mt-1">
                Sign in
              </h2>
              <p className="text-admin-meta text-[var(--a-text-3)] mt-1">
                Enter your administrative credentials to manage live production channels
              </p>
            </div>
          </div>

          <form onSubmit={handleLogin} className="space-y-5">
            <Field label="Administrator Email">
              <TextInput
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="studio@thechantingstudio.in"
                required
              />
            </Field>

            <Field label="Password Access Key">
              <TextInput
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••••••"
                required
              />
            </Field>

            {authError && (
              <div className="p-3.5 rounded-[14px] bg-[var(--a-danger-bg)] border border-red-500/30 text-[var(--a-danger-text)] text-admin-meta flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-[var(--a-danger-text)]" />
                <span>{authError}</span>
              </div>
            )}

            <Button
              type="submit"
              variant="accent"
              loading={isLoggingIn}
              className="w-full !h-[3.25rem]"
              icon={<Lock className="w-4 h-4" />}
            >
              Authenticate & Open Studio
            </Button>
          </form>

          {onNavigateHome && (
            <div className="text-center pt-2">
              <button
                type="button"
                onClick={onNavigateHome}
                className="text-admin-meta text-[var(--a-text-3)] hover:text-[var(--a-text)] transition-colors cursor-pointer"
              >
                ← Return to Live Website
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  const copilotRecords={works:portfolioWorks,logos:brandLogos,navigation:navigationMenu,testimonials,portfolioTabs,pricing:pricingTiers,inquiries:submissions.map(row=>({id:row.id,status:row.status||"new",reference:"Inquiry "+row.id.slice(0,8),received:row.created_at}))} as unknown as Records;
  const handleCopilotRecords=async (edits:RecordEdit[])=>{
    const setters={
      works:updatePortfolioWorks, logos:updateBrandLogos, navigation:updateNavigationMenu,
      testimonials:updateTestimonials, portfolioTabs:updatePortfolioTabs, pricing:updatePricingTiers,
    };
    const groups=[...new Set(edits.map(e=>e.group))];
    for(const group of groups){
      const groupEdits=edits.filter(e=>e.group===group);
      if(group==="inquiries"){
        for(const {id,patch} of groupEdits)if(typeof patch.status!=="string"||!await handleUpdateSubmissionStatus(id,patch.status))return false;
        continue;
      }
      const updated=copilotRecords[group].map(row=>groupEdits.reduce((item,e)=>e.id===row.id?{...item,...e.patch}:item,row));
      if(!await (setters[group] as (rows:typeof updated)=>Promise<boolean>)(updated))return false;
    }
    return true;
  };

  // 2. Authenticated Dashboard Screen
  return (
    <AdminShell
      activeTab={activeTab}
      onTabChange={handleTabChange}
      unreadInquiries={submissions.filter((s) => !s.status || s.status.toLowerCase() === "new" || s.status.toLowerCase() === "pending").length}
      userEmail={email}
      onLogout={handleLogout}
      appearance={appearance}
      commandItems={commandItems}
      websiteBadges={websiteBadges}
      dirtyTabs={dirtyTabs}
      changeCount={changes.length}
      saveStatus={appearance.dirty ? "Preview" : isSavingSettings ? "Publishing…" : !liveSettings ? "Checking…" : !draftSaved ? "Draft not saved" : hasUnsavedSettings ? "Draft saved locally" : "Up to date"}
      overlay={<>
<UpdateNotice admin />
<AdminCopilot key={email.toLowerCase()}
        identity={email}
        onRecords={handleCopilotRecords}
        onTab={handleTabChange}
        data={{
          settings: editSettings,
          records:copilotRecords,
          works: portfolioWorks.map((w: any) => ({ id: w.id, title: w.title, published: w.published, featured: w.featured, confidential: w.confidential })),
          logos: brandLogos.map((l: any) => ({ id: l.id, name: l.name, is_visible: l.is_visible })),
        }}
        activeTab={activeTab}
        onSetting={handleSettingChange}
        onWork={(id, patch) => handleUpdateWork(id, patch)}
        onLogo={(id, visible) => handleUpdateBrandLogo(id, { is_visible: visible })}
        onPublish={async () => { reviewSettings(); return "review"; }}
      />
</>
      }
    >
      {/* Hidden file input for uploads */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,video/*"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* Mount immediately and keep editor contrast steady during navigation. */}
      <MediaUploadContext.Provider value={{ onUploaded: (name, url, kind) => addMediaAsset(name, url, kind), assets: mediaAssets, extra: workOnly, removeAsset: (id) => deleteMediaAsset(id, { silent: true }) }}>
        <DraftContext.Provider value={{dirty,reset:key=>resolveSetting(key,false)}}>
        <SearchTarget.Provider value={target}>
        <SafeArea name="This page" resetKey={activeTab}>
        <div key={activeTab} className="a-workspace" data-tab={activeTab}>
          {verification==="failed" && <div role="alert" className="a-publish-warning">Live settings could not be refreshed. <button type="button" onClick={()=>{setVerification("pending");setRetry(n=>n+1);}}>Retry</button></div>}
          {isLoading || (!liveSettings && ["pages","form","faq","ads"].includes(activeTab) && verification==="pending") || (activeTab==="submissions" && isLoadingSubmissions) ?
            <Loading label="Loading editor"/> : <>
          {activeTab === "publish" && <LaunchReview settings={editSettings} leads={leadError||isLoadingSubmissions?null:submissions.filter(s=>!s.status||/^(new|pending)$/i.test(s.status)).length} open={handleTabChange}/>}
          {activeTab === "publish" && <PublishPanel changes={changes} live={liveSettings} conflicts={conflicts} versions={draft.versions} busy={isSavingSettings}
            submit={() => void handleSaveSettings()} undo={handleUndoSettings} redo={handleRedoSettings} canUndo={settingsHistory.length > 0} canRedo={settingsFuture.length > 0} stageRollback={stageRollback} resolve={resolveSetting} />}
          {activeTab === "system" && <AdminAppearance appearance={appearance} />}
          {activeTab === "ai" && <AiControl onChanged={() => { setRetry(n=>n+1); void refreshAllData(); }} />}

          {(["pages", "form", "faq"] as string[]).includes(activeTab) && (
            <HomepageTab
              key={activeTab}
              group={(activeTab === "pages" ? "pages" : ADMIN_GROUPS.find((g) => g.tab === activeTab)?.id || "design") as AdminGroup}
              {...{ navigationItems: navigationMenu, focusFieldKey: route.pageField }}
              editSettings={editSettings}
              onSettingChange={handleSettingChange}
              onSave={async () => { reviewSettings(); }}
              isSaving={isSavingSettings}
              hasUnsaved={hasUnsavedSettings}
              onUndo={handleUndoSettings}
              onRedo={handleRedoSettings}
              canUndo={settingsHistory.length > 0}
              canRedo={settingsFuture.length > 0}
              onOpenGroup={handleTabChange}
            />
          )}

          {activeTab === "ads" && <HomepageTab group="ads" embedded focusFieldKey={route.pageField} editSettings={editSettings}
            onSettingChange={handleSettingChange} onSave={async()=>{reviewSettings();}} isSaving={isSavingSettings} hasUnsaved={hasUnsavedSettings}
            onUndo={handleUndoSettings} onRedo={handleRedoSettings} canUndo={settingsHistory.length>0} canRedo={settingsFuture.length>0} onOpenGroup={handleTabChange} />}

          {activeTab === "ads" && <SeoCenter works={portfolioWorks} settings={editSettings} change={handleSettingChange} />}
          {activeTab === "portfolio" && (
            <div className="space-y-8">
            <PortfolioTab
              portfolioWorks={portfolioWorks}
              portfolioTabs={portfolioTabs}
              {...{ focusedWorkId: route.workId, onFocusWork: (id: string) => handleTabChange("portfolio", { workId: id }) }}
              onAddWork={handleAddWork}
              onUpdateWork={handleUpdateWork}
              onDeleteWork={handleDeleteWork}
              onReorderWorks={handleReorderWorks}
              onVisibility={updatePortfolioWorks}
              onAddTab={handleAddTab}
              onUpdateTab={handleUpdateTab}
              onDeleteTab={handleDeleteTab}
              mediaAssets={mediaAssets}
              onOpenUpload={(workId) => handleOpenUpload(workId)}
            />
            <div className="a-gallery-settings">
              <HomepageTab group="gallery" embedded
              {...{ focusFieldKey: route.pageField }}
              editSettings={editSettings}
              onSettingChange={handleSettingChange}
              onSave={async () => { reviewSettings(); }}
              isSaving={isSavingSettings}
              hasUnsaved={hasUnsavedSettings}
              onUndo={handleUndoSettings}
              onRedo={handleRedoSettings}
              canUndo={settingsHistory.length > 0}
              canRedo={settingsFuture.length > 0}
              onOpenGroup={handleTabChange}
              />
            </div>
            </div>
          )}

          {activeTab === "brand_logos" && (
            <div className="space-y-8">
            <BrandLogosTab
              {...{ settings: editSettings, settingsPanel: (<HomepageTab group="brands" embedded
              {...{ focusFieldKey: route.pageField }}
              editSettings={editSettings}
              onSettingChange={handleSettingChange}
              onSave={async () => { reviewSettings(); }}
              isSaving={isSavingSettings}
              hasUnsaved={hasUnsavedSettings}
              onUndo={handleUndoSettings}
              onRedo={handleRedoSettings}
              canUndo={settingsHistory.length > 0}
              canRedo={settingsFuture.length > 0}
              onOpenGroup={handleTabChange}
              />) }}
              brandLogos={brandLogos}
              onReorder={updateBrandLogos}
              onAddLogo={handleAddBrandLogo}
              onUpdateLogo={handleUpdateBrandLogo}
              onDeleteLogo={handleDeleteBrandLogo}
              mediaAssets={mediaAssets}
              onOpenUpload={() => handleOpenUpload("")}
            />
            </div>
          )}

          {activeTab === "testimonials" && (
            <div className="space-y-8">
            <TestimonialsTab
              {...{ settingsPanel: (<HomepageTab group="testimonials" embedded
              {...{ focusFieldKey: route.pageField }}
              editSettings={editSettings}
              onSettingChange={handleSettingChange}
              onSave={async () => { reviewSettings(); }}
              isSaving={isSavingSettings}
              hasUnsaved={hasUnsavedSettings}
              onUndo={handleUndoSettings}
              onRedo={handleRedoSettings}
              canUndo={settingsHistory.length > 0}
              canRedo={settingsFuture.length > 0}
              onOpenGroup={handleTabChange}
              />) }}
              testimonials={testimonials}
              onAddTestimonial={handleAddTestimonial}
              onUpdateTestimonial={handleUpdateTestimonial}
              onDeleteTestimonial={handleDeleteTestimonial}
              mediaAssets={mediaAssets}
              onOpenUpload={() => handleOpenUpload("")}
            />
            </div>
          )}

          {activeTab === "footer" && (
            <div className="space-y-8">
            <NavigationTab
              {...{ settings: editSettings, settingsPanel: (<HomepageTab group="footer" embedded
              {...{ focusFieldKey: route.pageField }}
              editSettings={editSettings}
              onSettingChange={handleSettingChange}
              onSave={async () => { reviewSettings(); }}
              isSaving={isSavingSettings}
              hasUnsaved={hasUnsavedSettings}
              onUndo={handleUndoSettings}
              onRedo={handleRedoSettings}
              canUndo={settingsHistory.length > 0}
              canRedo={settingsFuture.length > 0}
              onOpenGroup={handleTabChange}
              />) }}
              navItems={navigationMenu}
              onAddItem={handleAddNavItem}
              onUpdateItem={handleUpdateNavItem}
              onDeleteItem={handleDeleteNavItem}
              onReorder={handleReorderNavItems}
            />
            </div>
          )}

          {activeTab==="submissions" && leadError && <div className="a-publish-warning" role="alert">Could not verify the inbox. <button type="button" onClick={fetchSubmissions}>Retry</button></div>}
          {activeTab === "submissions" && (
            <InquiriesTab targetHours={Number(liveSettings?.hp_lead_sla)||24}
              submissions={submissions}
              {...{ loading: isLoadingSubmissions }}
              onUpdateStatus={handleUpdateSubmissionStatus}
              onDeleteSubmission={handleDeleteSubmission}
            />
          )}

          {activeTab === "assets" && (
            <AssetsTab draftSettings={editSettings}
              assets={mediaAssets}
              onDeleteAsset={deleteMediaAsset}
              onTriggerUpload={() => handleOpenUpload("")}
            />
          )}

          {activeTab === "analytics" && <AnalyticsTab />}

          </>}
        </div>
        </SafeArea>
        </SearchTarget.Provider>
        </DraftContext.Provider>
      </MediaUploadContext.Provider>

      {/* Floating Upload Progress Modal */}
      <AnimatePresence>
        {uploadModal.active && (
          <div className="fixed inset-0 z-[160] bg-black/40 backdrop-blur-xl flex items-center justify-center p-4">
            <motion.div
              initial={{ scale: 0.94, opacity: 0, y: 16 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.94, opacity: 0, y: 10 }}
              className="rounded-[1.75rem] bg-[var(--a-surface-1)] border border-[var(--a-line-strong)] p-8 max-w-md w-full text-center shadow-admin-floating relative"
            >
              <div className="w-16 h-16 rounded-full bg-[var(--a-accent-soft)] border border-[var(--a-accent)]/30 flex items-center justify-center mx-auto mb-4 text-[var(--a-accent)]">
                <Upload className="w-8 h-8 animate-bounce" />
              </div>

              <h3 className="text-admin-h3 text-[var(--a-text)] font-semibold truncate mb-1">
                {uploadModal.filename}
              </h3>
              <p className="text-admin-meta font-mono text-xs text-[var(--a-text-3)] mb-6">
                {uploadModal.filesize}
              </p>

              {/* Progress Bar */}
              <div className="w-full h-2 rounded-full bg-[var(--a-surface-2)] overflow-hidden mb-3">
                <div
                  className="h-full bg-gradient-to-r from-[var(--a-accent)] to-[var(--a-blue)] transition-all duration-300"
                  style={{ width: `${uploadModal.percentage}%` }}
                />
              </div>

              <div className="flex justify-between items-center text-admin-meta font-mono text-xs text-[var(--a-text-2)]">
                <span>{uploadModal.statusText}</span>
                <span className="font-semibold text-white">{uploadModal.percentage}%</span>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </AdminShell>
  );
}

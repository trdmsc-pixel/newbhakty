import React, { Suspense, lazy, useEffect, useRef, useState } from "react";
import { UpdateBanner } from "./components/UpdateBanner";
import { StudioLogo } from "../brand/StudioLogo";
import {
  ArrowLeft,
  Bell,
  CalendarRange,
  ClipboardCheck,
  FolderKanban,
  Inbox,
  FileText,
  Kanban,
  LayoutDashboard,
  Lock,
  LogOut,
  Moon,
  Sparkles,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  Sun,
  Table2,
  Users,
  Wallet,
  Sparkles as SparklesNav,
  CalendarCheck2,
  Loader2,
  Mail,
  HardDrive,
  MessageCircle,
  RotateCcw,
  Menu,
  X,
  Palette,
  Undo2,
} from "lucide-react";
import { StudioOSProvider, useStudioOS } from "./StudioOSContext";
import { getMcpConsentId } from "./mcpConsent";
import { mcpInvoiceLoginQuery, parseMcpInvoiceIntent } from "./mcpInvoiceIntent";
import { onClientEmailStatus, onClientNotification, setClientNoticeToast } from "./clientNotice";
import { themeChange, AuraBackdrop, CONTRASTS, DENSITIES, FX_PREFS, LAYOUT_THEME, SURFACES, TEXT_SIZES, type Contrast, type Surfaces, type Density, type TextSize, STUDIO_THEME_IDS, ThemeCtx, ThemeMenu, ThemeSwitch, useFxQuality, useStoredFlag, useStoredString, type FxPref, type ThemeId } from "./aura";
import { WorkspaceCount } from "./components/WorkspaceCount";
import { readDisplayCache, writeDisplayCache } from "./components/scopedDisplayCache";
import { useAuthUid } from "./prompts/workspaceRestore";
import { AccountMenu } from "./components/AccountMenu";
import { SignInShowcase } from "./components/SignInShowcase";
import { TodayScreen } from "./screens/TodayScreen";
import { BoardScreen } from "./screens/BoardScreen";
const TimelineScreen = lazy(() => import("./screens/TimelineScreen").then((m) => ({ default: m.TimelineScreen })));
import { TableScreen } from "./screens/TableScreen";
import { ProjectsScreen } from "./screens/ProjectsScreen";
import { PipelineScreen } from "./screens/PipelineScreen";
import { ProjectDetailScreen } from "./screens/ProjectDetailScreen";
const OverviewScreen = lazy(() => import("./screens/OverviewScreen").then((m) => ({ default: m.OverviewScreen })));
const WeeklyReviewScreen = lazy(() => import("./screens/WeeklyReviewScreen").then((m) => ({ default: m.WeeklyReviewScreen })));
import { useNewInquiryCount } from "./inquiries";
const WorkspaceScreen = lazy(() => import("./screens/WorkspaceScreen").then((m) => ({ default: m.WorkspaceScreen })));
const InvoicesScreen = lazy(() => import("./screens/InvoicesScreen").then((m) => ({ default: m.InvoicesScreen })));
const AiCursorLayer = lazy(() => import("./components/AiCursorLayer"));
const McpInvoiceApproval = lazy(() => import("./components/McpInvoiceApproval"));
function McpInvoicesEntry() {
  const intent = parseMcpInvoiceIntent(window.location.search);
  return intent ? <McpInvoiceApproval key={intent.ticket} intent={intent} /> : <InvoicesScreen />;
}
const InquiriesScreen = lazy(() => import("./screens/InquiriesScreen").then((m) => ({ default: m.InquiriesScreen })));
const ClientsScreen = lazy(() => import("./screens/SecondaryScreens").then((m) => ({ default: m.ClientsScreen })));
const SettingsScreen = lazy(() => import("./screens/SecondaryScreens").then((m) => ({ default: m.SettingsScreen })));
import { QuickAddModal } from "./components/QuickAddModal";
import { ClientPulseProvider, useClientPulse } from "./components/ClientPulse";
import { ClientFeedbackProvider, FeedbackBadge, useClientFeedback } from "./components/ClientFeedbackContext";
const ClientFeedbackScreen = lazy(() => import("./screens/ClientFeedbackScreen"));
import { StudioBell } from "./components/StudioBell";
const DriveScreen = lazy(() => import("./components/GoogleDrive").then((m) => ({ default: m.DriveScreenView })));
const MailScreen = lazy(() => import("./screens/MailScreen").then((m) => ({ default: m.MailScreen })));
const StudioCopilot = lazy(() => import("./components/StudioCopilot").then((m) => ({ default: m.StudioCopilot })));
const MoneyScreen = lazy(() => import("./screens/MoneyScreen").then((m) => ({ default: m.MoneyScreen })));
// Warm the heavier screens once the app is idle so the first switch to them is instant.
if (typeof window !== "undefined") {
  const idle = (window as any).requestIdleCallback || ((f: () => void) => setTimeout(f, 1800));
  idle(() => { import("./screens/WorkspaceScreen"); import("./screens/ProjectDetailScreen").catch(() => {}); });
}
import { InboxProvider, useInbox } from "./InboxContext";
import { NewProjectModal } from "./components/NewProjectModal";
import { EveningShutdownModal, StudioClosedOverlay } from "./components/EveningShutdownModal";
import { StackedAvatars } from "./components/StatusChip";
import { StudioRoute } from "./types";
import { GlobalSearch } from "./components/GlobalSearch";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { PrismDock } from "./components/PrismDock";
import { ActivePill, EASE, ScreenTransition, usePointerGlow } from "./motion";
import { studioApi } from "./api";
import { StudioOSLaunchLoader } from "./components/StudioOSLaunchLoader";
import { supabase, isSupabaseConfigured } from "../lib/supabase";
import "./studio-os.css";
import "./themes.css";
import "./touch-scroll.css";
import "./liquid-glass.css";
import "./theme-fx.css";
import "./prism.css";
import "./signal.css";
import { AiPresence } from "./components/AiPresence";
import { CommandPalette } from "./components/CommandPalette";

import { isOwnerEmail } from "./studioAccess";

const MobileThemeRow: React.FC = () => {
  const ref = React.useRef<HTMLButtonElement>(null);
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button ref={ref} type="button" onClick={() => setOpen((v) => !v)} className="w-full flex items-center gap-3 px-3 h-12 rounded-[14px] text-[15px] font-medium" style={{ color: "var(--sos-text-1)" }}>
        <Palette className="w-[18px] h-[18px]" strokeWidth={1.75} style={{ color: "var(--sos-primary)" }} /> Theme, dark mode & aura
      </button>
      <ThemeMenu anchor={ref.current} open={open} onClose={() => setOpen(false)} />
    </>
  );
};

const StudioOSShell: React.FC<{
  onNavigateHome: () => void;
  userEmail: string;
  onLogout: () => void;
}> = ({ onNavigateHome, userEmail, onLogout }) => {
  const {
    route,
    setRoute,
    projects,
    selectedProjectId,
    openProject,
    darkMode: darkPref,
    toggleDarkMode,
    searchQuery,
    setSearchQuery,
    setQuickAddOpen,
    setNewProjectOpen,
    toasts,
    pushToast,
    undoLast,
    openQuickAdd,
    viewer,
    isOwner,
    clients,
    supabaseSyncStatus,
    members,
  } = useStudioOS();
  // Page-level scroll rules (touch-scroll.css) apply only while Studio OS is open.
  React.useLayoutEffect(() => { document.documentElement.classList.add("sos-app"); return () => document.documentElement.classList.remove("sos-app"); }, []);
  const [aura, toggleAura] = useStoredFlag("tcs_studio_os_aura");
  const [theme, setTheme] = useStoredString<ThemeId>("tcs_studio_os_theme", "nebula", STUDIO_THEME_IDS);
  const darkMode = darkPref || theme === LAYOUT_THEME; // Signal Deck is a dark console
  const [fx, setFx] = useStoredString<FxPref>("tcs_studio_os_fx", "auto", FX_PREFS);
  const [density, setDensity] = useStoredString<Density>("tcs_studio_os_density", "comfortable", DENSITIES);
  const [surfaces, setSurfaces] = useStoredString<Surfaces>("tcs_studio_os_surfaces", "solid", SURFACES);
  const [textSize, setTextSize] = useStoredString<TextSize>("tcs_studio_os_text", "m", TEXT_SIZES);
  const [contrast, setContrast] = useStoredString<Contrast>("tcs_studio_os_contrast", "standard", CONTRASTS);
  const { level: fxLevel, reason: fxReason } = useFxQuality(fx);
  const me = members.find((m) => m.id === viewer.memberId);
  const meName = me?.name || viewer.name || "Shyam Sharma";
  const meInitials = me?.initials || meName.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  const roleLabel = { owner: "Founder", producer: "Producer", artist: "Artist", editor: "Editor", music: "Music" }[viewer.role] || "Team";
  const { unread: clientUnread } = useClientPulse();
  const feedback = useClientFeedback();
  const projectsUnread = Object.values(feedback.unreadByProject).reduce((total, project) => total + project.total, 0);
  usePointerGlow();
  // Unread + important mail count for the sidebar pill (owner only, calm polling).
  const badgeUid = useAuthUid();
  const [mailSnapshot, setMailSnapshot] = useState<{ uid: string; count: number } | null>(null);
  const cachedMail = React.useMemo(() => readDisplayCache<number>("mail-badge", badgeUid, 10 * 60_000), [badgeUid]);
  const mailCount = isOwner ? mailSnapshot?.uid === badgeUid ? mailSnapshot?.count ?? 0 : cachedMail ?? 0 : 0;
  useEffect(() => {
    if (!isOwner) return;
    setClientNoticeToast((m, t) => pushToast(m, t));
    // Load mail once in the background and keep it fresh (every 10 min), so the Mail tab opens instantly.
    import("./screens/MailScreen").then((m) => m.prefetchMail()).catch(() => {});
    // Email major client notifications (ready for review, new version, final files) right after they happen.
    let flushTimer: number | null = null;
    const flush = () => {
      if (flushTimer) window.clearTimeout(flushTimer);
      // 65 s: the server waits 60 s before emailing, so an accidental change you undo is never sent.
      flushTimer = window.setTimeout(() => studioApi("/api/studio-os/portal-notify/flush", { method: "POST", body: {} }).catch(() => {}), 65_000);
    };
    flush();
    const notifyCh = supabase
      ?.channel("studio-portal-notify")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "studio_portal_notifications" }, (p: any) => {
        if (p?.new?.email_status === "pending") flush();
        onClientNotification(p?.new);
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "studio_portal_notifications" }, (p: any) => {
        onClientEmailStatus(p?.new, p?.old?.email_status);
      })
      .subscribe();
    let alive = true;
    const tick = () =>
      studioApi<{ unread_important: number }>("/api/studio-os/mail/counts")
        .then((r) => {
          if (!alive || !badgeUid) return;
          const count = r.unread_important || 0;
          setMailSnapshot({ uid: badgeUid, count });
          writeDisplayCache("mail-badge", badgeUid, count);
        })
        .catch(() => {});
    tick();
    const t = setInterval(() => { if (document.visibilityState === "visible") tick(); }, 180_000);
    return () => {
      alive = false;
      clearInterval(t);
      if (flushTimer) window.clearTimeout(flushTimer);
      if (notifyCh) supabase?.removeChannel(notifyCh);
    };
  }, [isOwner, badgeUid]);

  // Android share target (/studio-os?share=1&title=&text=&url=) and Gmail OAuth return (?gmail=status)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    let touched = false;
    if (params.get("share") || window.location.pathname.startsWith("/studio-os/share")) {
      const shared = [params.get("title"), params.get("text"), params.get("url")]
        .map((v) => (v || "").trim())
        .filter(Boolean)
        .filter((v, i, arr) => arr.indexOf(v) === i)
        .join("\n");
      if (shared) openQuickAdd(shared);
      touched = true;
    }
    const gmail = params.get("gmail");
    if (gmail) {
      try {
        sessionStorage.setItem("sos_gmail_result", JSON.stringify({ status: gmail, detail: params.get("detail") || "" }));
      } catch {
        /* ignore */
      }
      pushToast(gmail === "connected" ? "Gmail connected" : "Gmail connection didn't finish — details in Settings", gmail === "connected" ? "success" : "warn");
      setRoute("settings");
      touched = true;
    }
    if (touched) window.history.replaceState({}, "", "/studio-os");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const prism = theme === LAYOUT_THEME; // Signal Deck (it replaced Prism) also swaps the shell layout
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [prismRail, setPrismRail] = useStoredString("sos-prism-rail", "expanded", ["expanded", "compact"] as const);
  const railCompact = prism ? prismRail === "compact" : sidebarCollapsed;
  const [railMotion, setRailMotion] = useState<"opening" | "closing" | undefined>();
  const railTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(railTimer.current), []);
  const toggleRail = () => {
    if (!prism) { setSidebarCollapsed(v => !v); return; }
    const expanding = prismRail === "compact";
    window.clearTimeout(railTimer.current);
    setRailMotion(expanding ? "opening" : "closing");
    setPrismRail(expanding ? "expanded" : "compact");
    railTimer.current = window.setTimeout(() => setRailMotion(undefined), 210);
  };
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  useEffect(() => {
    if (!prism) return;
    const desktop = window.matchMedia("(min-width: 900px)");
    const reset = () => { if (desktop.matches) setMobileMenuOpen(false); };
    desktop.addEventListener("change", reset);
    return () => desktop.removeEventListener("change", reset);
  }, [prism]);
  // A data refresh can populate a selected project while the user is in a different tab.
  // That must not close Prism’s dock; only a visible route or project change should.
  const mobileMenuRoute = route === "project_detail" ? route + ":" + selectedProjectId : route;
  const mobileMenuProject = prism ? null : selectedProjectId;
  useEffect(() => setMobileMenuOpen(false), [mobileMenuRoute, mobileMenuProject]);

  // Sync native Android StatusBar theme with Studio OS darkMode
  useEffect(() => {
    import("@capacitor/status-bar")
      .then(({ StatusBar, Style }) => {
        StatusBar.setStyle({ style: darkMode ? Style.Dark : Style.Light }).catch(() => {});
        StatusBar.setBackgroundColor({ color: darkMode ? "#151518" : "#FFFFFF" }).catch(() => {});
      })
      .catch(() => {});
  }, [darkMode]);

  // Native Android hardware Back button navigation
  useEffect(() => {
    let removeListener: (() => void) | undefined;
    import("@capacitor/app")
      .then(({ App }) =>
        App.addListener("backButton", () => {
          if (mobileMenuOpen) {
            setMobileMenuOpen(false);
            return;
          }
          if (route === "project_detail") {
            setRoute("projects");
            return;
          }
          if (route !== "today") {
            setRoute("today");
            return;
          }
          App.minimizeApp().catch(() => {});
        })
      )
      .then((handle) => {
        removeListener = () => handle.remove();
      })
      .catch(() => {});

    return () => {
      removeListener?.();
    };
  }, [mobileMenuOpen, route, setRoute]);
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const gPrefixRef = useRef<number>(0);

  // Register PWA manifest + service worker when inside Studio OS
  useEffect(() => {
    const existingManifest = document.querySelector('link[rel="manifest"]');
    if (!existingManifest) {
      const link = document.createElement("link");
      link.rel = "manifest";
      link.href = "/studio-os-manifest.json";
      document.head.appendChild(link);
    }
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
    const handleInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };
    window.addEventListener("beforeinstallprompt", handleInstallPrompt);
    return () => window.removeEventListener("beforeinstallprompt", handleInstallPrompt);
  }, []);

  const handleInstallPWA = async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    setDeferredPrompt(null);
  };

  // Global Keyboard Shortcuts: N new task, / search, G T Today, G B Board, G P Projects, Cmd/Ctrl+K
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      // Cmd/Ctrl+K is the command palette (CommandPalette listens for it); N still opens Quick Add.
      if (inInput) return;
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        undoLast();
        return;
      }

      const key = e.key.toLowerCase();
      if (key === "n") {
        e.preventDefault();
        setQuickAddOpen(true);
        return;
      }
      if (key === "/") {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (key === "g") {
        gPrefixRef.current = Date.now();
        return;
      }
      if (Date.now() - gPrefixRef.current < 900) {
        if (key === "t") setRoute("today");
        else if (key === "b") setRoute("table");
        else if (key === "p") setRoute("projects");
        else if (key === "m") setRoute("mail");
        gPrefixRef.current = 0;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setQuickAddOpen, setRoute, undoLast]);

  const newInquiries = useNewInquiryCount();

  type NavItem = { id: StudioRoute; label: string; icon: React.ReactNode; badge?: string; urgent?: boolean; group: string; matches?: StudioRoute[] };
  const navItems: NavItem[] = [
    // My work — tasks and messages
    { group: "My work", id: "today", label: "Today", icon: <CalendarCheck2 className="w-[18px] h-[18px]" strokeWidth={1.75} />, badge: clientUnread > 0 ? String(clientUnread) : undefined, urgent: clientUnread > 0 },
    { group: "My work", id: "workspace", label: "Workspace", icon: <SparklesNav className="w-[18px] h-[18px]" strokeWidth={1.75} /> },
    { group: "My work", id: "table", label: "Tasks", matches: ["board", "table"], icon: <Kanban className="w-[18px] h-[18px]" strokeWidth={1.75} /> },
    { group: "My work", id: "mail", label: "Mail", icon: <Mail className="w-[18px] h-[18px]" strokeWidth={1.75} />, badge: mailCount > 0 ? String(mailCount) : undefined },
    { group: "My work", id: "drive", label: "Drive", icon: <HardDrive className="w-[18px] h-[18px]" strokeWidth={1.75} /> },
    // Productions — projects and clients
    { group: "Productions", id: "projects", label: "Projects", matches: ["projects", "pipeline", "timeline", "project_detail"], icon: <FolderKanban className="w-[18px] h-[18px]" strokeWidth={1.75} />, badge: projectsUnread > 99 ? "99+" : projectsUnread ? String(projectsUnread) : undefined, urgent: projectsUnread > 0 },
    { group: "Productions", id: "client_feedback", label: "Client feedback", icon: <MessageCircle className="w-[18px] h-[18px]" strokeWidth={1.75} />, badge: feedback.unreadCount > 99 ? "99+" : feedback.unreadCount ? String(feedback.unreadCount) : undefined, urgent: feedback.unreadCount > 0 },
    { group: "Productions", id: "inquiries", label: "Inquiries", icon: <Inbox className="w-[18px] h-[18px]" strokeWidth={1.75} />, badge: newInquiries > 0 ? String(newInquiries) : undefined, urgent: newInquiries > 0 },
    { group: "Productions", id: "clients", label: "Clients", icon: <Users className="w-[18px] h-[18px]" strokeWidth={1.75} /> },
    // Studio — big picture
    { group: "Studio", id: "overview", label: "Overview", icon: <LayoutDashboard className="w-[18px] h-[18px]" strokeWidth={1.75} /> },
    { group: "Studio", id: "weekly_review", label: "Weekly Review", icon: <ClipboardCheck className="w-[18px] h-[18px]" strokeWidth={1.75} />, badge: "Sun" },
    { group: "Studio", id: "invoices", label: "Invoices", icon: <FileText className="w-[18px] h-[18px]" strokeWidth={1.75} /> },
    { group: "Studio", id: "money", label: "Money", icon: <Wallet className="w-[18px] h-[18px]" strokeWidth={1.75} /> },
  ];

  const routeTitle = navItems.find((item) => item.id === route)?.label
    ?? route.replace(/_/g, " ").replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
  useEffect(() => {
    const previous = document.title;
    document.title = routeTitle + " | Studio OS";
    return () => { document.title = previous; };
  }, [routeTitle]);

  const OWNER_ONLY: StudioRoute[] = ["inbox", "mail", "drive", "money", "weekly_review", "clients", "client_feedback", "inquiries", "invoices"];
  const visibleNav = isOwner ? navItems : navItems.filter((n) => !OWNER_ONLY.includes(n.id));
  const navGroups = ["My work", "Productions", "Studio"]
    .map((g) => ({ group: g, items: visibleNav.filter((n) => n.group === g) }))
    .filter((g) => g.items.length);
  const pinnedProjects = projects.filter((p) => p.pinned);
  const selectRoute = (id: typeof route) => { setMobileMenuOpen(false); setRoute(id); };
  // AI activity feed → jump to what the AI touched.
  useEffect(() => {
    const go = (e: Event) => { const id = (e as CustomEvent).detail; if (typeof id === "string") selectRoute(id as typeof route); };
    const proj = (e: Event) => { const code = String((e as CustomEvent).detail || "").toUpperCase(); const p = projects.find((x: any) => String(x.code || "").toUpperCase() === code); if (p) openProject(p.id); };
    // AI remote control (studio_ui): type into search, open New task.
    const search = (e: Event) => {
      const el = searchRef.current; if (!el) return;
      const v = String((e as CustomEvent).detail || "");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, v);
      el.dispatchEvent(new Event("input", { bubbles: true })); el.focus();
    };
    const add = () => setQuickAddOpen(true);
    window.addEventListener("sos:route", go); window.addEventListener("sos:open-project-code", proj);
    window.addEventListener("sos:search", search); window.addEventListener("sos:quick-add", add);
    return () => {
      window.removeEventListener("sos:route", go); window.removeEventListener("sos:open-project-code", proj);
      window.removeEventListener("sos:search", search); window.removeEventListener("sos:quick-add", add);
    };
  }); // eslint-disable-line react-hooks/exhaustive-deps
  const prismGroups = navGroups.map(g => ({ group: g.group, items: g.items.map(item => ({ id: item.id, label: item.label, icon: item.icon, badge: item.badge, active: item.matches ? item.matches.includes(route) : route === item.id, run: () => selectRoute(item.id) })) }));
  const prismShortcuts = [
    { id: "today", label: "Today", icon: <CalendarCheck2 />, active: route === "today", run: () => selectRoute("today") },
    { id: "workspace", label: "Work", icon: <Kanban />, active: route === "workspace" || route === "board" || route === "table", run: () => selectRoute("workspace") },
    { id: "add", label: "Add", icon: <Plus />, run: () => setQuickAddOpen(true) },
    { id: "projects", label: "Projects", icon: <FolderKanban />, active: ["projects","project_detail","pipeline","timeline"].includes(route), run: () => selectRoute("projects") },
  ];

  return (
    <ThemeCtx.Provider value={{ dark: darkMode, aura, toggleDark: toggleDarkMode, toggleAura, theme, setTheme, fx, setFx, fxLevel, fxReason, allowPrism: true, density, setDensity, textSize, setTextSize, contrast, setContrast, surfaces, setSurfaces }}>
    <MotionConfig reducedMotion={prism ? "user" : "never"}>
    <div data-sos-theme={theme} data-sos-fx={fxLevel} data-sos-density={density} data-sos-text={textSize} data-sos-contrast={contrast} data-sos-surfaces={surfaces} data-prism-rail={prism ? prismRail : undefined} data-prism-rail-motion={prism ? railMotion : undefined} className={`studio-os-root ${darkMode ? "studio-os-dark" : ""} ${aura ? "studio-os-aura" : ""}`}>
      <a href="#sos-main-content" className="sos-skip-link" onClick={(event) => {
        event.preventDefault();
        document.getElementById("sos-main-content")?.focus();
      }}>Skip to main content</a>
      <AuraBackdrop on={aura && !prism} />
      {/* Full-width app shell: fixed sidebar + sticky top bar; only the content scrolls */}
      <div className="sos-panel sos-panel-full min-h-screen min-h-[100dvh] flex">
        {/* Desktop / Tablet Left Sidebar */}
        <aside
          className={`sos-shell-rail hidden md:flex flex-col justify-between border-r transition-all duration-200 shrink-0 md:fixed md:inset-y-0 md:left-0 md:z-40 md:h-[100dvh] ${
            railCompact ? "w-[76px]" : "w-[256px]"
          }`}
          style={{ borderColor: "var(--sos-border)", background: "var(--sos-surface)", paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)", paddingLeft: "env(safe-area-inset-left)" }}
        >
          <div className="p-4 space-y-6 overflow-y-auto flex-1 min-h-0 overscroll-contain">
            {/* Brand + Collapse */}
            <div className="flex items-center justify-between gap-2">
              {railCompact ? null : (
                <div className="min-w-0 flex-1">
                  <StudioLogo surface={!darkMode ? "light" : "dark"} height={22} />
                  <p className="text-[11px] mt-1 truncate" style={{ color: "var(--sos-text-3)" }}>
                    Studio OS
                  </p>
                </div>
              )}
              <button
                type="button"
                onClick={toggleRail}
                className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 hover:opacity-80"
                style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }}
                aria-label="Toggle sidebar" aria-expanded={!railCompact}
              >
                {railCompact ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
              </button>
            </div>

            {/* GENERAL nav */}
            <div className="space-y-1">
              {navGroups.map(({ group, items }) => (
              <div key={group} className="space-y-1 pb-2">
              {!railCompact && (
                <p className="px-3 pt-1 pb-1 text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--sos-text-3)" }}>
                  {group}
                </p>
              )}
              {items.map((item) => {
                const active = item.matches ? item.matches.includes(route) && !(route === "project_detail" && pinnedProjects.some((p) => p.id === selectedProjectId)) : route === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setRoute(item.id)}
                    title={railCompact ? item.label : undefined} aria-label={railCompact ? item.label : undefined}
                    className="relative w-full flex items-center justify-between gap-2.5 px-3 h-10 rounded-full text-[14px] font-medium transition-colors duration-200"
                    style={{
                      color: active ? "var(--sos-ink-text)" : "var(--sos-text-2)",
                    }}
                    aria-current={active ? "page" : undefined}
                  >
                    {active && <ActivePill layoutId="sos-sidebar-pill" style={{ background: "var(--sos-ink)" }} />}
                    <span className="relative z-[1] flex items-center gap-2.5 min-w-0">
                      {item.icon}
                      {(prism || !railCompact) && <span className="sos-shell-link-label truncate" aria-hidden={railCompact || undefined}>{item.label}</span>}
                    </span>
                    {!railCompact && (item.badge || ["today", "mail", "projects", "client_feedback", "inquiries"].includes(item.id)) && (
                      <span
                        className="relative z-[1] min-w-8 px-1.5 py-0.5 rounded-full text-[10px] font-semibold text-center shrink-0"
                        aria-hidden={!item.badge || undefined}
                        style={item.badge ? item.urgent ? { background: "#B42318", color: "#FFFFFF" } : { background: "var(--sos-surface-2)", color: "var(--sos-text-3)" } : { visibility: "hidden" }}
                      >
                        <WorkspaceCount value={item.badge ?? null} width="2ch" />
                      </span>
                    )}
                    {railCompact && item.urgent && <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#B42318] sos-pulse-badge" aria-hidden />}
                  </button>
                );
              })}
              </div>
              ))}
            </div>

            {/* MY WORKSPACE pinned projects */}
            <div className="space-y-1">
              <div className="flex items-center justify-between px-3 pb-1">
                {!railCompact && (
                  <p className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--sos-text-3)" }}>
                    Pinned projects
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => setNewProjectOpen(true)}
                  className="w-6 h-6 rounded-full flex items-center justify-center hover:opacity-80"
                  style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }}
                  aria-label="New project"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
              {pinnedProjects.map((p) => {
                const active = route === "project_detail" && selectedProjectId === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => openProject(p.id)}
                    title={railCompact ? p.title : undefined}
                    className="w-full flex items-center gap-2.5 px-3 h-9 rounded-full text-[13px] font-medium transition-colors"
                    style={{
                      background: active ? "var(--sos-violet-soft)" : "transparent",
                      color: active ? "var(--sos-primary)" : "var(--sos-text-2)",
                    }}
                  >
                    <span className="text-[15px] shrink-0">{p.emoji}</span>
                    {!railCompact && <span className="truncate flex-1 text-left">{p.title}</span>}
                    <FeedbackBadge compact count={feedback.unreadByProject[p.id]?.total} />
                  </button>
                );
              })}
            </div>
          </div>

        </aside>

        {/* Main Content Column — offset by the fixed sidebar; only this side scrolls */}
        <div className={`sos-shell-content flex-1 flex flex-col min-w-0 transition-[margin] duration-200 ${railCompact ? "md:ml-[76px]" : "md:ml-[256px]"}`}>
          {/* Top Bar */}
          <header
            className="sos-topbar sticky top-0 z-30 px-4 md:px-7 border-b flex items-center justify-between gap-3 shrink-0"
            style={{ borderColor: "var(--sos-border)", paddingTop: "env(safe-area-inset-top)" }}
          >
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="sos-shell-mobile-trigger md:hidden relative w-10 h-10 -ml-1 rounded-full flex items-center justify-center shrink-0"
              style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }}
              aria-label="Open menu"
              aria-expanded={mobileMenuOpen}
            >
              <Menu className="w-5 h-5" />
              {(clientUnread > 0 || mailCount > 0) && <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#B42318]" aria-hidden />}
            </button>
            {/* Search — grows on focus, live results dropdown */}
            <GlobalSearch inputRef={searchRef} screens={visibleNav.map((n) => ({ id: n.id, label: n.label, icon: n.icon, group: n.group }))} />

            {/* Right controls */}
            <div className="flex items-center gap-2.5">
              {prism && <div className="prism-header-appearance"><ThemeSwitch compact /></div>}
              {/* Team faces only when there's a team — a lone avatar just repeats the profile chip. */}
              <div className={`${members.filter((m) => m.is_active).length > 1 ? "hidden lg:flex" : "hidden"} items-center gap-2`}>
                <StackedAvatars
                  items={members.filter((m) => m.is_active).map((m) => ({ initials: m.initials, color: m.color, name: m.name }))}
                  size={30}
                />
              </div>

              {isOwner && <AiPresence />}
              {isOwner && <Suspense fallback={null}><AiCursorLayer /></Suspense>}
              {isOwner && (
                <button
                  type="button"
                  onClick={() => window.dispatchEvent(new Event("sos:copilot-toggle"))}
                  className="sos-pill-btn inline-flex items-center gap-1.5 px-3 md:px-4 h-9 text-[13px] font-semibold border"
                  style={{ borderColor: "var(--sos-border)", color: "var(--sos-text-1)", background: "var(--sos-surface)" }}
                  aria-label="Open Studio Copilot (Ctrl+J)"
                  title="Studio Copilot · ⌘/Ctrl+J"
                >
                  <span aria-hidden>✨</span>
                  <span className="sos-top-label hidden md:inline">Studio Copilot</span>
                  <kbd className="sos-top-label hidden lg:inline-block px-1.5 py-0.5 text-[10px] font-semibold rounded" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-3)" }}>⌘J</kbd>
                </button>
              )}

              <button
                type="button"
                onClick={() => setQuickAddOpen(true)}
                aria-label="New task"
                title="New task · N"
                className="hidden md:inline-flex sos-pill-btn items-center gap-1.5 px-4 h-9 text-[13px] font-semibold text-white"
                style={{ background: "var(--sos-primary-fill)" }}
              >
                <Plus className="w-4 h-4" /> <span className="sos-top-label-task">New Task</span>
              </button>

              <StudioBell />

              <AccountMenu name={meName} role={roleLabel} initials={meInitials} color={me?.color} email={userEmail}
                settingsActive={route === "settings"} onSettings={() => setRoute("settings")} onPublicSite={onNavigateHome} onSignOut={onLogout} />
            </div>
          </header>

          {/* Active Screen */}
          <main id="sos-main-content" tabIndex={-1} data-prism-view={prism ? route : undefined} className={`sos-shell-main flex-1 min-w-0 w-full pb-24 md:pb-8 ${route === "client_feedback" ? "p-3 md:p-6 xl:px-7" : "p-4 md:p-7 xl:px-10"}`}>
            <Suspense
              fallback={
                <div className="sos-route-skel space-y-5" aria-busy="true" aria-label="Loading">
                  <div className="space-y-2"><i className="sos-skel-bar" style={{ width: 140, height: 12 }} /><i className="sos-skel-bar" style={{ width: "min(360px,70%)", height: 30 }} /></div>
                  <div className="grid gap-4 md:grid-cols-3">{[0, 1, 2].map((i) => <i key={i} className="sos-skel-card" style={{ height: 120 }} />)}</div>
                  <i className="sos-skel-card" style={{ height: 260 }} />
                </div>
              }
            >
            <ScreenTransition id={route === "project_detail" ? `project-${selectedProjectId}` : route}>
            {route === "today" && <TodayScreen />}
            {route === "board" && <BoardScreen />}
            {route === "timeline" && <TimelineScreen />}
            {route === "table" && <TableScreen />}
            {route === "projects" && <ProjectsScreen />}
            {route === "pipeline" && <PipelineScreen />}
            {route === "project_detail" && <ProjectDetailScreen />}
            {route === "weekly_review" && <WeeklyReviewScreen />}
            {route === "clients" && <ClientsScreen />}
            {route === "client_feedback" && (isOwner ? <ClientFeedbackScreen entries={feedback.entries} projectOptions={projects.map(({id,title,code}) => ({id,title,code}))} clientOptions={clients.map(({id,name}) => ({id,name}))} serverQueryEnabled={supabaseSyncStatus === "synced"} feedRevision={feedback.entries[0]?.id} unreadCount={feedback.unreadCount} loading={feedback.loading} error={feedback.error} onRefresh={feedback.refresh} onOpen={feedback.open} onStatusChange={feedback.status} onBulkStatusChange={feedback.bulkStatus} onReadChange={feedback.read} hasOlder={feedback.hasOlder} loadingOlder={feedback.loadingOlder} onLoadOlder={feedback.loadOlder} /> : <TodayScreen />)}
            {route === "workspace" && <WorkspaceScreen />}
            {route === "invoices" && (isOwner ? <McpInvoicesEntry /> : <TodayScreen />)}
            {route === "inquiries" && (isOwner ? <InquiriesScreen /> : <TodayScreen />)}
            {route === "overview" && <OverviewScreen />}
            {route === "settings" && (
              <SettingsScreen onInstallPWA={handleInstallPWA} canInstallPWA={Boolean(deferredPrompt)} />
            )}
            {route === "inbox" && (isOwner ? <MailScreen /> : <TodayScreen />)}
            {route === "money" && (isOwner ? <MoneyScreen /> : <TodayScreen />)}
            {route === "mail" && (isOwner ? <MailScreen /> : <TodayScreen />)}
            {route === "drive" && (isOwner ? <DriveScreen /> : <TodayScreen />)}
            </ScreenTransition>
            </Suspense>
          </main>
        </div>
      </div>

      <CommandPalette
        nav={[...visibleNav.map((n) => ({ id: n.id, label: n.label, icon: n.icon })), { id: "settings" as StudioRoute, label: "Settings", icon: <Settings className="w-[18px] h-[18px]" strokeWidth={1.75} /> }]}
        actions={[
          { id: "new-task", label: "New task", hint: "Quick add", keys: "N", icon: <Plus className="w-4 h-4" />, run: () => setQuickAddOpen(true) },
          ...(isOwner ? [{ id: "new-project", label: "New project", icon: <FolderKanban className="w-4 h-4" />, run: () => setNewProjectOpen(true) }] : []),
          { id: "search", label: "Search everything", hint: "Projects, tasks, clients", keys: "/", icon: <Search className="w-4 h-4" />, run: () => setTimeout(() => searchRef.current?.focus(), 30) },
          { id: "copilot", label: "Open Studio Copilot", keys: "⌘J", icon: <SparklesNav className="w-4 h-4" />, run: () => window.dispatchEvent(new Event("sos:copilot-toggle")) },
          ...(theme !== "signal" ? [{ id: "dark", label: darkMode ? "Switch to light mode" : "Switch to dark mode", icon: <Palette className="w-4 h-4" />, run: () => themeChange(toggleDarkMode, document.querySelector(".studio-os-root")) }] : []),
          { id: "appearance", label: "Appearance settings", hint: "Theme, density, text size, contrast", icon: <Palette className="w-4 h-4" />, run: () => setRoute("settings") },
          { id: "undo", label: "Undo last change", keys: "⌘Z", icon: <Undo2 className="w-4 h-4" />, run: () => undoLast() },
        ]}
      />
      {isOwner && (
        <Suspense fallback={null}>
          <StudioCopilot />
        </Suspense>
      )}

      {/* Mobile Frosted Bottom Tab Bar (<768px) */}
      {prism && <PrismDock open={mobileMenuOpen} setOpen={setMobileMenuOpen} shortcuts={prismShortcuts} groups={[...prismGroups, { group: "Preferences", items: [{ id: "settings", label: "Settings", icon: <Settings />, active: route === "settings", run: () => selectRoute("settings") }, { id: "signout", label: "Sign out", icon: <LogOut />, run: onLogout }] }]} search={() => searchRef.current?.focus()} />}
      {!prism && <nav
        className="sos-mobile-dock md:hidden fixed bottom-0 left-0 right-0 z-40 px-3 pt-2 border-t flex items-center justify-around backdrop-blur-xl"
        style={{
          background: darkMode ? "rgba(21,21,24,0.92)" : "rgba(255,255,255,0.92)",
          borderColor: "var(--sos-border)",
          minHeight: "calc(72px + env(safe-area-inset-bottom))",
          paddingBottom: "calc(8px + env(safe-area-inset-bottom))",
          transform: "translateZ(0)",
          willChange: "transform",
        }}
      >
        <button
          type="button"
          onClick={() => setRoute("today")}
          className="flex flex-col items-center gap-0.5 text-[11px] font-medium"
          style={{ color: route === "today" ? "var(--sos-primary)" : "var(--sos-text-3)" }}
        >
          <span className="relative">
            <CalendarCheck2 className="w-5 h-5" />
            {clientUnread > 0 && <span className="absolute -top-1 -right-1.5 w-2.5 h-2.5 rounded-full bg-[#B42318] ring-2 ring-white sos-pulse-badge" aria-label={`${clientUnread} new client updates`} />}
          </span>
          Today
        </button>
        <button
          type="button"
          onClick={() => setRoute("table")}
          className="flex flex-col items-center gap-0.5 text-[11px] font-medium"
          style={{ color: route === "board" || route === "table" ? "var(--sos-primary)" : "var(--sos-text-3)" }}
        >
          <Kanban className="w-5 h-5" />
          Tasks
        </button>

        {/* Big Violet Quick Add Button */}
        <button
          type="button"
          onClick={() => setQuickAddOpen(true)}
          className="w-13 h-13 -mt-5 rounded-full flex items-center justify-center text-white shadow-lg"
          style={{ background: "var(--sos-primary-fill)" }}
          aria-label="Quick Add Task"
        >
          <Plus className="w-6 h-6" />
        </button>

        <button
          type="button"
          onClick={() => setRoute(isOwner ? "mail" : "table")}
          className="relative flex flex-col items-center gap-0.5 text-[11px] font-medium"
          style={{ color: route === "mail" || (!isOwner && route === "table") ? "var(--sos-primary)" : "var(--sos-text-3)" }}
        >
          {isOwner ? <Mail className="w-5 h-5" /> : <Table2 className="w-5 h-5" />}
          {isOwner ? "Mail" : "Table"}
          {isOwner && mailCount > 0 && (
            <span
              className="absolute -top-1 left-1/2 ml-1.5 min-w-[16px] h-4 px-1 rounded-full text-[9px] font-semibold flex items-center justify-center sos-tabular"
              style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }}
            >
              {mailCount}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setRoute("projects")}
          className="flex flex-col items-center gap-0.5 text-[11px] font-medium"
          style={{ color: ["projects", "pipeline", "timeline", "project_detail"].includes(route) ? "var(--sos-primary)" : "var(--sos-text-3)" }}
        >
          <span className="relative"><FolderKanban className="w-5 h-5" />{projectsUnread > 0 && <span title="New client feedback" className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-red-600" />}</span>
          Projects
        </button>
      </nav>}

      {/* Mobile slide-out menu */}
      <AnimatePresence>
        {mobileMenuOpen && !prism && (
          <motion.div
            key="mobile-menu"
            className="md:hidden fixed inset-0 z-[70]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
          >
            <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" onClick={() => setMobileMenuOpen(false)} />
            <motion.nav
              role="dialog"
              aria-modal="true"
              aria-label="Menu"
              className="sos-mobile-drawer absolute left-0 top-0 bottom-0 w-[84vw] max-w-[320px] flex flex-col shadow-2xl"
              style={{ background: "var(--sos-surface)", paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }}
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ type: "spring", damping: 34, stiffness: 360, mass: 0.9 }}
              drag="x"
              dragConstraints={{ left: 0, right: 0 }}
              dragElastic={{ left: 0.4, right: 0 }}
              onDragEnd={(_, info) => {
                if (info.offset.x < -70) setMobileMenuOpen(false);
              }}
            >
              <div className="flex items-center justify-between px-5 h-16 border-b shrink-0" style={{ borderColor: "var(--sos-border)" }}>
                <div className="min-w-0">
                  <StudioLogo surface={darkMode ? "dark" : "light"} height={20} />
                  <p className="text-[11px] mt-1 truncate" style={{ color: "var(--sos-text-3)" }}>Studio OS · {userEmail || "The Chanting Studio"}</p>
                </div>
                <button type="button" onClick={() => setMobileMenuOpen(false)} className="w-10 h-10 rounded-full flex items-center justify-center" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }} aria-label="Close menu">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
                {navGroups.map(({ group, items }) => (
                  <div key={group}>
                    <p className="px-3 mb-1.5 text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--sos-text-3)" }}>{group}</p>
                    <div className="space-y-0.5">
                      {items.map((item, i) => {
                        const active = item.matches ? item.matches.includes(route) : route === item.id;
                        return (
                          <motion.button
                            key={item.id}
                            type="button"
                            onClick={() => setRoute(item.id)}
                            initial={{ opacity: 0, x: -10 }}
                            animate={{ opacity: 1, x: 0 }}
                            transition={{ delay: 0.03 * i, duration: 0.2, ease: EASE }}
                            className="w-full flex items-center justify-between gap-2 px-3 h-12 rounded-[14px] text-[15px] font-medium"
                            style={{ background: active ? "var(--sos-ink)" : "transparent", color: active ? "var(--sos-ink-text)" : "var(--sos-text-1)" }}
                            aria-current={active ? "page" : undefined}
                          >
                            <span className="flex items-center gap-3">{item.icon}{item.label}</span>
                            {item.badge && (
                              <span
                                className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${item.urgent ? "sos-pulse-badge" : ""}`}
                                style={item.urgent ? { background: "#B42318", color: "#FFFFFF" } : { background: "var(--sos-surface-2)", color: "var(--sos-text-3)" }}
                              >
                                {item.badge}
                              </span>
                            )}
                          </motion.button>
                        );
                      })}
                    </div>
                  </div>
                ))}
                <div className="space-y-0.5 pt-1 border-t" style={{ borderColor: "var(--sos-border)" }}>
                  <button type="button" onClick={() => setRoute("settings")} className="w-full flex items-center gap-3 px-3 h-12 rounded-[14px] text-[15px] font-medium mt-2" style={{ background: route === "settings" ? "var(--sos-ink)" : "transparent", color: route === "settings" ? "var(--sos-ink-text)" : "var(--sos-text-1)" }}>
                    <Settings className="w-[18px] h-[18px]" strokeWidth={1.75} /> Settings
                  </button>
                  <MobileThemeRow />
                  <button type="button" onClick={onNavigateHome} className="w-full flex items-center gap-3 px-3 h-12 rounded-[14px] text-[15px] font-medium" style={{ color: "var(--sos-text-1)" }}>
                    <ArrowLeft className="w-[18px] h-[18px]" strokeWidth={1.75} /> Back to website
                  </button>
                </div>
              </div>
              <div className="p-3 border-t shrink-0" style={{ borderColor: "var(--sos-border)" }}>
                <button type="button" onClick={onLogout} className="w-full flex items-center justify-center gap-2 h-12 rounded-[14px] text-[15px] font-semibold" style={{ background: "var(--sos-danger-bg)", color: "var(--sos-danger-text)" }}>
                  <LogOut className="w-4 h-4" /> Sign out
                </button>
              </div>
            </motion.nav>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modals & Evening Shutdown Ritual */}
      <QuickAddModal />
      <UpdateBanner />
      <NewProjectModal />
      <EveningShutdownModal />
      <StudioClosedOverlay />

      {/* Calm Toasts */}
      <div className="fixed bottom-20 md:bottom-6 right-5 z-50 space-y-2 pointer-events-none">
        <AnimatePresence initial={false}>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              layout
              role="status"
              initial={{ opacity: 0, y: 14, x: 10 }}
              animate={{ opacity: 1, y: 0, x: 0 }}
              exit={{ opacity: 0, x: 16, transition: { duration: 0.16 } }}
              transition={{ duration: 0.22, ease: EASE }}
              className={`px-4 py-2.5 rounded-full text-[13px] font-medium shadow-lg flex items-center gap-3 ${t.action ? "pointer-events-auto" : ""}`}
              style={{ background: "var(--sos-ink)", color: "var(--sos-ink-text)" }}
            >
              <span>{t.message}</span>
              {t.action && (
                <button
                  type="button"
                  onClick={t.action.onClick}
                  className="-my-1 -mr-1.5 px-3 h-7 rounded-full text-[12px] font-bold inline-flex items-center gap-1"
                  style={{ background: "color-mix(in srgb, var(--sos-ink-text) 14%, transparent)", color: "var(--sos-ink-text)" }}
                  title="Undo (⌘/Ctrl+Z)"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> {t.action.label}
                </button>
              )}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
    </MotionConfig>
    </ThemeCtx.Provider>
  );
};

export default function StudioOSApp({ onNavigateHome }: { onNavigateHome: () => void }) {
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [emailInput, setEmailInput] = useState(() => localStorage.getItem("tcs_studio_os_email") || "studio@thechantingstudio.in");
  const [passwordInput, setPasswordInput] = useState("");
  const [authError, setAuthError] = useState("");
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  useEffect(() => {
    let active = true;
    // Owner by email, or any active studio_members row (team access, Phase 5).
    const resolve = async (email: string | null) => {
      if (!email || !supabase) return null;
      if (isOwnerEmail(email)) return email;
      const { data } = await supabase.rpc("studio_os_whoami");
      return (data as any)?.ok ? email : null;
    };
    const init = async () => {
      if (!isSupabaseConfigured || !supabase) {
        if (active) setCheckingAuth(false);
        return;
      }
      try {
        const { data } = await supabase.auth.getSession();
        const allowed = await resolve(data.session?.user?.email || null);
        if (active) setUserEmail(allowed);
        if (active && data.session && !allowed) setAuthError("This account isn't on the Studio OS team. Ask the studio owner for an invite.");
      } catch {
        // ignore
      } finally {
        if (active) setCheckingAuth(false);
      }
    };
    init();

    const sub = supabase?.auth?.onAuthStateChange((_event, session) => {
      resolve(session?.user?.email || null).then((allowed) => {
        if (active) setUserEmail(allowed);
      });
    });

    return () => {
      active = false;
      sub?.data?.subscription?.unsubscribe();
    };
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError("");
    const normalized = emailInput.trim().toLowerCase();

    if (!isSupabaseConfigured || !supabase) {
      setAuthError("Supabase Auth is not configured in this environment.");
      return;
    }

    setIsLoggingIn(true);
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: normalized,
        password: passwordInput,
      });
      if (error || !data?.user) {
        setAuthError(error?.message || "Invalid email or password.");
      } else {
        localStorage.setItem("tcs_studio_os_email", normalized);
        const email = data.user.email || normalized;
        let allowed = isOwnerEmail(email);
        if (!allowed) {
          const { data: who } = await supabase.rpc("studio_os_whoami");
          allowed = Boolean((who as any)?.ok);
        }
        if (allowed) setUserEmail(email);
        else {
          await supabase.auth.signOut().catch(() => {});
          setAuthError("This account isn't on the Studio OS team. Ask the studio owner for an invite.");
        }
      }
    } catch (err: any) {
      setAuthError(err?.message || "Sign-in failed.");
    } finally {
      setIsLoggingIn(false);
    }
  };

  const sendMagicLink = async () => {
    setAuthError("");
    const email = emailInput.trim().toLowerCase();
    if (!email || !supabase) return;
    setIsLoggingIn(true);
    const path = /^\/studio-os(\/|$)/.test(window.location.pathname) ? window.location.pathname : "/studio-os";
    const consent = path === "/studio-os/settings" ? getMcpConsentId(window.location.search) : null;
    const consentQuery = consent ? `?mcp_consent=${encodeURIComponent(consent)}` : path === "/studio-os/invoices" ? mcpInvoiceLoginQuery(window.location.search) : "";
    const { error } = await supabase.auth.signInWithOtp({
      email,
      // come back to the screen you were on (e.g. /studio-os/workspace) — Workspace then reopens your prompt and draft
      options: { emailRedirectTo: `${window.location.origin}${path}${consentQuery}`, shouldCreateUser: false },
    });
    setIsLoggingIn(false);
    setAuthError(error ? "Couldn't send a link — is this email on the team?" : "Check your inbox for a sign-in link.");
  };

  const handleLogout = async () => {
    try {
      localStorage.removeItem("tcs_studio_os_phase2_v1");
    } catch {
      /* ignore */
    }
    if (supabase) {
      await supabase.auth.signOut().catch(() => {});
    }
    setUserEmail(null);
  };

  if (checkingAuth) {
    return (
      <>
        <StudioOSLaunchLoader />
        <div className="studio-os-root flex items-center justify-center">
          <Loader2 className="w-7 h-7 animate-spin text-[var(--sos-primary)]" />
        </div>
      </>
    );
  }

  if (!userEmail) {
    return (
      <>
        <StudioOSLaunchLoader />
        <SignInShowcase variant="studio" themed onHome={onNavigateHome} startOpen={!!authError} form={
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-[12px] font-semibold mb-1.5" style={{ color: "var(--sos-text-2)" }}>
                Email
              </label>
              <input
                type="email"
                required
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="studio@thechantingstudio.in"
                className="w-full h-11 px-4 rounded-[14px] border text-[14px]"
                style={{ background: "var(--sos-surface-2)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" }}
              />
            </div>

            <div>
              <label className="block text-[12px] font-semibold mb-1.5" style={{ color: "var(--sos-text-2)" }}>
                Password
              </label>
              <input
                type="password"
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder="Enter your Supabase owner password"
                className="w-full h-11 px-4 rounded-[14px] border text-[14px]"
                style={{ background: "var(--sos-surface-2)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" }}
              />
            </div>

            {authError && (
              <p
                className={`text-[13px] px-3.5 py-2.5 rounded-[12px] ${
                  authError.startsWith("Check") ? "bg-[var(--sos-violet-soft)] text-[var(--sos-primary)]" : "bg-[#FDECEC] text-[#B42318]"
                }`}
              >
                {authError}
              </p>
            )}

            <button
              type="submit"
              disabled={isLoggingIn}
              className="sos-pill-btn w-full h-12 text-[15px] font-semibold text-white flex items-center justify-center gap-2 disabled:opacity-60"
              style={{ background: "var(--sos-primary-fill)" }}
            >
              {isLoggingIn && <Loader2 className="w-4 h-4 animate-spin" />}
              {isLoggingIn ? "Signing in..." : "Enter Studio OS"}
            </button>
            <button
              type="button"
              onClick={sendMagicLink}
              disabled={isLoggingIn}
              className="w-full h-11 text-[13px] font-medium rounded-full"
              style={{ color: "var(--sos-text-2)" }}
            >
              Team member? Email me a sign-in link
            </button>
          </form>
        } />
      </>
    );
  }

  return (
    <>
      <StudioOSLaunchLoader />
      <StudioOSProvider>
        <InboxProvider>
          <ClientPulseProvider>
            <ClientFeedbackProvider><StudioOSShell onNavigateHome={onNavigateHome} userEmail={userEmail} onLogout={handleLogout} /></ClientFeedbackProvider>
          </ClientPulseProvider>
        </InboxProvider>
      </StudioOSProvider>
    </>
  );
}

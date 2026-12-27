import {Handoffs} from "../review/Handoffs";
import {TransferReport} from "./TransferReport";
import { studioInvoiceToken } from "./invoiceDownload";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { UpdateBanner } from "../studio-os/components/UpdateBanner";
import { EpisodeTracker, currentEpisode, episodeStates } from "../review/EpisodeTracker";
import { NotificationBell, NotificationToast, usePortalNotifications, type PortalNotification } from "./PortalNotifications";
import { SegToggle } from "../review/SegToggle";
import { SignInShowcase } from "../studio-os/components/SignInShowcase";
import { StudioLogo } from "../brand/StudioLogo";
import { ThemeSwitch, useTheme } from "../studio-os/aura";
import { PortalAppearance } from "./PortalAppearance";
import { format, parseISO } from "date-fns";
import {
  ArrowLeft,
  ChevronRight,
  Clapperboard,
  CalendarDays,
  FolderOpen,
  Receipt,
  UserRound,
  Sparkles,
  Upload,
  X,
  ChevronDown,
  Crosshair,
  RotateCcw,
  Check,
  Clock,
  Download,
  FileText,
  Loader2,
  LogOut,
  Mail,
  MessageSquare,
  Play,
  Search,
  Plus,
  Trash2,
} from "lucide-react";
import { supabase, isSupabaseConfigured } from "./portalSupabase";
import { uploadResumable } from "./resumableUpload";
import { downloadZip } from "../review/zipDownload";
import { AccountTab, CalendarTab, PortalAssistant, PortalNav, StudioClock, useIsLarge, usePortalMessages, useStudioInfo, type PortalTab } from "./PortalExtras";
import { AnimatePresence, motion } from "motion/react";
import { ReviewMedia, type ReviewMediaHandle, type NoteRef, fmtTime, parseTime, noteLine, parseMedia } from "../review/ReviewMedia";
import { ChangesPanel, DeskFrame, DeskHead, OpenChanges, PortalWorkspace, useDesk } from "./PortalDesk";
import { SketchOverlay, VoiceNoteButton } from "./PortalReviewTools";
import { ProjectThumb, thumbCandidates, downloadHref, isStreamOnly } from "../review/ProjectThumb";
import { ActivityPanel, ApprovalHistoryCard, ProjectGantt, AssetLibrary, AttentionRequired, ChangeRequestsCard, MailInbox, ReviewStudio, SectionBar, useSectionBadges, type ProjectSection } from "./PortalProduction";
import "../studio-os/studio-os.css";
import "../studio-os/themes.css";
import "../studio-os/liquid-glass.css";
import "../studio-os/theme-fx.css";
import "../studio-os/cutroom.css";
import "../studio-os/prism.css";
import "../studio-os/signal.css";
import "../studio-os/cutting.css";
import "../studio-os/callboard.css";
import "./portal-appearance.css";
import { ThemedSelect } from "../components/ThemedSelect";
import { askConfirm, askPrompt, askAlert } from "../components/ConfirmDialog";

// ---------------------------------------------------------------------------
// Types (mirror the portal_* views — no internal fields exist on these)
// ---------------------------------------------------------------------------
interface PortalProject {
  id: string;
  code: string;
  title: string;
  type: string;
  status: string;
  hard_deadline: string | null;
  promised_date: string | null;
  forecast_date: string | null;
  health: "on_track" | "tight" | "at_risk" | "late";
  cover_image_url: string | null;
  emoji: string | null;
  review_link_url: string | null;
  current_stage: string | null;
  updated_at: string;
  closed_at: string | null;
}
interface PortalGate {
  id: string;
  project_id: string;
  order_index: number;
  name: string;
  needs_client_approval: boolean;
  status: "not_started" | "in_work" | "waiting_on_client" | "approved" | "revising" | "skipped";
  started_at: string | null;
  sent_for_approval_at: string | null;
  approved_at: string | null;
  revision_round: number;
  revisions_included: number;
  client_comment: string | null;
  due_date?: string | null;
  episode?: number | null;
}
interface PortalRevision {
  id: string;
  project_id: string;
  gate_id: string | null;
  title: string;
  round: number;
  status: string;
  completed_at: string | null;
  created_at: string;
}
interface PortalTask {
  id: string;
  project_id: string;
  title: string;
  status: string;
  due_date: string | null;
  completed_at: string | null;
  responsibility?: string;
  description?: string | null;
}
interface PortalDeliverable {
  id: string;
  project_id: string;
  gate_id: string | null;
  title: string;
  url: string;
  version: string | null;
  created_at: string;
  is_final: boolean;
  download_url: string | null;
  client_summary?: string | null;
}
interface PortalInvoice {
  id: string;
  project_id: string;
  invoice_no: string | null;
  amount: number;
  currency: string;
  tds_amount: number | null;
  status: string;
  sent_at: string | null;
  due_at: string | null;
  received_at: string | null;
  file_url: string | null;
  paid_amount?: number | null;
}

const fmtDate = (d?: string | null) => {
  if (!d) return null;
  try {
    return format(parseISO(d), "d MMM yyyy");
  } catch {
    return null;
  }
};
const money = (amount: number, currency: string) => {
  try {
    return new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(amount);
  } catch {
    return `${currency} ${amount}`;
  }
};
/** Delivery date shown to clients: only the studio's planned date (the internal projection stays private). */
const milestoneDate = (p: PortalProject) => p.promised_date || p.hard_deadline || null;
/** True when the studio's internal forecast suggests the planned date could slip (no date is revealed). */
const plannedMoved = (p: PortalProject) => Boolean(p.promised_date) && (p.health === "late" || p.health === "at_risk");

type PortalFilter = "all" | "in_progress" | "awaiting" | "delivered" | "closed" | "proposal" | "paused";
const FILTERS: Array<{ id: PortalFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "in_progress", label: "In progress" },
  { id: "awaiting", label: "Awaiting your approval" },
  { id: "delivered", label: "Delivered" },
  { id: "closed", label: "Completed & closed" },
  { id: "proposal", label: "Proposals" },
  { id: "paused", label: "Paused" },
];
/** Which bucket a project belongs to (one each, most specific first). */
function projectBucket(p: PortalProject, gates: PortalGate[]): Exclude<PortalFilter, "all"> {
  if (p.closed_at) return "closed";
  if (p.status === "delivered" || p.status === "paid") return "delivered";
  if (gates.some((g) => g.status === "waiting_on_client")) return "awaiting";
  if (p.status === "lead" || p.status === "quoted") return "proposal";
  if (p.status === "on_hold" || p.status === "parked") return "paused";
  return "in_progress";
}
/** Share of visible stages approved (closed/delivered = 100%). */
function projectProgress(p: PortalProject, gates: PortalGate[]): number {
  if (p.closed_at || p.status === "delivered" || p.status === "paid") return 100;
  if (!gates.length) return 0;
  const done = gates.filter((g) => g.status === "approved" || g.status === "skipped").length;
  return Math.round((done / gates.length) * 100);
}

const ProgressBar: React.FC<{ value: number; label?: string }> = ({ value, label }) => (
  <div>
    <div className="flex items-center justify-between text-[11px] mb-1 sos-tabular" style={{ color: "var(--sos-text-3)" }}>
      <span>{label || "Progress"}</span>
      <span className="font-semibold" style={{ color: value === 100 ? "var(--sos-ok-text)" : "var(--sos-text-2)" }}>{value}%</span>
    </div>
    <div className="sos-bar h-2 w-full" role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
      <span className={value === 100 ? "done" : ""} style={{ width: `${value}%` }} />
    </div>
  </div>
);

const HEALTH: Record<PortalProject["health"], { label: string; bg: string; text: string }> = {
  on_track: { label: "On track", bg: "var(--sos-ok-bg)", text: "var(--sos-ok-text)" },
  tight: { label: "On track", bg: "var(--sos-ok-bg)", text: "var(--sos-ok-text)" },
  at_risk: { label: "On track", bg: "var(--sos-ok-bg)", text: "var(--sos-ok-text)" },
  late: { label: "Timeline tight", bg: "#FFF8E1", text: "#8A5A00" },
};
const TYPE_LABEL: Record<string, string> = {
  ad_film: "Ad film",
  explainer: "Explainer",
  music_video: "Music video",
  series: "Series",
  trailer: "Trailer",
  reel: "Reel",
  own_film: "Film",
  internal: "Project",
};

const Pill: React.FC<{ bg: string; text: string; children: React.ReactNode }> = ({ bg, text, children }) => (
  <span className="inline-flex items-center px-3 py-1 rounded-full text-[12px] font-semibold whitespace-nowrap" style={{ background: bg, color: text }}>
    {children}
  </span>
);

const Brand: React.FC<{ onSignOut?: () => void; who?: string; extra?: React.ReactNode }> = ({ onSignOut, who, extra }) => (
  <header className="flex items-center justify-between gap-3 py-5">
    <div className="min-w-0">
      <StudioLogo surface={useTheme().dark ? "dark" : "light"} height={24} />
      <p className="text-[12px] mt-1" style={{ color: "var(--sos-text-3)" }}>
        Client portal
      </p>
    </div>
      <div className="flex shrink-0 items-center gap-1 sm:gap-2">
        {who && (
          <span className="hidden sm:inline text-[12px]" style={{ color: "var(--sos-text-3)" }}>
            {who}
          </span>
        )}
        <ThemeSwitch compact size="md" />
        {extra}
        {onSignOut && <button
          type="button"
          onClick={onSignOut}
          className="sos-pill-btn h-9 px-3.5 text-[13px] font-medium border inline-flex items-center gap-1.5"
          style={{ borderColor: "var(--sos-border)", color: "var(--sos-text-2)", background: "var(--sos-surface)" }}
        >
          <LogOut className="w-4 h-4" /> <span className="hidden sm:inline">Sign out</span>
          <span className="sr-only sm:hidden">Sign out</span>
        </button>}
      </div>
  </header>
);

const Footer = () => (
  <footer className="py-10 text-center space-y-1">
    <p className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>
      Delivery dates move day-for-day with approval time.
    </p>
    <p className="text-[11px]" style={{ color: "var(--sos-text-3)" }}>
      Questions? Write to the studio at studio@thechantingstudio.in
    </p>
  </footer>
);

// ---------------------------------------------------------------------------
// Login: Client ID (or email) + password, or an emailed sign-in link
// ---------------------------------------------------------------------------
const fieldCls = "w-full h-12 px-4 rounded-[14px] border text-[15px]";
const fieldStyle: React.CSSProperties = { background: "var(--sos-surface-2)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" };
const ErrorNote: React.FC<{ text: string }> = ({ text }) => (
  <p className="text-[13px] px-3.5 py-2.5 rounded-[12px]" style={{ background: "var(--sos-danger-bg)", color: "var(--sos-danger-text)" }} role="alert">
    {text}
  </p>
);

const PortalLogin: React.FC = () => {
  const [mode, setMode] = useState<"password" | "link">("password");
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "sent" | "error">("idle");
  const [message, setMessage] = useState("");

  const signIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setState("busy");
    try {
      const res = await fetch("/api/portal/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ login: login.trim(), password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || "Couldn't sign in.");
      const { error } = await supabase!.auth.setSession({ access_token: data.access_token, refresh_token: data.refresh_token });
      if (error) throw new Error(error.message);
      setState("idle");
    } catch (err: any) {
      setMessage(err?.message || "Couldn't sign in.");
      setState("error");
    }
  };

  const sendLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setState("busy");
    try {
      const res = await fetch("/api/portal/request-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || "Could not send the link.");
      setMessage(data.message);
      setState("sent");
    } catch (err: any) {
      setMessage(err?.message || "Could not send the link.");
      setState("error");
    }
  };

  const switchTo = (m: "password" | "link") => {
    setMode(m);
    setState("idle");
    setMessage("");
  };

  const { dark } = useTheme();
  const form = (
      <div className="space-y-6">
        {mode === "password" ? (
          <form onSubmit={signIn} className="space-y-4">
            <label className="block">
              <span className="block text-[12px] font-semibold mb-1.5" style={{ color: "var(--sos-text-2)" }}>
                Client ID or email
              </span>
              <input
                required
                autoComplete="username"
                autoCapitalize="characters"
                value={login}
                onChange={(e) => setLogin(e.target.value)}
                placeholder="TCS-XXXXXX"
                className={fieldCls}
                style={fieldStyle}
              />
            </label>
            <label className="block">
              <span className="block text-[12px] font-semibold mb-1.5" style={{ color: "var(--sos-text-2)" }}>
                Password
              </span>
              <input required type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={fieldCls} style={fieldStyle} />
            </label>
            {state === "error" && <ErrorNote text={message} />}
            <button
              type="submit"
              disabled={state === "busy"}
              className="sos-pill-btn w-full h-12 text-[15px] font-semibold text-white flex items-center justify-center gap-2 disabled:opacity-60"
              style={{ background: "var(--sos-primary-fill)" }}
            >
              {state === "busy" && <Loader2 className="w-4 h-4 animate-spin" />} Sign in
            </button>
            <div className="flex items-center justify-between text-[12px]">
              <button type="button" onClick={() => switchTo("link")} className="font-medium" style={{ color: "var(--sos-primary)" }}>
                Email me a sign-in link instead
              </button>
              <span style={{ color: "var(--sos-text-3)" }}>Forgot it? Ask the studio.</span>
            </div>
          </form>
        ) : state === "sent" ? (
          <div className="space-y-4">
            <div className="p-4 rounded-[18px] flex gap-3" style={{ background: "var(--sos-violet-soft)" }}>
              <Mail className="w-5 h-5 shrink-0 mt-0.5" style={{ color: "var(--sos-primary)" }} />
              <div>
                <p className="text-[14px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
                  Check your inbox
                </p>
                <p className="text-[13px]" style={{ color: "var(--sos-text-2)" }}>
                  {message} The link signs you in on this device.
                </p>
              </div>
            </div>
            <button type="button" onClick={() => switchTo("password")} className="text-[12px] font-medium" style={{ color: "var(--sos-primary)" }}>
              Sign in with Client ID instead
            </button>
          </div>
        ) : (
          <form onSubmit={sendLink} className="space-y-4">
            <label className="block">
              <span className="block text-[12px] font-semibold mb-1.5" style={{ color: "var(--sos-text-2)" }}>
                Work email
              </span>
              <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" className={fieldCls} style={fieldStyle} />
            </label>
            {state === "error" && <ErrorNote text={message} />}
            <button
              type="submit"
              disabled={state === "busy"}
              className="sos-pill-btn w-full h-12 text-[15px] font-semibold text-white flex items-center justify-center gap-2 disabled:opacity-60"
              style={{ background: "var(--sos-primary-fill)" }}
            >
              {state === "busy" && <Loader2 className="w-4 h-4 animate-spin" />} Email me a sign-in link
            </button>
            <button type="button" onClick={() => switchTo("password")} className="text-[12px] font-medium" style={{ color: "var(--sos-primary)" }}>
              Sign in with Client ID and password
            </button>
          </form>
        )}
      </div>
  );
  return <SignInShowcase variant="portal" dark={dark} form={form} startOpen={state === "error" || state === "sent"} onHome={() => { window.location.href = "/"; }} />;
};

// ---------------------------------------------------------------------------
// First sign-in: choose your own password
// ---------------------------------------------------------------------------
const SetPassword: React.FC<{ loginId?: string; name?: string; onDone: () => void; onSignOut: () => void }> = ({ loginId, name, onDone, onSignOut }) => {
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pw.length < 8) return setError("Use at least 8 characters.");
    if (pw !== pw2) return setError("The two passwords don't match.");
    setBusy(true);
    setError("");
    const { error: err } = await supabase!.auth.updateUser({ password: pw });
    if (err) {
      setBusy(false);
      return setError(/different/i.test(err.message) ? "Choose a password different from the temporary one." : err.message);
    }
    await supabase!.rpc("portal_password_was_set");
    setBusy(false);
    onDone();
  };

  return (
    <div className="max-w-md mx-auto px-4">
      <Brand onSignOut={onSignOut} />
      <form onSubmit={submit} className="sos-card p-7 md:p-8 space-y-5 mt-6">
        <div>
          <h1 className="sos-display text-[26px] font-semibold tracking-[-0.02em]" style={{ color: "var(--sos-text-1)" }}>
            {name ? `Welcome, ${name.split(" ")[0]}` : "Welcome"}
          </h1>
          <p className="text-[14px] mt-1" style={{ color: "var(--sos-text-2)" }}>
            Choose your own password to finish setting up your account.
          </p>
        </div>
        {loginId && (
          <div className="p-3.5 rounded-[14px]" style={{ background: "var(--sos-surface-2)" }}>
            <p className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: "var(--sos-text-3)" }}>Your Client ID</p>
            <p className="text-[17px] font-semibold" style={{ color: "var(--sos-text-1)", fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" }}>{loginId}</p>
          </div>
        )}
        <input type="text" name="username" autoComplete="username" value={loginId || ""} readOnly hidden />
        <label className="block">
          <span className="block text-[12px] font-semibold mb-1.5" style={{ color: "var(--sos-text-2)" }}>New password</span>
          <input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} className={fieldCls} style={fieldStyle} />
        </label>
        <label className="block">
          <span className="block text-[12px] font-semibold mb-1.5" style={{ color: "var(--sos-text-2)" }}>Repeat password</span>
          <input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} className={fieldCls} style={fieldStyle} />
        </label>
        {error && <ErrorNote text={error} />}
        <button type="submit" disabled={busy} className="sos-pill-btn w-full h-12 text-[15px] font-semibold text-white flex items-center justify-center gap-2 disabled:opacity-60" style={{ background: "var(--sos-primary-fill)" }}>
          {busy && <Loader2 className="w-4 h-4 animate-spin" />} Save password
        </button>
      </form>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Project list
// ---------------------------------------------------------------------------
function portalBadge(project: PortalProject, gates: PortalGate[]): { label: string; bg: string; fg: string } {
  if (project.closed_at) return { label: "✓ Completed & closed", bg: "#1F7A52", fg: "#FFFFFF" };
  if (project.status === "delivered" || project.status === "paid") return { label: "✓ Delivered", bg: "#1F7A52", fg: "#FFFFFF" };
  if (gates.some((g) => g.status === "waiting_on_client")) return { label: "Awaiting your approval", bg: "#FFFFFF", fg: "var(--sos-warn-text)" };
  if (gates.some((g) => g.status === "revising")) return { label: "Revising your notes", bg: "var(--sos-brand)", fg: "#FFFFFF" };
  if (project.status === "on_hold") return { label: "On hold", bg: "var(--sos-warn-text)", fg: "#FFFFFF" };
  if (project.status === "quoted" || project.status === "lead") return { label: "Proposal", bg: "#2563EB", fg: "#FFFFFF" };
  if (project.status === "parked") return { label: "Paused", bg: "var(--sos-warn-text)", fg: "#FFFFFF" };
  return { label: "In progress", bg: "rgba(15,17,21,0.72)", fg: "#FFFFFF" };
}

/** The client's own change requests, grouped by stage and round, with a live status for each. */
const RevisionTracker: React.FC<{ gates: PortalGate[]; revisions: PortalRevision[] }> = ({ gates, revisions }) => {
  const [showOld, setShowOld] = useState(false);
  const [openKeys, setOpenKeys] = useState<Set<string> | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  if (!revisions.length) return null;
  const groups = new Map<string, PortalRevision[]>();
  for (const r of revisions) {
    const k = `${r.gate_id || "general"}|${r.round}`;
    (groups.get(k) || groups.set(k, []).get(k)!).push(r);
  }
  const ordered = [...groups.entries()].sort((a, b) => (b[1][0].created_at > a[1][0].created_at ? 1 : -1));
  const latestPerGate = new Set<string>();
  const visible = ordered.filter(([k]) => {
    const gate = k.split("|")[0];
    if (latestPerGate.has(gate)) return showOld;
    latestPerGate.add(gate);
    return true;
  });
  const statusOf = (r: PortalRevision, approved: boolean) =>
    approved ? { label: "Approved", bg: "var(--sos-ok-bg)", fg: "var(--sos-ok-text)", icon: "✓" } : r.status === "done" ? { label: "Addressed", bg: "var(--sos-ok-bg)", fg: "var(--sos-ok-text)", icon: "✓" } : ["in_progress", "in_review", "revising"].includes(r.status) ? { label: "In progress", bg: "var(--sos-info-bg)", fg: "var(--sos-info-text)", icon: "●" } : { label: "Received", bg: "var(--sos-surface-2)", fg: "var(--sos-text-2)", icon: "○" };
  return (
    <div className="sos-card sos-aurora sos-aurora-glow overflow-hidden p-5 md:p-6 space-y-4">
      <span className="sos-orb" style={{ width: 200, height: 200, top: -90, right: -60, background: "radial-gradient(circle, color-mix(in srgb, var(--sos-primary-fill) 30%, transparent), transparent 70%)" }} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="sos-display text-[18px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Your requested changes</h2>
          <p className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>Each note you sent, and where it stands with the studio — updated live.</p>
        </div>
        {ordered.length > visible.length || showOld ? (
          <button type="button" onClick={() => setShowOld((v) => !v)} className="text-[12px] font-semibold" style={{ color: "var(--sos-primary)" }}>
            {showOld ? "Latest rounds only" : "Show earlier rounds"}
          </button>
        ) : null}
      </div>
      {visible.map(([k, list], gi) => {
        const gate = gates.find((g) => g.id === k.split("|")[0]);
        const approved = gate?.status === "approved";
        const done = list.filter((r) => approved || r.status === "done").length;
        const pct = Math.round((done / list.length) * 100);
        // Open by default: the first two groups that still have open items.
        const isOpen = openKeys ? openKeys.has(k) : gi < 2 && pct < 100;
        const toggle = () => {
          const next = new Set(openKeys ?? visible.filter(([kk], ii) => ii < 2).map(([kk]) => kk));
          next.has(k) ? next.delete(k) : next.add(k);
          setOpenKeys(next);
        };
        const many = list.length > 4 && !expanded.has(k);
        const items = many ? list.slice(0, 4) : list;
        return (
          <div key={k} className="space-y-2">
            <button type="button" onClick={toggle} className="w-full flex items-center gap-3 text-left" aria-expanded={isOpen}>
              <p className="text-[13px] font-semibold shrink-0" style={{ color: "var(--sos-text-1)" }}>
                {gate?.name || "General"} <span style={{ color: "var(--sos-text-3)" }}>· round {list[0].round}</span>
              </p>
              <div className="sos-bar h-1.5 flex-1">
                <span className={pct === 100 ? "done" : ""} style={{ width: `${pct}%` }} />
              </div>
              <span className="text-[12px] font-semibold sos-tabular shrink-0" style={{ color: pct === 100 ? "var(--sos-ok-text)" : "var(--sos-text-2)" }}>
                {approved ? (gate?.needs_client_approval ? "Approved" : "Completed") : `${done}/${list.length} addressed`}
              </span>
              <ChevronDown className={`w-4 h-4 shrink-0 transition-transform ${isOpen ? "rotate-180" : ""}`} style={{ color: "var(--sos-text-3)" }} />
            </button>
            {isOpen && (
            <ul className="space-y-1.5 sos-rows">
              {items.map((r, i) => {
                const st = statusOf(r, approved);
                return (
                  <li key={r.id} className="flex items-start gap-3 px-3.5 py-2.5 rounded-[14px]" style={{ background: "var(--sos-surface-2)", ["--i" as any]: i }}>
                    <span className="w-5 h-5 mt-0.5 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0" style={{ background: st.bg === "var(--sos-surface-2)" ? "var(--sos-surface)" : st.bg, color: st.fg }}>{st.icon}</span>
                    <span className="flex-1 min-w-0 text-[14px] leading-snug" style={{ color: "var(--sos-text-1)" }}>{r.title}</span>
                    <span className="shrink-0 px-2.5 py-1 rounded-full text-[11px] font-bold" style={{ background: st.bg === "var(--sos-surface-2)" ? "var(--sos-surface)" : st.bg, color: st.fg }}>{st.label}</span>
                  </li>
                );
              })}
              {many && (
                <li>
                  <button type="button" onClick={() => setExpanded(new Set([...expanded, k]))} className="text-[12px] font-semibold px-1" style={{ color: "var(--sos-primary)" }}>
                    Show {list.length - 4} more
                  </button>
                </li>
              )}
            </ul>
            )}
          </div>
        );
      })}
    </div>
  );
};

/** Delivery date, highlighted, with a plain-language note on how reviews affect it. */
const DeliveryPanel: React.FC<{ project: PortalProject; gates: PortalGate[]; done: boolean }> = ({ project, gates, done }) => {
  const h = HEALTH[project.health] || HEALTH.on_track;
  const date = done ? project.closed_at || null : milestoneDate(project);
  const waiting = gates.find((g) => g.status === "waiting_on_client");
  const waitDays = waiting?.sent_for_approval_at ? Math.max(0, Math.floor((Date.now() - new Date(waiting.sent_for_approval_at).getTime()) / 86_400_000)) : 0;
  let note = "";
  if (done) note = project.closed_at ? "Thank you — all final files are in Deliverables." : "Delivered by the studio.";
  else if (waiting) note = waitDays >= 2 ? `${waiting.name} has been with you for ${waitDays} days. The delivery date moves about a day for each extra day of review — approving soon keeps it on track.` : `${waiting.name} is ready for your review. Quick feedback keeps the delivery date on track.`;
  else if (plannedMoved(project)) note = "Review times shape the schedule. If upcoming reviews take longer than planned, this date may move a little later — we'll always confirm any change with you first.";
  else if (date) note = "On schedule. The date updates automatically as each stage is approved.";
  else note = "The studio will confirm the delivery date shortly.";
  const tone = done ? { bg: "var(--sos-ok-bg)", fg: "var(--sos-ok-text)", orb: "rgba(34,197,94,0.45)", cls: "sos-aurora-green" } : waiting && waitDays >= 2 ? { bg: "var(--sos-warn-bg)", fg: "var(--sos-warn-text)", orb: "rgba(245,158,11,0.45)", cls: "sos-aurora-amber" } : { bg: "var(--sos-violet-soft)", fg: "var(--sos-primary)", orb: "color-mix(in srgb, var(--sos-primary-fill) 50%, transparent)", cls: "" };
  return (
    <div className={`sos-aurora ${tone.cls} relative overflow-hidden p-5 md:p-6 flex flex-col justify-center gap-2 border-t md:border-t-0 md:border-l md:rounded-r-[inherit]`} style={{ background: tone.bg, borderColor: "var(--sos-border)" }}>
      <span className="sos-orb" style={{ width: 200, height: 200, top: -80, right: -70, background: `radial-gradient(circle, ${tone.orb}, transparent 70%)` }} />
      <span className="sos-orb" style={{ width: 140, height: 140, bottom: -70, left: -30, background: `radial-gradient(circle, ${tone.orb}, transparent 70%)`, animationDelay: "-5s", opacity: 0.35 }} />
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-bold uppercase tracking-wider inline-flex items-center gap-1.5" style={{ color: tone.fg }}>
          {!done && <span className="sos-live-dot" />}
          {done ? (project.closed_at ? "Completed" : "Delivered") : "Expected delivery"}
        </span>
        {!done && <Pill bg={h.bg} text={h.text}>{h.label}</Pill>}
      </div>
      <p key={date || "tbc"} className="sos-display sos-pop sos-gradient-text text-[36px] font-semibold leading-none sos-tabular">
        {date ? format(parseISO(date), "d MMM") : done ? "✓ Done" : "TBC"}
      </p>
      {date && <p className="text-[13px] font-medium" style={{ color: "var(--sos-text-2)" }}>{format(parseISO(date), "EEEE, yyyy")}</p>}
      <p className="text-[12px] leading-snug" style={{ color: "var(--sos-text-2)" }}>{note}</p>
    </div>
  );
};

/** Soft status pill for list rows (solid pills stay on thumbnails). */
function softBadge(project: PortalProject, gates: PortalGate[]): { label: string; bg: string; fg: string; dot?: boolean } {
  if (project.closed_at) return { label: "Completed", bg: "var(--sos-ok-bg)", fg: "var(--sos-ok-text)" };
  if (project.status === "delivered" || project.status === "paid") return { label: "Delivered", bg: "var(--sos-ok-bg)", fg: "var(--sos-ok-text)" };
  if (gates.some((g) => g.status === "waiting_on_client")) return { label: "Needs your review", bg: "var(--sos-warn-bg)", fg: "var(--sos-warn-text)", dot: true };
  if (gates.some((g) => g.status === "revising")) return { label: "Revising your notes", bg: "#FDF2F8", fg: "#BE185D", dot: true };
  if (project.status === "on_hold" || project.status === "parked") return { label: "Paused", bg: "var(--sos-surface-2)", fg: "var(--sos-text-2)" };
  if (project.status === "quoted" || project.status === "lead") return { label: "Proposal", bg: "var(--sos-info-bg)", fg: "var(--sos-info-text)" };
  return { label: "In production", bg: "var(--sos-violet-soft)", fg: "var(--sos-primary)", dot: true };
}

const ProjectRow: React.FC<{ project: PortalProject; gates: PortalGate[]; onOpen: () => void; index?: number }> = ({ project, gates, onOpen, index = 0 }) => {
  const done = Boolean(project.closed_at) || project.status === "delivered" || project.status === "paid";
  const badge = portalBadge(project, gates);
  const badgeBg = badge.bg === "#FFFFFF" ? "var(--sos-warn-bg)" : badge.bg;
  const date = done ? project.closed_at || null : milestoneDate(project);
  const eps = gates.some((g) => g.episode) ? episodeStates(gates as any) : [];
  const epDone = eps.filter((e) => e.state === "done").length;
  const nextStep = done
    ? project.closed_at ? "Completed" : "Delivered"
    : project.current_stage?.replace(/^Ep \d+ · /, "") || "Getting started";
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => e.key === "Enter" && onOpen()}
      style={{ ["--i" as any]: Math.min(index, 14) }}
      className="sos-row group w-full text-left px-5 py-4 flex flex-wrap items-center gap-x-6 gap-y-1 cursor-pointer"
    >
      <span className="w-[120px] font-semibold sos-tabular text-[14px]" style={{ color: "var(--sos-text-1)" }}>
        {project.code}
      </span>
      <span className="flex-1 min-w-[180px]">
        <span className="block text-[14px] font-semibold truncate" style={{ color: "var(--sos-text-1)" }}>
          {project.title}
        </span>
        <span className="block text-[13px] truncate" style={{ color: "var(--sos-text-3)" }}>
          {badge.label}{eps.length ? ` · ${epDone}/${eps.length} episodes` : ""} · {nextStep}
        </span>
      </span>
      <span className="text-[13px] w-[110px] sos-tabular" style={{ color: "var(--sos-text-2)" }}>
        {date ? fmtDate(date) : "—"}
      </span>
      <span className="w-[160px] text-right">
        <span
          className="inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap"
          style={{ background: badgeBg, color: badge.fg }}
        >
          {badge.label}
        </span>
      </span>
    </div>
  );
};

/** List view grouped by what matters to the client. */
const ProjectList: React.FC<{ projects: PortalProject[]; gates: PortalGate[]; onOpen: (id: string) => void }> = ({ projects, gates, onOpen }) => {
  const groups: Array<{ key: string; title: string; test: (p: PortalProject, g: PortalGate[]) => boolean }> = [
    { key: "review", title: "Needs your review", test: (p, g) => !p.closed_at && g.some((x) => x.status === "waiting_on_client") },
    { key: "active", title: "In production", test: (p) => !p.closed_at && ["active", "lead", "quoted"].includes(p.status) },
    { key: "paused", title: "Paused", test: (p) => !p.closed_at && ["on_hold", "parked"].includes(p.status) },
    { key: "done", title: "Delivered & completed", test: () => true },
  ];
  const used = new Set<string>();
  let idx = 0;
  return (
    <div className="space-y-6">
      {groups.map((grp) => {
        const list = projects.filter((p) => !used.has(p.id) && grp.test(p, gates.filter((g) => g.project_id === p.id)));
        list.forEach((p) => used.add(p.id));
        if (!list.length) return null;
        return (
          <section key={grp.key} className="space-y-2.5">
            <h3 className="flex items-center gap-2 px-1 text-[12px] lg:text-[13px] font-bold uppercase tracking-wider" style={{ color: grp.key === "review" ? "var(--sos-warn-text)" : "var(--sos-text-3)" }}>
              {grp.title}
              <span className="min-w-[20px] h-5 px-1.5 rounded-full text-[11px] flex items-center justify-center" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }}>{list.length}</span>
            </h3>
            <div className="sos-card overflow-hidden">
              <div className="divide-y sos-rows" style={{ borderColor: "var(--sos-border)" }}>
                {list.map((p) => (
                  <ProjectRow key={p.id} index={idx++} project={p} gates={gates.filter((g) => g.project_id === p.id)} onOpen={() => onOpen(p.id)} />
                ))}
              </div>
            </div>
          </section>
        );
      })}
    </div>
  );
};

const ProjectCard: React.FC<{ project: PortalProject; gates: PortalGate[]; deliverables: PortalDeliverable[]; onOpen: () => void }> = ({ project, gates, deliverables, onOpen }) => {
  const h = HEALTH[project.health] || HEALTH.on_track;
  const date = fmtDate(milestoneDate(project));
  const done = Boolean(project.closed_at) || project.status === "delivered" || project.status === "paid";
  const badge = portalBadge(project, gates);
  const hasFinal = deliverables.some((d) => d.is_final);
  const progress = projectProgress(project, gates);
  const doneStages = gates.filter((g) => g.status === "approved" || g.status === "skipped").length;
  return (
    <button type="button" onClick={onOpen} className="sos-card overflow-hidden text-left transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_18px_40px_-20px_color-mix(in srgb, var(--sos-primary-fill) 45%, transparent)] flex flex-col">
      <ProjectThumb
        candidates={thumbCandidates(project.cover_image_url, deliverables)}
        resolveUrl={resolveReviewUrl}
        emoji={project.emoji}
        className="h-32"
        style={{ background: "radial-gradient(120% 120% at 20% 0%, color-mix(in srgb, var(--sos-primary-fill) 28%, transparent), transparent 60%), radial-gradient(100% 100% at 100% 100%, rgba(59,130,246,0.18), transparent 60%), var(--sos-violet-soft)" }}
      >
        <span className="absolute top-3 left-3 px-3 py-1 rounded-full text-[11px] font-semibold shadow-sm" style={{ background: badge.bg, color: badge.fg }}>
          {badge.label}
        </span>
        {hasFinal && (
          <span className="absolute bottom-3 left-3 inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-white/95 text-[#17663F] shadow-sm">
            <Download className="w-3 h-3" /> Final files ready
          </span>
        )}
      </ProjectThumb>
      <div className="p-4 space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--sos-text-3)" }}>
              {TYPE_LABEL[project.type] || "Project"}
            </p>
            <h3 className="sos-display text-[16px] font-semibold leading-tight line-clamp-2" style={{ color: "var(--sos-text-1)" }}>
              {project.title}
            </h3>
          </div>
          {!done && project.health !== "on_track" && project.health !== "tight" ? <Pill bg={h.bg} text={h.text}>{h.label}</Pill> : null}
        </div>
        <div className="flex items-center justify-between text-[13px]" style={{ color: "var(--sos-text-2)" }}>
          <span className="truncate">{project.closed_at ? `Completed ${fmtDate(project.closed_at)}` : done ? "Complete" : project.current_stage || "Getting started"}</span>
          {date && !done && (
            <span className="sos-tabular shrink-0 inline-flex items-center gap-1" style={{ color: "var(--sos-text-3)" }}>
              <Clock className="w-3.5 h-3.5" /> {date}
            </span>
          )}
        </div>
        <ProgressBar value={progress} label={gates.length ? `${Math.min(doneStages, gates.length)} of ${gates.length} stages` : "Progress"} />
      </div>
    </button>
  );
};

// ---------------------------------------------------------------------------
// Project view
// ---------------------------------------------------------------------------
/** One stage row. Approval stages say "Approved"; work stages say "Completed". */
const StageRow: React.FC<{ g: PortalGate; i: number; last: boolean }> = ({ g, i, last }) => {
  const done = g.status === "approved" || g.status === "skipped";
  const current = ["in_work", "waiting_on_client", "revising"].includes(g.status);
  const date = done ? fmtDate(g.approved_at || g.started_at) : g.due_date ? `due ${fmtDate(g.due_date)}` : current ? fmtDate(g.sent_for_approval_at || g.started_at) : null;
  const label =
    g.status === "approved" ? (g.needs_client_approval ? "Approved" : "Completed") : g.status === "skipped" ? "Skipped" : g.status === "waiting_on_client" ? "Awaiting your review" : g.status === "revising" ? "Revising" : g.status === "in_work" ? "In progress" : "Upcoming";
  const chip =
    g.status === "approved" ? { background: "var(--sos-ok-bg)", color: "var(--sos-ok-text)" } : g.status === "waiting_on_client" ? { background: "var(--sos-warn-bg)", color: "var(--sos-warn-text)" } : g.status === "revising" ? { background: "#FDF2F8", color: "#BE185D" } : g.status === "in_work" ? { background: "var(--sos-info-bg)", color: "var(--sos-info-text)" } : { background: "var(--sos-surface-2)", color: "var(--sos-text-3)" };
  return (
    <li className="flex gap-3">
      <div className="flex flex-col items-center">
        <span
          className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 text-[12px] font-bold"
          style={{
            background: done ? "linear-gradient(135deg, #34D399, #16A34A)" : current ? "var(--sos-grad)" : "var(--sos-surface-2)",
            color: done || current ? "#FFFFFF" : "var(--sos-text-3)",
            boxShadow: current ? "0 0 0 5px color-mix(in srgb, var(--sos-primary-fill) 14%, transparent), 0 6px 16px -6px color-mix(in srgb, var(--sos-primary-fill) 70%, transparent)" : undefined,
          }}
        >
          {done ? <Check className="w-4 h-4" /> : i + 1}
        </span>
        {!last && <span className="w-[2px] flex-1 min-h-[12px] my-1" style={{ background: done ? "var(--sos-green)" : "var(--sos-border)" }} />}
      </div>
      <div className="pb-3 min-w-0 flex-1 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[14px] font-semibold" style={{ color: current || done ? "var(--sos-text-1)" : "var(--sos-text-3)" }}>{g.name.replace(/^Ep \d+ · /, "")}</p>
          <span className="inline-flex items-center gap-1.5 mt-1 h-6 px-2.5 rounded-full text-[11px] font-bold" style={chip}>
            {current && <span className="sos-live-dot" style={{ width: 6, height: 6 }} />}
            {label}
          </span>
        </div>
        {date && <span className="text-[12px] sos-tabular shrink-0" style={{ color: "var(--sos-text-3)" }}>{date}</span>}
      </div>
    </li>
  );
};

/** Production stages: episode grid for series, completed stages folded away, no endless scrolling. */
const Stepper: React.FC<{ gates: PortalGate[] }> = ({ gates }) => {
  const hasEps = gates.some((g) => g.episode);
  const [ep, setEp] = useState(() => currentEpisode(gates as any));
  const [showDone, setShowDone] = useState(false);
  const [showAllUpcoming, setShowAllUpcoming] = useState(false);
  const scoped = hasEps ? gates.filter((g) => !g.episode || g.episode === ep) : gates;
  const isDone = (g: PortalGate) => g.status === "approved" || g.status === "skipped";
  const doneList = scoped.filter(isDone);
  const openList = scoped.filter((g) => !isDone(g));
  const upcomingLimit = 4;
  const visibleOpen = showAllUpcoming ? openList : openList.slice(0, upcomingLimit);
  const list = [...(showDone ? doneList : []), ...visibleOpen];
  return (
    <div className="sos-card p-5 md:p-6 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="sos-display text-[18px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Production stages</h2>
        <span className="text-[12px] font-semibold sos-tabular" style={{ color: "var(--sos-text-3)" }}>{gates.filter(isDone).length}/{gates.length}</span>
      </div>
      {hasEps && <EpisodeTracker gates={gates as any} selected={ep} onSelect={setEp} audience="client" />}
      {doneList.length > 0 && (
        <button type="button" onClick={() => setShowDone((v) => !v)} className="w-full flex items-center gap-2 px-3 py-2 rounded-[12px] text-[13px] font-semibold" style={{ background: "var(--sos-ok-bg)", color: "var(--sos-ok-text)" }}>
          <Check className="w-4 h-4 shrink-0" /> <span className="truncate">{doneList.length} stage{doneList.length > 1 ? "s" : ""} done{hasEps ? ` · Ep ${ep}` : ""}</span>
          <span className="ml-auto text-[12px]">{showDone ? "Hide" : "Show"}</span>
        </button>
      )}
      <ol className="space-y-0">
        {list.map((g, i) => (
          <StageRow key={g.id} g={g} i={scoped.indexOf(g)} last={i === list.length - 1} />
        ))}
      </ol>
      {openList.length > upcomingLimit && (
        <button type="button" onClick={() => setShowAllUpcoming((v) => !v)} className="text-[13px] font-semibold" style={{ color: "var(--sos-primary)" }}>
          {showAllUpcoming ? "Show fewer" : `Show ${openList.length - upcomingLimit} more upcoming`}
        </button>
      )}
      {!openList.length && !showDone && <p className="text-[13px]" style={{ color: "var(--sos-text-3)" }}>All stages here are done.</p>}
    </div>
  );
};

const resolveReviewUrl = async (url: string) => {
  if (!supabase || !url.startsWith("storage://studio-review/")) return null;
  const { data } = await supabase.storage.from("studio-review").createSignedUrl(url.replace("storage://studio-review/", ""), 3600);
  return data?.signedUrl || null;
};

const ApprovalCard: React.FC<{
  gate: PortalGate;
  previewUrl: string | null;
  /** "What changed in this version" (written by the studio with AI). */
  summary?: string | null;
  note?: { body: string; created_at: string };
  onDone: (msg: string) => void;
}> = ({ gate, previewUrl, summary, note, onDone }) => {
  const [sketch, setSketch] = useState<{ time?: number } | null>(null);
  const [mode, setMode] = useState<"idle" | "changes">("idle");
  const [comment, setComment] = useState("");
  const [notes, setNotes] = useState<Array<NoteRef & { id: number; t: string }>>([]);
  const [activeNote, setActiveNote] = useState<number | null>(null);
  const player = useRef<ReviewMediaHandle>(null);
  const media = parseMedia(previewUrl);
  const isVideo = media?.kind === "youtube" || media?.kind === "vimeo" || media?.kind === "video";
  const isImage = media?.kind === "image";
  const nextId = useRef(1);
  const addTimedNote = async () => {
    setMode("changes");
    let t = await player.current?.getTime();
    player.current?.pause();
    if (t == null && isVideo) {
      const typed = await askPrompt("Type the time you see in the player (e.g. 1:24)");
      t = typed ? parseTime(typed) : null;
    }
    const id = nextId.current++;
    setNotes((prev) => [...prev, { id, time: t ?? undefined, t: t != null ? fmtTime(t) : "", text: "" }]);
    setActiveNote(id);
  };
  const addPin = (x: number, y: number) => {
    setMode("changes");
    const id = nextId.current++;
    setNotes((prev) => [...prev, { id, t: "", text: "", pin: { n: prev.filter((n) => n.pin).length + 1, x, y } }]);
    setActiveNote(id);
  };
  const [busy, setBusy] = useState(false);
  const [polishing, setPolishing] = useState(false);
  const [error, setError] = useState("");
  const nextRound = gate.revision_round + 1;
  const included = gate.revisions_included;

  const after = async (action: "approved" | "changes", projectId: string, taskIds?: string[]) => {
    const token = (await supabase!.auth.getSession()).data.session?.access_token;
    await fetch("/api/portal/after-action", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ project_id: projectId, gate_id: gate.id, action, task_ids: taskIds }),
    }).catch(() => {});
  };

  const approve = async () => {
    if (!supabase) return;
    setBusy(true);
    setError("");
    const { data, error: err } = await supabase.rpc("portal_approve_gate", { p_gate_id: gate.id, p_comment: comment.trim() || null });
    if (err) {
      setError(err.message.includes("not_awaiting") ? "This stage was already updated — refreshing." : "Could not record your approval. Please try again.");
      setBusy(false);
      onDone("");
      return;
    }
    await after("approved", (data as any).project_id);
    setBusy(false);
    onDone(`Thank you — ${gate.name} is approved. The studio has been notified.`);
  };

  const requestChanges = async () => {
    if (!supabase) return;
    const lines = [
      ...comment
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean),
      ...notes
        .filter((n) => n.text.trim())
        .map((n) => noteLine({ pin: n.pin, time: n.pin ? undefined : n.t.trim() ? parseTime(n.t) ?? undefined : undefined, text: n.text.trim() })),
    ];
    if (!lines.length) {
      setError("Please describe the changes you'd like.");
      return;
    }
    setBusy(true);
    setError("");
    const { data, error: err } = await supabase.rpc("portal_request_changes", { p_gate_id: gate.id, p_comment: lines.join("\n") });
    if (err) {
      setError(err.message.includes("not_awaiting") ? "This stage was already updated — refreshing." : "Could not send your notes. Please try again.");
      setBusy(false);
      onDone("");
      return;
    }
    await after("changes", (data as any).project_id, (data as any).task_ids || []);
    setBusy(false);
    onDone("Thanks — your notes are with the studio. We'll share the revised version here.");
  };

  return (
    <div className="sos-card p-5 md:p-6 space-y-4" style={{ borderColor: "#F5D9A8" }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[12px] font-semibold uppercase tracking-wider" style={{ color: "var(--sos-warn-text)" }}>
            Awaiting your approval
          </p>
          <h2 className="sos-display text-[22px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
            {gate.name}
          </h2>
        </div>
        <span className="text-[12px] sos-tabular px-3 py-1 rounded-full" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }}>
          Revision round {gate.revision_round} of {included} included
        </span>
      </div>

      {previewUrl && (
        <div className="space-y-2">
          {note && (
            <div className="relative px-4 py-3 rounded-[14px] space-y-1" style={{ background: "linear-gradient(135deg, color-mix(in srgb, var(--sos-primary-fill) 10%, transparent), rgba(59,130,246,0.06))", border: "1px solid color-mix(in srgb, var(--sos-primary-fill) 18%, transparent)" }}>
              <p className="text-[12px] font-semibold uppercase tracking-wider flex items-center gap-1.5" style={{ color: "var(--sos-primary)" }}>
                <MessageSquare className="w-3.5 h-3.5" /> Note from the studio · {fmtDate(note.created_at)}
              </p>
              <p className="text-[14px] whitespace-pre-line leading-relaxed" style={{ color: "var(--sos-text-1)" }}>{note.body}</p>
            </div>
          )}
          {summary && (
            <div className="px-4 py-3 rounded-[14px] space-y-1" style={{ background: "var(--sos-surface-2)" }}>
              <p className="text-[12px] font-semibold uppercase tracking-wider" style={{ color: "var(--sos-text-3)" }}>What changed in this version</p>
              <p className="text-[14px] whitespace-pre-line leading-relaxed" style={{ color: "var(--sos-text-1)" }}>{summary}</p>
            </div>
          )}
          {(() => {
            const mediaEl = (
              <ReviewMedia
                ref={player}
                url={previewUrl}
                resolveUrl={resolveReviewUrl}
                onImageClick={isImage && !sketch ? addPin : undefined}
                pins={notes.filter((n) => n.pin).map((n) => ({ ...n.pin!, active: n.id === activeNote }))}
              />
            );
            return sketch ? (
              <SketchOverlay
                gateId={gate.id}
                mediaUrl={previewUrl}
                time={sketch.time}
                timeLabel={sketch.time != null ? fmtTime(sketch.time) : undefined}
                onCancel={() => setSketch(null)}
                onDone={(text) => {
                  const id = nextId.current++;
                  setMode("changes");
                  setNotes((prev) => [...prev, { id, time: sketch.time, t: sketch.time != null ? fmtTime(sketch.time) : "", text: `✏️ ${text}` }]);
                  setActiveNote(id);
                  setSketch(null);
                }}
              >
                {mediaEl}
              </SketchOverlay>
            ) : (
              mediaEl
            );
          })()}
          {!sketch && (isVideo || isImage) && (
            <div className="flex flex-wrap gap-2">
              {isVideo && (
                <button
                  type="button"
                  onClick={addTimedNote}
                  className="sos-pill-btn h-10 px-4 text-[13px] font-semibold border inline-flex items-center gap-2"
                  style={{ borderColor: "var(--sos-border)", color: "var(--sos-text-1)", background: "var(--sos-surface)" }}
                >
                  <Crosshair className="w-4 h-4" /> Snap this moment & comment
                </button>
              )}
              <VoiceNoteButton
                stage={gate.name}
                onStart={async () => {
                  if (!isVideo) return undefined;
                  const t = await player.current?.getTime();
                  player.current?.pause();
                  return t != null ? fmtTime(t) : undefined;
                }}
                onText={(text, t) => {
                  const id = nextId.current++;
                  setMode("changes");
                  setNotes((prev) => [...prev, { id, time: t ? parseTime(t) ?? undefined : undefined, t: t || "", text: `🎙 ${text}` }]);
                  setActiveNote(id);
                }}
                onError={setError}
              />
              <button
                type="button"
                onClick={async () => {
                  const t = isVideo ? await player.current?.getTime() : null;
                  player.current?.pause();
                  setSketch({ time: t ?? undefined });
                }}
                className="sos-pill-btn h-10 px-4 text-[13px] font-semibold border inline-flex items-center gap-2"
                style={{ borderColor: "var(--sos-border)", color: "var(--sos-text-1)", background: "var(--sos-surface)" }}
                title={isVideo ? "Pause where you want, then draw on the frame" : "Draw on the image"}
              >
                ✏️ Draw on {isVideo ? "the frame" : "the image"}
              </button>
            </div>
          )}
          {isImage && (
            <p className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>
              Tap anywhere on the image to pin a note to that spot.
            </p>
          )}
        </div>
      )}
      {!previewUrl && (
        <p className="text-[13px]" style={{ color: "var(--sos-text-3)" }}>
          The studio will attach the review link here.
        </p>
      )}

      {mode === "idle" ? (
        <div className="space-y-3">
          <textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            rows={2}
            placeholder="Optional note for the studio"
            className="w-full px-4 py-3 rounded-[14px] border text-[14px] resize-none"
            style={{ background: "var(--sos-surface-2)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" }}
          />
          <div className="flex flex-col sm:flex-row gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={approve}
              className="sos-jelly sos-jelly-green h-12 px-7 text-[15px] inline-flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Approve
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setMode("changes")}
              className="sos-jelly sos-jelly-ghost h-12 px-6 text-[15px] inline-flex items-center justify-center gap-2"
            >
              <MessageSquare className="w-4 h-4" /> Request changes
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {nextRound > included && (
            <p className="text-[13px] px-3.5 py-2.5 rounded-[12px]" style={{ background: "var(--sos-warn-bg)", color: "var(--sos-warn-text)" }}>
              This would be round {nextRound}; {included} rounds are included. The studio will confirm any effect on time or scope.
            </p>
          )}
          <textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            rows={4}
            placeholder={"What would you like changed? One point per line works best."}
            className="w-full px-4 py-3 rounded-[14px] border text-[14px] resize-none"
            style={{ background: "var(--sos-surface-2)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" }}
          />
          {comment.trim().length > 8 && (
            <button
              type="button"
              disabled={polishing}
              onClick={async () => {
                setPolishing(true);
                setError("");
                try {
                  const token = (await supabase!.auth.getSession()).data.session?.access_token;
                  const r = await fetch("/api/portal/ai/polish", {
                    method: "POST",
                    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
                    body: JSON.stringify({ text: comment, stage: gate.name }),
                  });
                  const j = await r.json().catch(() => ({}));
                  if (!r.ok) throw new Error(j.error || "Couldn't tidy the notes.");
                  setComment((j.points as string[]).map((p, i) => `${i + 1}. ${p}`).join("\n"));
                } catch (e: any) {
                  setError(e?.message || "Couldn't tidy the notes.");
                } finally {
                  setPolishing(false);
                }
              }}
              className="text-[13px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
              style={{ color: "var(--sos-primary)" }}
              title="AI rewrites your notes as clear, numbered change requests — you can edit before sending"
            >
              {polishing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" aria-hidden />} Tidy my notes into clear points
            </button>
          )}
          <div className="space-y-2">
            {notes.map((n) => (
              <div key={n.id} className="flex items-center gap-2">
                {n.pin ? (
                  <span className="w-20 h-10 rounded-[12px] text-[13px] font-semibold flex items-center justify-center shrink-0 text-white" style={{ background: n.id === activeNote ? "#B42318" : "var(--sos-primary-fill)" }}>
                    Pin {n.pin.n}
                  </span>
                ) : (
                  <div className="flex items-center shrink-0 gap-1">
                    {n.t ? (
                      <span className="inline-flex items-center gap-1 h-10 px-3 rounded-[12px] text-[13px] font-bold sos-tabular text-white" style={{ background: "var(--sos-grad)" }} title="Captured from the video">
                        <Crosshair className="w-3.5 h-3.5" /> {n.t}
                      </span>
                    ) : (
                      <span className="inline-flex items-center h-10 px-3 rounded-[12px] text-[12px] font-semibold" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-3)" }}>General</span>
                    )}
                    {isVideo && (
                      <button
                        type="button"
                        onClick={async () => {
                          const t = await player.current?.getTime();
                          if (t != null) setNotes((prev) => prev.map((x) => (x.id === n.id ? { ...x, time: t, t: fmtTime(t) } : x)));
                        }}
                        className="w-9 h-10 flex items-center justify-center rounded-[10px]"
                        style={{ color: "var(--sos-text-3)" }}
                        aria-label="Re-snap to the current moment"
                        title="Re-snap to where the video is now"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {isVideo && n.t && parseTime(n.t) !== null && (
                      <button type="button" onClick={() => player.current?.seek(parseTime(n.t)!)} className="w-9 h-10 flex items-center justify-center" style={{ color: "var(--sos-primary)" }} aria-label={`Play from ${n.t}`}>
                        <Play className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                )}
                <input
                  autoFocus={n.id === activeNote}
                  value={n.text}
                  onFocus={() => setActiveNote(n.id)}
                  onChange={(e) => setNotes((prev) => prev.map((x) => (x.id === n.id ? { ...x, text: e.target.value } : x)))}
                  placeholder={n.pin ? "What should change here?" : "Note at this moment"}
                  className="flex-1 min-w-0 h-10 px-3 rounded-[12px] border text-[13px]"
                  style={{ background: "var(--sos-surface-2)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" }}
                />
                <button type="button" onClick={() => setNotes((prev) => prev.filter((x) => x.id !== n.id))} className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-colors hover:bg-[#FDECEC] hover:text-[#B42318]" style={{ color: "var(--sos-text-3)" }} aria-label="Delete this note" title="Delete this note">
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
            {isVideo ? (
              <button type="button" onClick={addTimedNote} className="sos-jelly inline-flex items-center gap-1.5 h-9 px-4 text-[13px]">
                <Crosshair className="w-4 h-4" /> Snap this moment & comment
              </button>
            ) : !isImage ? (
              <button
                type="button"
                onClick={() => {
                  const id = nextId.current++;
                  setNotes((prev) => [...prev, { id, t: "", text: "" }]);
                  setActiveNote(id);
                }}
                className="text-[13px] font-medium inline-flex items-center gap-1"
                style={{ color: "var(--sos-primary)" }}
              >
                <Plus className="w-4 h-4" /> Add a note
              </button>
            ) : null}
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={requestChanges}
              className="sos-jelly sos-jelly-ink h-12 px-6 text-[15px] inline-flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {busy && <Loader2 className="w-4 h-4 animate-spin" />} Send notes to the studio
            </button>
            <button type="button" disabled={busy} onClick={() => setMode("idle")} className="sos-pill-btn h-12 px-6 text-[15px] font-medium border" style={{ borderColor: "var(--sos-border)", color: "var(--sos-text-2)" }}>
              Back
            </button>
          </div>
        </div>
      )}
      {error && (
        <p className="text-[13px] px-3.5 py-2.5 rounded-[12px]" style={{ background: "var(--sos-danger-bg)", color: "var(--sos-danger-text)" }}>
          {error}
        </p>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Final delivery (download the finished files)
// ---------------------------------------------------------------------------
const FinalDeliveryItem: React.FC<{ d: PortalDeliverable }> = ({ d }) => {
  const [busy, setBusy] = useState(false);
  const [watch, setWatch] = useState(false);
  const source = d.download_url || d.url;
  const streamOnly = !d.download_url && isStreamOnly(d.url);
  const download = async () => {
    setBusy(true);
    const href = await downloadHref(source, resolveReviewUrl);
    setBusy(false);
    if (!href) return setWatch(true);
    const a = document.createElement("a");
    a.href = href;
    a.download = d.title || "";
    a.target = "_blank";
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 p-3.5 rounded-[16px]" style={{ background: "var(--sos-surface-2)" }}>
        <span className="w-10 h-10 rounded-full flex items-center justify-center shrink-0" style={{ background: "var(--sos-ok-bg)", color: "var(--sos-ok-text)" }}>
          <Check className="w-5 h-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold truncate" style={{ color: "var(--sos-text-1)" }}>{d.title}</p>
          <p className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>
            {[d.version, `Delivered ${fmtDate(d.created_at)}`].filter(Boolean).join(" · ")}
          </p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => setWatch((w) => !w)} className="sos-pill-btn h-10 px-4 text-[13px] font-semibold border inline-flex items-center gap-1.5" style={{ borderColor: "var(--sos-border)", color: "var(--sos-text-1)", background: "var(--sos-surface)" }}>
            <Play className="w-4 h-4" /> {watch ? "Hide" : "Watch"}
          </button>
          {!streamOnly && (
            <button type="button" disabled={busy} onClick={download} className="sos-pill-btn h-10 px-4 text-[13px] font-semibold text-white inline-flex items-center gap-1.5 disabled:opacity-60" style={{ background: "var(--sos-green)" }}>
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />} Download
            </button>
          )}
        </div>
      </div>
      {streamOnly && (
        <p className="text-[12px] px-1" style={{ color: "var(--sos-text-3)" }}>
          This file is streamed — ask the studio if you need the master file to download.
        </p>
      )}
      {watch && <ReviewMedia url={d.url} resolveUrl={resolveReviewUrl} />}
    </div>
  );
};

const FinalDelivery: React.FC<{ project: PortalProject; finals: PortalDeliverable[] }> = ({ project, finals }) => (
  <div className="sos-card p-5 md:p-6 space-y-4" style={{ borderColor: "#BDE5CE" }}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <p className="text-[12px] font-semibold uppercase tracking-wider" style={{ color: "var(--sos-ok-text)" }}>
          {project.closed_at ? "Project complete" : "Final delivery"}
        </p>
        <h2 className="sos-display text-[22px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
          Your final files
        </h2>
      </div>
      {project.closed_at && (
        <Pill bg="var(--sos-ok-bg)" text="var(--sos-ok-text)">Completed & closed · {fmtDate(project.closed_at)}</Pill>
      )}
    </div>
    {finals.length ? (
      <div className="space-y-3">
        {finals.map((d) => (
          <FinalDeliveryItem key={d.id} d={d} />
        ))}
      </div>
    ) : (
      <p className="text-[14px]" style={{ color: "var(--sos-text-2)" }}>
        The studio is preparing your final files — they'll appear here to download.
      </p>
    )}
  </div>
);

const ProjectView: React.FC<{
  project: PortalProject;
  gates: PortalGate[];
  deliverables: PortalDeliverable[];
  invoices: PortalInvoice[];
  tasks?: PortalTask[];
  revisions?: PortalRevision[];
  stageNotes?: Array<{ id: string; gate_id: string; body: string; created_at: string }>;
  viewerName?: string;
  showInvoices?: boolean;
  onBack: () => void;
  onChanged: () => void;
  section?: ProjectSection;
  onSection?: (s: ProjectSection) => void;
  sectionContent?: React.ReactNode;
  refreshKey?: number;
  /** Counts beside the section names. */
  counts?: Partial<Record<ProjectSection, number>>;
  /** The workspace; it gets the one card that approves a stage or asks for changes. */
  workspace?: (gate: (id: string) => React.ReactNode, taskDone: (id: string) => Promise<void>) => React.ReactNode;
}> = ({ project, gates, deliverables, invoices, tasks = [], revisions = [], stageNotes = [], viewerName, showInvoices = true, onBack, onChanged, section = "overview", onSection, sectionContent, refreshKey = 0, counts, workspace }) => {
  const badges = useSectionBadges(project.id, refreshKey);
  const [taskBusy, setTaskBusy] = useState<string | null>(null);
  const toggleClientTask = async (t: PortalTask) => {
    if (!supabase || t.responsibility !== "client") return;
    setTaskBusy(t.id);
    const { error } = await supabase.rpc("portal_complete_task", { p_task: t.id, p_done: t.status !== "done", p_note: null });
    setTaskBusy(null);
    if (error) void askAlert(/not_permitted/.test(error.message) ? "Your account can view this but can't tick it off." : "Couldn't update. Please try again.");
    onChanged();
  };
  const [flash, setFlash] = useState("");
  const [openDeliverable, setOpenDeliverable] = useState<string | null>(null);
  const h = HEALTH[project.health] || HEALTH.on_track;
  const done = Boolean(project.closed_at) || project.status === "delivered" || project.status === "paid";
  const awaiting = gates.filter((g) => g.status === "waiting_on_client");
  // Live presence: let the studio see this project is open (private channel, own client only).
  const activity = awaiting.length ? `Reviewing ${awaiting[0].name}` : "Viewing the project";
  useEffect(() => {
    const cid = (project as any).client_id as string | undefined;
    if (!supabase || !cid) return;
    const ch = supabase.channel(`presence:client:${cid}`, { config: { private: true, presence: { key: `c-${Math.random().toString(36).slice(2, 8)}` } } });
    const meta = () => ({ role: "client", name: viewerName || "Client", project_id: project.id, project_title: project.title, activity, at: new Date().toISOString() });
    ch.subscribe((status) => {
      if (status === "SUBSCRIBED") ch.track(meta()).catch(() => {});
    });
    const onVis = () => (document.visibilityState === "visible" ? ch.track(meta()).catch(() => {}) : ch.untrack().catch(() => {}));
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      ch.untrack().catch(() => {});
      supabase?.removeChannel(ch);
    };
  }, [project.id, activity, viewerName]);
  const previewFor = (gateId: string) =>
    [...deliverables].filter((d) => d.gate_id === gateId).sort((a, b) => b.created_at.localeCompare(a.created_at))[0]?.url || project.review_link_url;

  const gateCard = (g: PortalGate) => (
    <ApprovalCard
      key={g.id}
      gate={g}
      previewUrl={previewFor(g.id)}
      summary={[...deliverables].filter((d) => d.gate_id === g.id).sort((a, b) => b.created_at.localeCompare(a.created_at))[0]?.client_summary}
      note={stageNotes.filter((n) => n.gate_id === g.id).sort((a, b) => b.created_at.localeCompare(a.created_at))[0]}
      onDone={(msg) => {
        if (msg) setFlash(msg);
        onChanged();
      }}
    />
  );
  const flashLine = flash && (
    <div className="p-4 rounded-[14px] text-[14px] font-medium" role="status" style={{ background: "var(--sos-ok-bg)", color: "var(--sos-ok-text)" }}>
      {flash}
    </div>
  );
  /** A stage in the workspace: the decision card while it waits for the client, otherwise the version it is about. */
  const deskGate = (id: string) => {
    const g = gates.find((x) => x.id === id);
    if (!g) return null;
    if (g.status === "waiting_on_client") return gateCard(g);
    const url = previewFor(g.id);
    return <div className="space-y-3"><div className="pd-title"><h2>{g.name}</h2><p>Round {g.revision_round} of {g.revisions_included} included</p><span className="pd-state" data-tone="red">The studio is making your changes</span></div>{url && <ReviewMedia url={url} resolveUrl={resolveReviewUrl} />}</div>;
  };
  const deskTask = async (id: string) => { const t = tasks.find((x) => x.id === id); if (t) await toggleClientTask(t); };
  const doneStages = gates.filter((g) => g.status === "approved" || g.status === "skipped").length;
  const due = done ? project.closed_at : milestoneDate(project);

  return (
    <div className="space-y-5">
      <DeskHead title={project.title} stage={project.closed_at ? "Completed and closed" : done ? "Delivered" : project.current_stage || "Getting started"} due={due} dueLabel={done ? "Completed" : "Planned delivery"} done={doneStages} total={gates.length} onBack={onBack} />
      {onSection && <SectionBar value={section} onChange={onSection} badges={{ creative: badges.creative, assets: badges.assets, reviews: badges.reviews, ...counts }} />}
      {section === "desk" && <>{flashLine}{workspace?.(deskGate, deskTask)}</>}

      {section === "overview" &&
      <motion.div className="sos-card overflow-hidden" initial={{ opacity: 0, y: 14, scale: 0.99 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}>
        <div className="grid md:grid-cols-[1fr_320px]">
          <div className="p-5 md:p-6 space-y-4 min-w-0">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--sos-text-3)" }}>
                {TYPE_LABEL[project.type] || "Project"}
              </p>
              <h1 className="sos-display text-[24px] md:text-[28px] font-semibold tracking-[-0.02em] leading-tight" style={{ color: "var(--sos-text-1)" }}>
                {project.emoji} {project.title}
              </h1>
            </div>
            <div className="flex flex-wrap gap-2">
              <span className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-[12px] font-semibold" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }}>
                <span className="w-1.5 h-1.5 rounded-full" style={{ background: done ? "var(--sos-green)" : "var(--sos-primary-fill)" }} />
                {project.closed_at ? "Completed & closed" : done ? "Delivered" : project.current_stage || "Getting started"}
              </span>
              {awaiting.length > 0 && (
                <span className="inline-flex items-center h-8 px-3 rounded-full text-[12px] font-semibold" style={{ background: "var(--sos-warn-bg)", color: "var(--sos-warn-text)" }}>
                  Your review needed
                </span>
              )}
            </div>
            <ProgressBar
              value={projectProgress(project, gates)}
              label={`${gates.filter((g) => g.status === "approved" || g.status === "skipped").length} of ${gates.length} stages complete`}
            />
          </div>
          <DeliveryPanel project={project} gates={gates} done={done} />
        </div>
      </motion.div>}

      {section === "desk" ? null : section !== "overview" && sectionContent ? (
        <AnimatePresence mode="wait">
          <motion.div key={section} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.22 }} className="space-y-5">
            {sectionContent}
          </motion.div>
        </AnimatePresence>
      ) : (
      <>

      {(project.closed_at || deliverables.some((d) => d.is_final)) && (
        <FinalDelivery
          project={project}
          finals={[...deliverables].filter((d) => d.is_final).sort((a, b) => b.created_at.localeCompare(a.created_at))}
        />
      )}

      {flashLine}

      <RevisionTracker gates={gates} revisions={revisions} />

      {awaiting.map(gateCard)}

      <div className={`grid grid-cols-1 gap-5 items-start ${gates.some((g) => g.episode) ? "xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]" : "lg:grid-cols-2"}`}>
        <div className="space-y-5 min-w-0">
          <Stepper gates={gates} />
        </div>
        <div className="space-y-5 min-w-0">
          <div className="sos-card p-5 md:p-6">
            <h2 className="sos-display text-[18px] font-semibold mb-3" style={{ color: "var(--sos-text-1)" }}>
              Deliverables &amp; versions
            </h2>
            {deliverables.length === 0 ? (
              <p className="text-[13px]" style={{ color: "var(--sos-text-3)" }}>
                Shared files and versions will appear here.
              </p>
            ) : (
              <div className="space-y-1.5">
                {[...deliverables]
                  .sort((a, b) => b.created_at.localeCompare(a.created_at))
                  .map((d) => (
                    <div key={d.id} className="space-y-2">
                    <button
                      type="button"
                      onClick={() => setOpenDeliverable(openDeliverable === d.id ? null : d.id)}
                      className="w-full text-left flex items-center gap-3 px-3.5 py-3 rounded-[14px] hover:opacity-90"
                      style={{ background: "var(--sos-surface-2)" }}
                      aria-expanded={openDeliverable === d.id}
                    >
                      <FileText className="w-4 h-4 shrink-0" style={{ color: "var(--sos-text-3)" }} />
                      <span className="flex-1 min-w-0 text-[14px] font-medium truncate" style={{ color: "var(--sos-text-1)" }}>
                        {d.title}
                      </span>
                      {d.version && (
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full" style={{ background: "var(--sos-surface)", color: "var(--sos-text-2)" }}>
                          {d.version}
                        </span>
                      )}
                      <span className="text-[12px] sos-tabular hidden sm:inline" style={{ color: "var(--sos-text-3)" }}>
                        {fmtDate(d.created_at)}
                      </span>
                      <Play className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--sos-text-3)" }} />
                    </button>
                    {openDeliverable === d.id && d.client_summary && (
                      <div className="px-4 py-3 rounded-[14px]" style={{ background: "var(--sos-surface-2)" }}>
                        <p className="text-[12px] font-semibold uppercase tracking-wider mb-1" style={{ color: "var(--sos-text-3)" }}>What changed in this version</p>
                        <p className="text-[13px] whitespace-pre-line" style={{ color: "var(--sos-text-1)" }}>{d.client_summary}</p>
                      </div>
                    )}
                    {openDeliverable === d.id && <ReviewMedia url={d.url} resolveUrl={resolveReviewUrl} />}
                    </div>
                  ))}
              </div>
            )}
          </div>

          {showInvoices && <InvoicesCard invoices={invoices} />}
                  {tasks.length > 0 && (
            <div className="sos-card p-5 md:p-6">
              <div className="flex items-center justify-between gap-3 mb-1">
                <h2 className="sos-display text-[18px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
                  Milestones &amp; to-dos
                </h2>
                <span className="text-[13px] font-semibold sos-tabular" style={{ color: "var(--sos-text-3)" }}>
                  {tasks.filter((t) => t.status === "done").length}/{tasks.length}
                </span>
              </div>
              <p className="text-[13px] mb-3" style={{ color: "var(--sos-text-3)" }}>
                {tasks.some((t) => t.responsibility === "client" && t.status !== "done") ? "Items marked “Your to-do” are waiting on you — tick them off here." : "What the studio is working through for this project."}
              </p>
              <div className="h-1.5 rounded-full overflow-hidden mb-4" style={{ background: "var(--sos-surface-2)" }}>
                <div className="h-full rounded-full transition-all" style={{ width: `${Math.round((tasks.filter((t) => t.status === "done").length / Math.max(1, tasks.length)) * 100)}%`, background: "linear-gradient(90deg, #22C55E, #16A34A)" }} />
              </div>
              <div className="space-y-1.5">
                {[...tasks]
                  .sort((a, b) => Number(a.status === "done") - Number(b.status === "done") || (a.due_date || "9999").localeCompare(b.due_date || "9999"))
                  .map((t) => (
                    <div key={t.id} className="flex items-center gap-3 px-3.5 py-2.5 rounded-[14px]" style={{ background: "var(--sos-surface-2)", opacity: t.status === "done" ? 0.6 : 1 }}>
                      {t.responsibility === "client" ? (
                        <button type="button" disabled={taskBusy === t.id} onClick={() => toggleClientTask(t)} className="w-5 h-5 rounded-full flex items-center justify-center shrink-0 transition-transform hover:scale-110" style={{ background: t.status === "done" ? "var(--sos-green)" : "var(--sos-surface)", color: "#fff", border: t.status === "done" ? "none" : "1.5px solid #F59E0B" }} aria-label={t.status === "done" ? "Mark not done" : "Mark done"}>
                          {taskBusy === t.id ? <Loader2 className="w-3 h-3 animate-spin" style={{ color: "#F59E0B" }} /> : t.status === "done" && <Check className="w-3 h-3" />}
                        </button>
                      ) : (
                      <span className="w-5 h-5 rounded-full flex items-center justify-center shrink-0" style={{ background: t.status === "done" ? "var(--sos-green)" : "var(--sos-surface)", color: "#fff", border: t.status === "done" ? "none" : "1.5px solid var(--sos-border)" }}>
                        {t.status === "done" && <Check className="w-3 h-3" />}
                      </span>
                      )}
                      <span className="flex-1 min-w-0 text-[14px]" style={{ color: "var(--sos-text-1)", textDecoration: t.status === "done" ? "line-through" : undefined }}>
                        {t.title}
                        {t.responsibility === "client" && t.status !== "done" && <span className="ml-2 text-[11px] font-semibold px-2 py-0.5 rounded-full align-middle" style={{ background: "var(--sos-warn-bg)", color: "var(--sos-warn-text)" }}>Your to-do</span>}
                      </span>
                      <span className="text-[12px] sos-tabular shrink-0" style={{ color: "var(--sos-text-3)" }}>
                        {t.status === "done" ? `done ${fmtDate(t.completed_at)}` : t.due_date ? `due ${fmtDate(t.due_date)}` : ""}
                      </span>
                    </div>
                  ))}
              </div>
            </div>
          )}
</div>
      </div>
      </>
      )}
    </div>
  );
};

const InvoiceDownload: React.FC<{ fileUrl: string; invoiceNumber: string | null }> = ({ fileUrl, invoiceNumber }) => {
  const [busy, setBusy] = useState(false);
  const [hasError, setHasError] = useState(false);
  const token = studioInvoiceToken(fileUrl, window.location.origin);
  const style = { background: "var(--sos-surface)", color: "var(--sos-text-2)" };
  if (!token) {
    return <a href={fileUrl} target="_blank" rel="noreferrer noopener" className="w-9 h-9 rounded-full flex items-center justify-center" style={style} aria-label="Open invoice file">
      <Download className="w-4 h-4" />
    </a>;
  }
  const download = async () => {
    setBusy(true);
    setHasError(false);
    try {
      const [{ loadPublicInvoice }, { downloadInvoicePdf }] = await Promise.all([
        import("../invoicing/api"), import("../invoicing/renderPdf"),
      ]);
      const result = await loadPublicInvoice(token);
      if (!result?.doc || (invoiceNumber && result.doc.number !== invoiceNumber)) throw new Error("Invoice unavailable");
      await downloadInvoicePdf(result.doc);
    } catch {
      setHasError(true);
    } finally {
      setBusy(false);
    }
  };
  return <div className="flex flex-col items-start gap-1">
    <button type="button" onClick={() => void download()} disabled={busy} className="min-h-9 px-3 gap-2 rounded-full flex items-center" style={style} aria-busy={busy}>
      {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Download className="w-4 h-4" aria-hidden="true" />}
      <span className="text-[12px] font-semibold">{busy ? "Preparing PDF…" : "Download PDF"}</span>
    </button>
    {hasError && <p role="alert" className="text-[12px]" style={{ color: "var(--sos-text-2)" }}>Could not download this invoice. Please try again.</p>}
  </div>;
};

/** Invoices for one project (sidebar on desktop, below the files on phones). */
const InvoicesCard: React.FC<{
  invoices: PortalInvoice[];
}> = ({ invoices }) => {
  return (
          <div className="sos-card p-5">
            <h2 className="sos-display text-[18px] font-semibold mb-3" style={{ color: "var(--sos-text-1)" }}>
              Invoices
            </h2>
            {invoices.length === 0 ? (
              <p className="text-[13px]" style={{ color: "var(--sos-text-3)" }}>
                No invoices have been shared for this project.
              </p>
            ) : (
              <div className="space-y-1.5">
                {invoices.map((i) => {
                  const chip =
                    i.status === "paid"
                      ? { bg: "var(--sos-ok-bg)", text: "var(--sos-ok-text)", label: "Paid" }
                      : i.status === "overdue"
                      ? { bg: "var(--sos-warn-bg)", text: "var(--sos-warn-text)", label: "Due" }
                      : i.status === "partly_paid"
                      ? { bg: "var(--sos-violet-soft)", text: "var(--sos-primary)", label: `Part-paid${Number(i.paid_amount) > 0 && Number(i.amount) > 0 ? ` · ${Math.min(99, Math.max(1, Math.round((Number(i.paid_amount) / Math.max(1, Number(i.amount) - Number(i.tds_amount || 0))) * 100)))}%` : ""}` }
                      : { bg: "var(--sos-info-bg)", text: "var(--sos-info-text)", label: "Sent" };
                  return (
                    <div key={i.id} className="flex flex-wrap items-center gap-2.5 px-3.5 py-3 rounded-[14px]" style={{ background: "var(--sos-surface-2)" }}>
                      <div className="flex-1 min-w-[140px]">
                        <p className="text-[14px] font-semibold sos-tabular" style={{ color: "var(--sos-text-1)" }}>
                          {money(Number(i.amount), i.currency)}
                        </p>
                        <p className="text-[12px] truncate" style={{ color: "var(--sos-text-3)" }}>
                          {[i.invoice_no, i.due_at ? `due ${fmtDate(i.due_at)}` : null, i.received_at ? `paid ${fmtDate(i.received_at)}` : null].filter(Boolean).join(" · ")}
                        </p>
                      </div>
                      <div className="flex flex-wrap max-w-full items-center gap-2">
                        <Pill bg={chip.bg} text={chip.text}>{chip.label}</Pill>
                        {i.status !== "paid" && <TransferReport id={i.id} currency={i.currency}/>}
                        {i.file_url && <InvoiceDownload fileUrl={i.file_url} invoiceNumber={i.invoice_no} />}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
  );
};

// ---------------------------------------------------------------------------
// Portal hub: sidebar, review queue, files library, invoices, uploads, messages launcher
// ---------------------------------------------------------------------------
type HubTab = "projects" | "calendar" | "files" | "invoices" | "account";

const PortalSidebar: React.FC<{
  tab: string;
  onTab: (t: HubTab) => void;
  awaiting: number;
  unread: number;
  onMessages: () => void;
  who?: string;
  name?: string;
  info: any;
  onSignOut: () => void;
  /** The projects themselves, one click away. */
  projects?: Array<{ id: string; title: string; waiting: number }>;
  openProject?: string | null;
  onProject?: (id: string) => void;
}> = ({ tab, onTab, awaiting, unread, onMessages, who, name, info, onSignOut, projects = [], openProject, onProject }) => {
  const groups: Array<{ group: string; items: Array<{ id: HubTab | "messages"; label: string; icon: React.ReactNode; badge?: number; urgent?: boolean }> }> = [
    {
      group: "Your work",
      items: [
        { id: "projects", label: "Projects", icon: <Clapperboard className="w-5 h-5" strokeWidth={1.75} />, badge: awaiting, urgent: awaiting > 0 },
        { id: "messages", label: "Messages", icon: <Mail className="w-5 h-5" strokeWidth={1.75} />, badge: unread, urgent: unread > 0 },
        { id: "calendar", label: "Timeline", icon: <CalendarDays className="w-5 h-5" strokeWidth={1.75} /> },
      ],
    },
    {
      group: "Library",
      items: [
        { id: "files", label: "Files", icon: <FolderOpen className="w-5 h-5" strokeWidth={1.75} /> },
        { id: "invoices", label: "Invoices", icon: <Receipt className="w-5 h-5" strokeWidth={1.75} /> },
      ],
    },
    { group: "You", items: [{ id: "account", label: "Account", icon: <UserRound className="w-5 h-5" strokeWidth={1.75} /> }] },
  ];
  const { dark } = useTheme();
  const initials = (name || who || "C").split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  return (
    <aside className="hidden lg:flex flex-col justify-between w-[244px] fixed inset-y-0 left-0 z-40 border-r" style={{ borderColor: "var(--sos-border)", background: "var(--sos-surface)" }}>
      <div className="px-5 pt-7 pb-5 space-y-8 overflow-y-auto flex-1 min-h-0 overscroll-contain">
        <div className="px-2">
          <StudioLogo surface={dark ? "dark" : "light"} height={34} />
          <p className="text-[13px] mt-2 font-medium truncate" style={{ color: "var(--sos-text-3)" }}>Client portal{who ? ` · ${who}` : ""}</p>
        </div>
        <nav className="space-y-1" aria-label="Portal">
          {groups.map(({ group, items }) => (
            <div key={group} className="space-y-1.5 pb-3">
              <p className="px-4 pt-1 pb-1.5 text-[12px] font-semibold uppercase tracking-[0.08em]" style={{ color: "var(--sos-text-3)" }}>{group}</p>
              {items.map((it) => {
                const on = tab === it.id;
                return (<React.Fragment key={it.id}>
                  <button
                    type="button"
                    onClick={() => (it.id === "messages" ? onMessages() : onTab(it.id as HubTab))}
                    className="relative w-full flex items-center justify-between gap-3 px-4 h-12 rounded-full text-[16px] font-medium transition-colors duration-200 hover:bg-[var(--sos-surface-2)]"
                    style={{ color: on ? "var(--sos-ink-text)" : "var(--sos-text-2)" }}
                    aria-current={on ? "page" : undefined}
                  >
                    {on && <motion.span layoutId="portal-side-pill" className="absolute inset-0 rounded-xl" style={{ background: "var(--sos-ink)" }} transition={{ type: "spring", stiffness: 420, damping: 34 }} />}
                    <span className="relative z-[1] flex items-center gap-3 min-w-0">
                      {it.icon}
                      <span className="truncate">{it.label}</span>
                    </span>
                    {it.badge ? (
                      <span className={`relative z-[1] min-w-[24px] h-6 px-2 flex items-center justify-center rounded-full text-[12px] font-bold ${it.urgent ? "sos-pulse-badge" : ""}`} style={it.urgent ? { background: "#B42318", color: "#FFFFFF" } : { background: "var(--sos-surface-2)", color: "var(--sos-text-3)" }}>
                        {it.badge}
                      </span>
                    ) : null}
                  </button>
                  {it.id === "projects" && projects.slice(0, 8).map((p) => (
                    <button key={p.id} type="button" className="portal-side-project" aria-current={openProject === p.id ? "true" : undefined} onClick={() => onProject?.(p.id)} title={p.title}>
                      <span>{p.title}</span>{p.waiting > 0 && <b aria-label={`${p.waiting} waiting for you`}>{p.waiting}</b>}
                    </button>
                  ))}
                </React.Fragment>);
              })}
            </div>
          ))}
        </nav>
      </div>
      <div className="p-5 space-y-3 border-t" style={{ borderColor: "var(--sos-border)" }}>
        <div className="flex items-center gap-3 p-3 rounded-[18px]" style={{ background: "var(--sos-surface-2)" }}>
          <span className="w-11 h-11 rounded-full flex items-center justify-center text-white text-[14px] font-bold shrink-0" style={{ background: "var(--sos-grad)" }}>{initials}</span>
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-semibold truncate" style={{ color: "var(--sos-text-1)" }}>{name || "Client"}</p>
            <p className="text-[12px] truncate" style={{ color: "var(--sos-text-3)" }}>{who}</p>
          </div>
        </div>
        <div className="flex justify-center"><ThemeSwitch size="md" /></div>
        <button type="button" onClick={onSignOut} className="w-full h-12 rounded-full border flex items-center justify-center gap-2 text-[15px] font-semibold transition-colors hover:bg-[var(--sos-surface-2)]" style={{ borderColor: "var(--sos-border)", color: "var(--sos-text-1)" }}>
          <LogOut className="w-[18px] h-[18px]" /> Sign out
        </button>
      </div>
    </aside>
  );
};

/** Every version and final file across projects. */
const FILE_CATS: Record<string, string> = { brief: "Briefs", script: "Scripts", storyboard: "Storyboards", character_ref: "Character references", environment: "Environments", brand: "Brand guidelines", audio: "Audio", music: "Music", raw_footage: "Raw footage", review_video: "Review videos", final: "Final deliverables" };
const FilesTab: React.FC<{ projects: PortalProject[]; deliverables: PortalDeliverable[] }> = ({ projects, deliverables }) => {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [cat, setCat] = useState<string>("all");
  const [uploads, setUploads] = useState<Array<{ id: string; project_id: string; name: string; path: string; size: number | null; mime: string | null; category: string | null; contact_name: string | null; created_at: string }>>([]);
  useEffect(() => {
    supabase?.from("studio_client_uploads").select("id, project_id, name, path, size, mime, category, contact_name, created_at").order("created_at", { ascending: false }).then(({ data }) => setUploads((data || []) as any));
  }, []);
  const catOf = (d: PortalDeliverable) => (d as any).category || (d.is_final ? "final" : "review_video");
  const cats = [...new Set([...deliverables.map(catOf), ...uploads.map((u) => u.category).filter(Boolean)])] as string[];
  const usedBytes = uploads.reduce((a, u) => a + (u.size || 0), 0);
  const [zipPct, setZipPct] = useState<number | null>(null);
  const zipAll = async (list: typeof uploads) => {
    setZipPct(0);
    try {
      const signed = await Promise.all(list.map(async (u) => ({ name: u.name, url: (await supabase!.storage.from("client-uploads").createSignedUrl(u.path, 600)).data?.signedUrl || "" })));
      await downloadZip(signed.filter((x) => x.url), `my-files-${new Date().toISOString().slice(0, 10)}`, setZipPct);
    } catch {
      void askAlert("Couldn't build the zip — please try again.");
    } finally {
      setZipPct(null);
    }
  };
  const openUpload = async (path: string) => {
    const { data } = await supabase!.storage.from("client-uploads").createSignedUrl(path, 600);
    if (data?.signedUrl) window.open(data.signedUrl, "_blank", "noopener");
  };
  const shownUploads = uploads.filter((u) => (cat === "all" || u.category === cat) && (!q || `${u.name} ${projects.find((p) => p.id === u.project_id)?.title || ""}`.toLowerCase().includes(q.toLowerCase())));
  const list = deliverables.filter((d) => {
    const p = projects.find((x) => x.id === d.project_id);
    return (cat === "all" || catOf(d) === cat) && (!q || `${d.title} ${d.version || ""} ${p?.title || ""}`.toLowerCase().includes(q.toLowerCase()));
  });
  const byProject = projects.map((p) => ({ p, files: list.filter((d) => d.project_id === p.id).sort((a, b) => b.created_at.localeCompare(a.created_at)) })).filter((x) => x.files.length);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="sos-display text-[28px] font-semibold tracking-[-0.02em]" style={{ color: "var(--sos-text-1)" }}>Files</h1>
          <p className="text-[14px]" style={{ color: "var(--sos-text-2)" }}>Every version and final file the studio has shared with you.</p>
        </div>
        <div className="flex items-center gap-2 h-11 px-4 rounded-full border w-full sm:w-72" style={{ background: "var(--sos-surface)" }}>
          <Search className="w-4 h-4" style={{ color: "var(--sos-text-3)" }} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search files…" className="flex-1 min-w-0 bg-transparent outline-none text-[14px]" style={{ color: "var(--sos-text-1)" }} />
        </div>
      </div>
      {cats.length > 1 && (
        <div className="flex gap-1.5 overflow-x-auto no-scrollbar -mx-1 px-1">
          {["all", ...cats].map((c) => (
            <button key={c} type="button" onClick={() => setCat(c)} className="shrink-0 h-9 px-4 rounded-full text-[13px] font-semibold border" style={cat === c ? { background: "var(--sos-ink)", color: "var(--sos-ink-text)", borderColor: "var(--sos-ink)" } : { background: "var(--sos-surface)", color: "var(--sos-text-2)", borderColor: "var(--sos-border)" }}>
              {c === "all" ? "All" : FILE_CATS[c] || c}
            </button>
          ))}
        </div>
      )}
      {!byProject.length && !shownUploads.length && <div className="sos-card p-8 text-center text-[14px]" style={{ color: "var(--sos-text-3)" }}>No files yet.</div>}
      {shownUploads.length > 0 && (
        <section className="sos-card p-5 space-y-2.5">
          <h2 className="text-[15px] font-semibold flex flex-wrap items-center gap-2" style={{ color: "var(--sos-text-1)" }}>
            <Upload className="w-4 h-4" style={{ color: "var(--sos-primary)" }} /> Sent by your team <span className="text-[12px] font-medium" style={{ color: "var(--sos-text-3)" }}>· {shownUploads.length} · {(usedBytes / 1048576).toFixed(1)} MB stored</span>
            {shownUploads.length > 1 && (
              <button type="button" disabled={zipPct != null} onClick={() => zipAll(shownUploads)} className="ml-auto inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-[12px] font-semibold" style={{ background: "var(--sos-ink)", color: "var(--sos-ink-text)" }}>
                {zipPct != null ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> {Math.round(zipPct * 100)}%</> : <><Download className="w-3.5 h-3.5" /> Download all (.zip)</>}
              </button>
            )}
          </h2>
          <div className="grid gap-2 xl:grid-cols-2">
            {shownUploads.map((u) => (
              <button key={u.id} type="button" onClick={() => openUpload(u.path)} className="text-left flex items-center gap-3 p-3 rounded-[14px] hover:opacity-90" style={{ background: "var(--sos-surface-2)" }}>
                <FileText className="w-4 h-4 shrink-0" style={{ color: "var(--sos-primary)" }} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] font-medium truncate" style={{ color: "var(--sos-text-1)" }}>{u.name}</span>
                  <span className="block text-[12px] truncate" style={{ color: "var(--sos-text-3)" }}>{[projects.find((p) => p.id === u.project_id)?.title, u.category ? FILE_CATS[u.category] : null, u.contact_name, fmtDate(u.created_at), u.size ? `${(u.size / 1048576).toFixed(1)} MB` : ""].filter(Boolean).join(" · ")}</span>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
      {byProject.map(({ p, files }) => (
        <section key={p.id} className="sos-card p-5 space-y-2.5">
          <h2 className="text-[15px] font-semibold flex items-center gap-2" style={{ color: "var(--sos-text-1)" }}>{p.emoji} {p.title} <span className="text-[12px] font-medium" style={{ color: "var(--sos-text-3)" }}>· {files.length}</span></h2>
          {files.map((d) => (
            <div key={d.id} className="space-y-2">
              <div className="flex items-center gap-3 p-3 rounded-[14px]" style={{ background: "var(--sos-surface-2)" }}>
                <FileText className="w-4 h-4 shrink-0" style={{ color: d.is_final ? "#16A34A" : "var(--sos-text-3)" }} />
                <span className="flex-1 min-w-0 text-[14px] font-medium truncate" style={{ color: "var(--sos-text-1)" }}>{d.title}</span>
                {d.is_final && <span className="text-[11px] font-bold px-2 py-0.5 rounded-full" style={{ background: "var(--sos-ok-bg)", color: "var(--sos-ok-text)" }}>Final</span>}
                {d.version && <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full" style={{ background: "var(--sos-surface)", color: "var(--sos-text-2)" }}>{d.version}</span>}
                <span className="hidden sm:inline text-[12px] sos-tabular" style={{ color: "var(--sos-text-3)" }}>{fmtDate(d.created_at)}</span>
                <button type="button" onClick={() => setOpen(open === d.id ? null : d.id)} className="h-8 px-3 rounded-full text-[12px] font-semibold" style={{ background: "var(--sos-surface)", color: "var(--sos-primary)" }}>{open === d.id ? "Hide" : "View"}</button>
                {(d.download_url || d.is_final) && (
                  <a href={downloadHref(d.download_url || d.url)} target="_blank" rel="noreferrer noopener" className="w-8 h-8 rounded-full flex items-center justify-center" style={{ background: "var(--sos-surface)", color: "var(--sos-text-2)" }} aria-label="Download"><Download className="w-4 h-4" /></a>
                )}
              </div>
              {open === d.id && <ReviewMedia url={d.url} resolveUrl={resolveReviewUrl} />}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
};

/** All invoices, with what's due. */
const InvoicesTab: React.FC<{
  projects: PortalProject[];
  invoices: PortalInvoice[];
}> = ({ projects, invoices: rows }) => {
  // One invoice can cover several projects (it's listed once per project in the data) — show and count it once.
  const seen = new Set<string>();
  const invoices = rows.filter((i) => {
    const k = i.invoice_no || i.id;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const projectsOf = (i: PortalInvoice) => rows.filter((r) => (r.invoice_no || r.id) === (i.invoice_no || i.id) && r.project_id).map((r) => r.project_id);
  const due = invoices.filter((i) => i.status !== "paid");
  const totals: Record<string, number> = {};
  for (const i of due) totals[i.currency] = (totals[i.currency] || 0) + Math.max(0, Number(i.amount || 0) - Number(i.tds_amount || 0) - Number(i.paid_amount || 0));
  return (
    <div className="space-y-5">
      <div>
        <h1 className="sos-display text-[28px] font-semibold tracking-[-0.02em]" style={{ color: "var(--sos-text-1)" }}>Invoices</h1>
        <p className="text-[14px]" style={{ color: "var(--sos-text-2)" }}>
          {due.length ? `Outstanding: ${Object.entries(totals).map(([c, v]) => money(v, c)).join(" + ")}` : "You're all paid up — thank you!"}
        </p>
      </div>
      {projects.map((p) => {
        // Grouped under its first project; a shared invoice says which other projects it covers.
        const list = invoices.filter((i) => projectsOf(i)[0] === p.id);
        if (!list.length) return null;
        return (
          <div key={p.id} className="space-y-2">
            <p className="text-[12px] font-bold uppercase tracking-wider px-1" style={{ color: "var(--sos-text-3)" }}>
              {p.title}
              {list.some((i) => projectsOf(i).length > 1) && (
                <span className="normal-case font-semibold tracking-normal">
                  {" "}· also covers {[...new Set(list.flatMap((i) => projectsOf(i).slice(1)))].map((id) => projects.find((x) => x.id === id)?.title).filter(Boolean).join(", ")}
                </span>
              )}
            </p>
            <InvoicesCard invoices={list} />
          </div>
        );
      })}
      {(() => {
        const other = invoices.filter((i) => !projectsOf(i).length || !projects.some((p) => p.id === projectsOf(i)[0]));
        return other.length ? (
          <div className="space-y-2">
            <p className="text-[12px] font-bold uppercase tracking-wider px-1" style={{ color: "var(--sos-text-3)" }}>Other invoices</p>
            <InvoicesCard invoices={other} />
          </div>
        ) : null;
      })()}
      {!invoices.length && <div className="sos-card p-8 text-center text-[14px]" style={{ color: "var(--sos-text-3)" }}>No invoices yet.</div>}
    </div>
  );
};

/** Client → studio uploads for one project (references, logos, scripts, voice-overs). */
const ClientUploads: React.FC<{ project: PortalProject }> = ({ project }) => {
  const [items, setItems] = useState<Array<{ id: string; name: string; path: string; size: number | null; note: string | null; created_at: string; contact_name: string | null }>>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [category, setCategory] = useState("");
  const [progress, setProgress] = useState<{ name: string; p: number } | null>(null);
  const [err, setErr] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const load = useCallback(async () => {
    if (!supabase) return;
    const { data } = await supabase.from("studio_client_uploads").select("id, name, path, size, note, created_at, contact_name, category").eq("project_id", project.id).order("created_at", { ascending: false });
    setItems((data || []) as any);
  }, [project.id]);
  useEffect(() => {
    load();
  }, [load]);
  const upload = async (files: FileList | null) => {
    if (!supabase || !files?.length) return;
    setBusy(true);
    setErr("");
    try {
      for (const f of Array.from(files).slice(0, 10)) {
        if (f.size > 50 * 1024 * 1024) throw new Error(`${f.name} is over 50 MB — share a link in Messages instead.`);
        const safe = f.name.replace(/[^\w.\-]+/g, "_").slice(-120);
        const path = `${project.client_id}/${project.id}/${crypto.randomUUID()}-${safe}`;
        setProgress({ name: f.name, p: 0 });
        await uploadResumable("client-uploads", path, f, (p) => setProgress({ name: f.name, p }));
        const { error } = await supabase.rpc("portal_add_upload", { p_project: project.id, p_name: f.name, p_path: path, p_size: f.size, p_mime: f.type || null, p_note: note.trim() || null, p_category: category || null });
        if (error) throw new Error(error.message);
      }
      setNote("");
      load();
    } catch (e: any) {
      setErr(e?.message || "Upload failed");
    } finally {
      setBusy(false);
      setProgress(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  };
  const open = async (path: string) => {
    const { data } = await supabase!.storage.from("client-uploads").createSignedUrl(path, 600);
    if (data?.signedUrl) window.open(data.signedUrl, "_blank", "noopener");
  };
  return (
    <div className="sos-card p-5 space-y-3">
      <div>
        <h2 className="sos-display text-[18px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Send files to the studio</h2>
        <p className="text-[13px]" style={{ color: "var(--sos-text-2)" }}>Briefs, references, logos, scripts, voice-overs — up to 50 MB each. Only you and the studio can see them.</p>
      </div>
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          upload(e.dataTransfer.files);
        }}
        className="rounded-[16px] border-2 border-dashed p-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-3"
      >
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="What is it? (optional)" className="flex-1 min-w-0 h-11 px-3.5 rounded-[12px] border text-[14px]" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }} />
        <ThemedSelect value={category} onChange={(e) => setCategory(e.target.value)} className="h-11 px-3 rounded-[12px] border text-[14px]" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }} aria-label="Type of file">
          <option value="">Type (optional)</option>
          <option value="brief">Brief</option>
          <option value="script">Script</option>
          <option value="storyboard">Storyboard</option>
          <option value="character_ref">Character reference</option>
          <option value="environment">Environment / location</option>
          <option value="brand">Brand guidelines</option>
          <option value="audio">Audio / voice-over</option>
          <option value="music">Music</option>
          <option value="raw_footage">Raw footage</option>
        </ThemedSelect>
        <button type="button" disabled={busy} onClick={() => fileRef.current?.click()} className="sos-jelly h-11 px-5 text-[14px] inline-flex items-center justify-center gap-2 disabled:opacity-60">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />} {busy ? "Uploading…" : "Choose or drop files"}
        </button>
        <input ref={fileRef} type="file" multiple hidden onChange={(e) => upload(e.target.files)} />
      </div>
      {progress && (
        <div className="space-y-1">
          <p className="text-[12px] truncate" style={{ color: "var(--sos-text-2)" }}>Uploading {progress.name} · {Math.round(progress.p * 100)}% — you can keep working; a dropped connection resumes automatically.</p>
          <div className="h-2 rounded-full overflow-hidden" style={{ background: "var(--sos-surface-2)" }}>
            <div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${Math.max(3, progress.p * 100)}%`, background: "var(--sos-grad-x)" }} />
          </div>
        </div>
      )}
      {err && <p className="text-[12px]" style={{ color: "var(--sos-danger-text)" }}>{err}</p>}
      {items.map((it) => (
        <button key={it.id} type="button" onClick={() => open(it.path)} className="w-full text-left flex items-center gap-3 p-3 rounded-[14px] hover:opacity-90" style={{ background: "var(--sos-surface-2)" }}>
          <FileText className="w-4 h-4 shrink-0" style={{ color: "var(--sos-primary)" }} />
          <span className="min-w-0 flex-1">
            <span className="block text-[14px] font-medium truncate" style={{ color: "var(--sos-text-1)" }}>{it.name}</span>
            <span className="block text-[12px] truncate" style={{ color: "var(--sos-text-3)" }}>{[it.note, it.contact_name, fmtDate(it.created_at), it.size ? `${(it.size / 1048576).toFixed(1)} MB` : ""].filter(Boolean).join(" · ")}</span>
          </span>
        </button>
      ))}
    </div>
  );
};

/** Upcoming reviews and deliveries, for the Timeline page. */
const UpcomingTimeline: React.FC<{ projects: PortalProject[]; gates: PortalGate[]; onOpen: (id: string) => void }> = ({ projects, gates, onOpen }) => {
  const items = [
    ...gates.filter((g) => g.status === "waiting_on_client").map((g) => ({ date: g.sent_for_approval_at || "", label: `Your review: ${g.name}`, pid: g.project_id, tone: "#D97706" })),
    ...gates.filter((g) => g.due_date && !["approved", "skipped"].includes(g.status)).map((g) => ({ date: g.due_date!, label: `${g.name} due`, pid: g.project_id, tone: "var(--sos-brand)" })),
    ...projects.filter((p) => p.promised_date && !p.closed_at && !["delivered", "paid"].includes(p.status)).map((p) => ({ date: p.promised_date!, label: `Delivery: ${p.title}`, pid: p.id, tone: "#16A34A" })),
  ].sort((a, b) => (a.date || "0").localeCompare(b.date || "0"));
  if (!items.length) return null;
  return (
    <div className="sos-card p-5 space-y-2">
      <h2 className="sos-display text-[18px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Coming up</h2>
      {items.slice(0, 12).map((it, i) => (
        <button key={i} type="button" onClick={() => onOpen(it.pid)} className="w-full text-left flex items-center gap-3 p-3 rounded-[14px] hover:opacity-90" style={{ background: "var(--sos-surface-2)" }}>
          <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: it.tone }} />
          <span className="flex-1 min-w-0 text-[14px] truncate" style={{ color: "var(--sos-text-1)" }}>
            {it.label} <span style={{ color: "var(--sos-text-3)" }}>· {projects.find((p) => p.id === it.pid)?.title}</span>
          </span>
          <span className="text-[12px] sos-tabular shrink-0" style={{ color: "var(--sos-text-3)" }}>{it.date ? fmtDate(it.date) : ""}</span>
        </button>
      ))}
    </div>
  );
};

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------
export default function PortalApp({ onNavigateHome }: { onNavigateHome: () => void }) {
  const [checking, setChecking] = useState(true);
  const [signedIn, setSignedIn] = useState(false);
  const [contact, setContact] = useState<{ ok: boolean; name?: string; organisation?: string; login_id?: string; must_set_password?: boolean } | null>(null);
  const [projects, setProjects] = useState<PortalProject[]>([]);
  const [gates, setGates] = useState<PortalGate[]>([]);
  const [deliverables, setDeliverables] = useState<PortalDeliverable[]>([]);
  const [portalTasks, setPortalTasks] = useState<PortalTask[]>([]);
  const [revisions, setRevisions] = useState<PortalRevision[]>([]);
  const [toast, setToast] = useState<PortalNotification | null>(null);

  const [invoices, setInvoices] = useState<PortalInvoice[]>([]);
  const [selected, setSelectedRaw] = useState<string | null>(() => new URLSearchParams(window.location.search).get("project"));
  const [section, setSection] = useState<ProjectSection>(() => { const v = new URLSearchParams(window.location.search).get("section") as ProjectSection; return v && v !== "production" ? v : "desk"; });
  const [item, setItem] = useState<string | null>(() => new URLSearchParams(window.location.search).get("item"));
  const [refreshKey, setRefreshKey] = useState(0);
  const openMessages = () => {
    setTab("messages");
    setSelectedRaw(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const setSelected = useCallback((id: string | null, sec: ProjectSection = "desk", piece: string | null = null) => {
    setSelectedRaw(id);
    setItem(piece);
    setSection(sec);
  }, []);
  const [loading, setLoading] = useState(false);
  const [loadError,setLoadError]=useState("");
  const loadNumber=useRef(0);
  const [tab, setTab] = useState<PortalTab>(() => (new URLSearchParams(window.location.search).get("tab") as PortalTab) || "projects");
  const [listFilter, setListFilter] = useState<PortalFilter>("all");
  const [listQuery, setListQuery] = useState("");
  const [listSort, setListSort] = useState<"recent" | "due" | "name">("recent");
  const [listMode, setListModeState] = useState<"list" | "cards">(() => {
    try {
      return (localStorage.getItem("portal-list-mode") as "list" | "cards") || "list";
    } catch {
      return "list";
    }
  });
  const setListMode = (m: "list" | "cards") => {
    setListModeState(m);
    try {
      localStorage.setItem("portal-list-mode", m);
    } catch {
      /* ignore */
    }
  };
  const isLarge = useIsLarge();
  const studioInfo = useStudioInfo();
  const portalReady = signedIn && Boolean(contact?.ok) && !contact?.must_set_password;
  const { messages, unread, reload: reloadMessages, clientId: chatClientId, chat } = usePortalMessages(portalReady);

  useEffect(() => {
    document.title = "Client portal — The Chanting Studio";
    if (!isSupabaseConfigured || !supabase) {
      setChecking(false);
      return;
    }
    supabase.auth.getSession().then(({ data }) => {
      setSignedIn(Boolean(data.session));
      setChecking(false);
    });
    const sub = supabase.auth.onAuthStateChange((_e, session) => setSignedIn(Boolean(session)));
    return () => sub.data.subscription.unsubscribe();
  }, []);

  const load = useCallback(async () => {
    if (!supabase) return;
    const seq=++loadNumber.current;
    setLoading(true);
    try {
    const link = await supabase.rpc("portal_link_contact");
    if(seq!==loadNumber.current)return;
    if(link.error)throw link.error;
    const info = (link.data as any) || { ok: false };
    setContact(info);
    if (info.ok) {
      const [p, g, d, i] = await Promise.all([
        supabase.from("portal_projects").select("*").order("updated_at", { ascending: false }),
        supabase.from("portal_gates").select("*").order("order_index"),
        supabase.from("portal_deliverables").select("*"),
        supabase.from("portal_invoices").select("*").order("sent_at", { ascending: false, nullsFirst: false }),
      ]);
      const [t, rv] = await Promise.all([supabase.from("portal_tasks").select("*"), supabase.from("portal_revisions").select("*").order("created_at")]);
      if(seq!==loadNumber.current)return;
      if([p,g,d,i,t,rv].some(x=>x.error))throw Error();
      setPortalTasks(t.error ? [] : ((t.data || []) as PortalTask[]));
      setRevisions(rv.error ? [] : ((rv.data || []) as PortalRevision[]));
      setProjects((p.data || []) as PortalProject[]);
      setGates((g.data || []) as PortalGate[]);
      setDeliverables((d.data || []) as PortalDeliverable[]);
      setInvoices((i.data || []) as PortalInvoice[]);
      setRefreshKey((k) => k + 1);
    }
    setLoadError("");
    } catch {if(seq===loadNumber.current)setLoadError("Couldn’t refresh project data. Retry to see the latest changes.");}
    if(seq!==loadNumber.current)return;
    setLoading(false);
  }, []);

  // New notification → chime (inside the hook), toast, and refresh the project data.
  const notif = usePortalNotifications(Boolean(contact?.ok), (n) => {
    setToast(n);
    load();
  });
  const closeToast = useCallback(() => setToast(null), []);
  const openNotification = (n: PortalNotification) => {
    notif.markRead();
    if (n.kind === "message") openMessages();
    else if (n.kind === "invoice" && !n.project_id) setTab("invoices");
    else if (n.project_id) {
      setTab("projects");
      setSelected(n.project_id, n.kind === "comment_reply" ? "reviews" : "desk");
    }
  };

  useEffect(() => {
    if (!signedIn) return;
    load();
    const onFocus = () => load();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [signedIn, load]);

  useEffect(() => {
    const url = tab !== "projects" ? `/portal?tab=${tab}` : selected ? `/portal?project=${selected}${section !== "desk" ? `&section=${section}` : ""}${section === "desk" && item ? `&item=${item}` : ""}` : "/portal";
    if (window.location.pathname + window.location.search !== url) window.history.replaceState({}, "", url);
  }, [selected, tab, section, item]);

  const signOut = async () => {
    ++loadNumber.current;
    setProjects([]);setGates([]);setDeliverables([]);setPortalTasks([]);setInvoices([]);setRevisions([]);setLoadError("");
    await supabase?.auth.signOut().catch(() => {});
    setSignedIn(false);
    setContact(null);
    setSelected(null);
    setTab("projects");
  };

  const awaitingByProject = useMemo(() => {
    const m = new Map<string, number>();
    for (const g of gates) if (g.status === "waiting_on_client") m.set(g.project_id, (m.get(g.project_id) || 0) + 1);
    return m;
  }, [gates]);

  const project = projects.find((p) => p.id === selected);

  const bucketCounts = useMemo(() => {
    const c: Partial<Record<PortalFilter, number>> = {};
    for (const p of projects) {
      const b = projectBucket(p, gates.filter((g) => g.project_id === p.id));
      c[b] = (c[b] || 0) + 1;
    }
    return c;
  }, [projects, gates]);

  const visibleProjects = useMemo(() => {
    const q = listQuery.trim().toLowerCase();
    const list = projects.filter((p) => {
      if (listFilter !== "all" && projectBucket(p, gates.filter((g) => g.project_id === p.id)) !== listFilter) return false;
      return !q || `${p.title} ${p.current_stage || ""} ${TYPE_LABEL[p.type] || ""}`.toLowerCase().includes(q);
    });
    return list.sort((a, b) =>
      listSort === "name"
        ? a.title.localeCompare(b.title)
        : listSort === "due"
        ? (milestoneDate(a) || "9999").localeCompare(milestoneDate(b) || "9999")
        : b.updated_at.localeCompare(a.updated_at)
    );
  }, [projects, gates, listFilter, listQuery, listSort]);

  const desk = useDesk(portalReady, { gates, files: deliverables, tasks: portalTasks, revisions }, refreshKey);
  const deskItemOf = (id: string) => { for (const l of desk.items.values()) { const i = l.find((x) => x.id === id); if (i) return i; } return null; };
  const waitingIn = (id: string) => (desk.items.get(id) || []).filter((i) => i.group === "you").length;
  const toTop = () => window.scrollTo({ top: 0, behavior: "smooth" });

  const inbox = (
    <MailInbox
      messages={messages as any}
      reload={reloadMessages}
      projects={projects.map((p) => ({ id: p.id, title: p.title }))}
      clientId={chatClientId || projects[0]?.client_id}
      chat={chat}
      initialProject={selected}
      key={selected || "all"}
    />
  );

  return (
    <PortalAppearance>
      {signedIn && loadError && <div role="alert" className="sticky top-0 z-50 sos-card p-3 text-center">{loadError} <button className="underline" onClick={load}>Retry</button></div>}
      {checking ? (
        <div className="min-h-screen flex items-center justify-center">
          <Loader2 className="w-7 h-7 animate-spin" style={{ color: "var(--sos-primary)" }} />
        </div>
      ) : !signedIn ? (
        <PortalLogin />
      ) : contact?.ok && contact.must_set_password ? (
        <SetPassword loginId={contact.login_id} name={contact.name} onSignOut={signOut} onDone={() => setContact({ ...contact, must_set_password: false })} />
      ) : contact && !contact.ok ? (
        <div className="max-w-md mx-auto px-4">
          <Brand onSignOut={signOut} />
          <div className="sos-card p-7 space-y-3 mt-6">
            <h1 className="sos-display text-[22px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
              No projects shared yet
            </h1>
            <p className="text-[14px]" style={{ color: "var(--sos-text-2)" }}>
              This account doesn't have portal access right now. If you were expecting it, please contact the studio.
            </p>
            <button type="button" onClick={onNavigateHome} className="text-[13px] font-medium" style={{ color: "var(--sos-primary)" }}>
              Visit thechantingstudio.in
            </button>
          </div>
        </div>
      ) : (
        <div className="min-h-screen portal-frame">
          <a className="workspace-skip" href="#client-main">Skip to content</a>
          {isLarge && (
            <PortalSidebar
              tab={tab}
              onTab={(t) => {
                setTab(t as PortalTab);
                if (t !== "projects") setSelected(null);
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
              awaiting={gates.filter((g) => g.status === "waiting_on_client").length}
              unread={unread}
              onMessages={() => openMessages()}
              who={contact?.organisation}
              name={contact?.name}
              info={studioInfo}
              onSignOut={signOut}
              projects={projects.filter((p) => !p.closed_at).map((p) => ({ id: p.id, title: p.title, waiting: waitingIn(p.id) }))}
              openProject={tab === "projects" ? selected : null}
              onProject={(id) => { setTab("projects"); setSelected(id); toTop(); }}
            />
          )}
          <div className="portal-content lg:ml-[244px] min-w-0">
          <div className="px-4 md:px-8 xl:px-12 w-full">
          {isLarge ? (
            <div className="portal-topbar sticky top-0 z-30 -mx-4 md:-mx-8 xl:-mx-12 px-4 md:px-8 xl:px-12 h-[72px] flex items-center justify-end gap-3 backdrop-blur-md" style={{ background: "color-mix(in srgb, var(--sos-canvas) 80%, transparent)" }}>
              <span className="portal-location">{({projects: project ? project.title : "Projects", messages:"Messages", calendar:"Timeline", files:"Files", invoices:"Invoices", account:"Account"})[tab]}</span>
              {contact?.ok && (
                <>
                  <button type="button" onClick={() => openMessages()} className="relative h-11 pl-3.5 pr-4 rounded-full border inline-flex items-center gap-2 text-[14px] font-semibold transition-colors hover:bg-[var(--sos-surface-2)]" style={{ borderColor: unread ? "var(--sos-primary)" : "var(--sos-border)", color: unread ? "var(--sos-primary)" : "var(--sos-text-2)", background: tab === "messages" ? "var(--sos-violet-soft)" : "var(--sos-surface)" }} aria-label={unread ? `Messages, ${unread} unread` : "Messages"}>
                    <Mail className="w-4 h-4" /> <span className="hidden sm:inline">Messages</span>
                    {unread > 0 && <span className="min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold flex items-center justify-center text-white sos-pulse-badge" style={{ background: "#E11D48" }}>{unread}</span>}
                  </button>
                  <NotificationBell items={notif.items} unread={notif.unread} onOpenChange={(o) => o && notif.markRead()} onSelect={openNotification} />
                </>
              )}
            </div>
          ) : (
            <Brand
              onSignOut={signOut}
              who={contact?.organisation}
              extra={
                contact?.ok ? (
                  <span className="flex items-center gap-2">
                    <button type="button" onClick={() => openMessages()} className="relative h-11 pl-3.5 pr-4 rounded-full border inline-flex items-center gap-2 text-[14px] font-semibold transition-colors hover:bg-[var(--sos-surface-2)]" style={{ borderColor: unread ? "var(--sos-primary)" : "var(--sos-border)", color: unread ? "var(--sos-primary)" : "var(--sos-text-2)", background: tab === "messages" ? "var(--sos-violet-soft)" : "var(--sos-surface)" }} aria-label={unread ? `Messages, ${unread} unread` : "Messages"}>
                    <Mail className="w-4 h-4" /> <span className="hidden sm:inline">Messages</span>
                    {unread > 0 && <span className="min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold flex items-center justify-center text-white sos-pulse-badge" style={{ background: "#E11D48" }}>{unread}</span>}
                  </button>
                    <NotificationBell items={notif.items} unread={notif.unread} onOpenChange={(o) => o && notif.markRead()} onSelect={openNotification} />
                  </span>
                ) : null
              }
            />
          )}
          <NotificationToast n={toast} onClose={closeToast} onOpen={openNotification} />
          {!isLarge && (
            <PortalNav
              tab={tab}
              onTab={(t) => {
                setTab(t);
                if (t !== "projects") setSelected(null);
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
              unread={unread}
              awaiting={gates.filter((g) => g.status === "waiting_on_client").length}
            />
          )}
          <main id="client-main" className={`mt-4 mx-auto w-full ${(tab !== "projects" || !!project) ? "max-w-[1400px]" : "max-w-[1500px] grid grid-cols-1 2xl:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_330px] gap-7 items-start"}`}>
            <div className="min-w-0 space-y-4">
              {tab === "projects" && !selected && <div className="xl:hidden"><StudioClock info={studioInfo} compact onOpenCalendar={() => setTab("calendar")} /></div>}
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={tab}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                >
                  {tab === "messages" ? (
                    inbox
                  ) : tab === "calendar" ? (
                    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-start">
                      <div className="xl:col-span-2"><ProjectGantt projects={projects} gates={gates as any} onOpen={(id) => { setTab("projects"); setSelected(id); }} /></div>
                      <CalendarTab info={studioInfo} />
                      <UpcomingTimeline projects={projects} gates={gates} onOpen={(id) => { setTab("projects"); setSelected(id); }} />
                    </div>
                  ) : tab === "files" ? (
                    <FilesTab projects={projects} deliverables={deliverables} />
                  ) : tab === "invoices" ? (
                    <InvoicesTab projects={projects} invoices={invoices} />
                  ) : tab === "account" ? (
                    <AccountTab name={contact?.name} organisation={contact?.organisation} loginId={contact?.login_id} onSignOut={signOut} />
                  ) : (
                    <>
          {loading && !projects.length ? (
            <div className="py-20 flex justify-center">
              <Loader2 className="w-6 h-6 animate-spin" style={{ color: "var(--sos-primary)" }} />
            </div>
          ) : project ? (
            <>
            <ProjectView
              project={project}
              gates={gates.filter((g) => g.project_id === project.id)}
              deliverables={deliverables.filter((d) => d.project_id === project.id)}
              invoices={invoices.filter((i) => i.project_id === project.id)}
              tasks={portalTasks.filter((t) => t.project_id === project.id)}
              revisions={revisions.filter((r) => r.project_id === project.id)}
              stageNotes={messages.filter((m: any) => m.from_studio && m.gate_id && m.project_id === project.id) as any}
              viewerName={contact?.name}
              showInvoices={section === "overview"}
              onBack={() => setSelected(null)}
              onChanged={load}
              section={section}
              onSection={(s) => {
                setSection(s);
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
              refreshKey={refreshKey}
              counts={{ desk: waitingIn(project.id) || undefined, changes: desk.changes.filter((c) => c.projectId === project.id && c.step !== "done").length || undefined, messages: messages.filter((m: any) => m.project_id === project.id && m.from_studio && !m.read_by_client_at).length || undefined }}
              workspace={(gate, taskDone) => (
                <PortalWorkspace key={project.id} projectId={project.id} desk={desk} openId={item} onOpen={setItem} onChanged={load} renderGate={gate} onTaskDone={taskDone} onMessage={() => { setSection("messages"); toTop(); }}
                  renderFile={(id) => {
                    const d = deliverables.find((x) => x.id === id);
                    return d ? <>{d.is_final && <FinalDeliveryItem d={d} />}<ReviewStudio projectId={project.id} clientId={project.client_id} deliverables={deliverables.filter((x) => x.project_id === project.id)} initialId={d.id} /></> : null;
                  }} />
              )}
              sectionContent={
                section === "changes" ? (
                  <ChangesPanel changes={desk.changes.filter((c) => c.projectId === project.id)} items={desk.items.get(project.id) || []} onOpen={(id) => { setItem(id); setSection("desk"); toTop(); }} />
                ) : section === "messages" ? (
                  inbox
                ) : section === "creative" ? (
                  <AssetLibrary projectId={project.id} mode="creative" onChanged={load} />
                ) : section === "assets" ? (
                  <AssetLibrary projectId={project.id} mode="bible" onChanged={load} />
                ) : section === "reviews" ? (
                  <>
                    <Handoffs key={project.id} db={supabase} projectId={project.id} clientId={project.client_id}/>
                    <ReviewStudio projectId={project.id} clientId={project.client_id} deliverables={deliverables.filter((d) => d.project_id === project.id)} />
                    <div className="grid gap-5 2xl:grid-cols-2 items-start">
                      <ChangeRequestsCard projectId={project.id} onChanged={load} />
                      <ApprovalHistoryCard projectId={project.id} />
                    </div>
                  </>
                ) : section === "activity" ? (
                  <ActivityPanel project={project} gates={gates.filter((g) => g.project_id === project.id)} deliverables={deliverables.filter((d) => d.project_id === project.id)} messages={messages as any} tasks={portalTasks.filter((t) => t.project_id === project.id)} />
                ) : null
              }
            />
            {section === "overview" && <div className="mt-5"><ClientUploads project={project} /></div>}
            </>
          ) : (
            <div className="space-y-5">
              <div>
                <div className="portal-intro">
                  <div>
                    <p className="portal-eyebrow">{contact?.organisation || "The Chanting Studio"}</p>
                    <h1 className="sos-display">Your projects</h1>
                    <p>Follow production, review new work, and find your final files.</p>
                  </div>
                  <div className="portal-quick-links">
                    <button type="button" onClick={() => {setListFilter("awaiting");setListQuery("");}}>
                      <strong>{projects.reduce((n, p) => n + waitingIn(p.id), 0)}</strong><span>Waiting for you</span>
                    </button>
                    <button type="button" onClick={() => setTab("files")}>
                      <FolderOpen size={23}/><span>Open project files</span>
                    </button>
                    <button type="button" onClick={() => setTab("calendar")}>
                      <CalendarDays size={23}/><span>View timeline</span>
                    </button>
                  </div>
                </div>
              </div>
              <AttentionRequired
                projects={projects}
                gates={gates}
                tasks={portalTasks}
                unreadMessages={unread}
                refreshKey={refreshKey}
                onOpen={(id, sec, piece) => {
                  setSelected(id, sec, piece);
                  toTop();
                }}
                frameOf={(id) => { const i = deskItemOf(id); return i?.url ? <DeskFrame item={i} width={160} /> : null; }}
                onOpenMessages={() => openMessages()}
                onChanged={load}
              />
              <OpenChanges changes={desk.changes} projects={projects} onOpen={(c) => { setSelected(c.projectId, c.item ? "desk" : "changes", c.item); toTop(); }} />
              {projects.length > 0 && (
                <div className="space-y-3">
                  {(listQuery || listFilter!=="all") && <button className="sos-jelly sos-jelly-ghost px-3 min-h-10" onClick={()=>{setListQuery("");setListFilter("all")}}>Clear filters · {visibleProjects.length} results</button>}
                  <div className="flex gap-1.5 flex-wrap -mx-1 px-1 pb-1" role="group" aria-label="Filter projects">
                    {FILTERS.filter((f) => f.id === "all" || f.id === listFilter || bucketCounts[f.id]).map((f) => {
                      const active = listFilter === f.id;
                      const count = f.id === "all" ? projects.length : bucketCounts[f.id] || 0;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setListFilter(f.id)}
                          className="relative shrink-0 h-10 lg:h-11 px-4 lg:px-5 rounded-full text-[13px] lg:text-[14px] font-semibold inline-flex items-center gap-2 border"
                          style={active ? { background: "var(--sos-ink)", color: "var(--sos-ink-text)", borderColor: "var(--sos-ink)" } : { background: "var(--sos-surface)", color: "var(--sos-text-2)", borderColor: "var(--sos-border)" }}
                        >
                          {f.label}
                          <span className="min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold flex items-center justify-center" style={active ? { background: "rgba(255,255,255,0.18)" } : { background: "var(--sos-surface-2)" }}>
                            {count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <div className="flex items-center gap-2 h-11 px-4 rounded-full border flex-1 min-w-0" style={{ background: "var(--sos-surface)", borderColor: "var(--sos-border)" }}>
                      <Search className="w-4 h-4 shrink-0" style={{ color: "var(--sos-text-3)" }} />
                      <input value={listQuery} onChange={(e) => setListQuery(e.target.value)} placeholder="Search your projects…" aria-label="Search projects" className="flex-1 min-w-0 bg-transparent outline-none text-[14px]" style={{ color: "var(--sos-text-1)" }} />
                    </div>
                    <ThemedSelect value={listSort} onChange={(e) => setListSort(e.target.value as typeof listSort)} aria-label="Sort projects" className="h-11 px-4 rounded-full border text-[14px]" style={{ background: "var(--sos-surface)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" }}>
                      <option value="recent">Recently updated</option>
                      <option value="due">Delivery date</option>
                      <option value="name">Name</option>
                    </ThemedSelect>
                  </div>
                </div>
              )}
              {projects.length === 0 ? (
                <div className="sos-card p-8 text-center text-[14px]" style={{ color: "var(--sos-text-3)" }}>
                  The studio hasn't shared a project here yet.
                </div>
              ) : visibleProjects.length === 0 ? (
                <div className="sos-card p-8 text-center text-[14px]" style={{ color: "var(--sos-text-3)" }}>
                  No projects match.{" "}
                  <button type="button" onClick={() => { setListFilter("all"); setListQuery(""); }} style={{ color: "var(--sos-primary)" }}>Show all</button>
                </div>
              ) : (
                <ProjectList key={`${listFilter}-${listSort}`} projects={visibleProjects} gates={gates} onOpen={setSelected} />
              )}
            </div>
          )}
                    </>
                  )}
                </motion.div>
              </AnimatePresence>
            </div>
            {tab === "projects" && !project && (
              <aside className="hidden xl:block sticky top-[88px] space-y-4">
                <StudioClock info={studioInfo} onOpenCalendar={() => setTab("calendar")} />
                <button type="button" onClick={() => openMessages()} className="w-full sos-card p-5 flex items-center gap-3.5 text-left transition-transform hover:-translate-y-0.5">
                  <span className="w-12 h-12 rounded-full flex items-center justify-center shrink-0" style={{ background: "var(--sos-violet-soft)", color: "var(--sos-primary)" }}>
                    <MessageSquare className="w-5 h-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[16px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Message the studio</span>
                    <span className="block text-[13px]" style={{ color: "var(--sos-text-3)" }}>{unread ? `${unread} new repl${unread > 1 ? "ies" : "y"}` : "Questions, ideas, anything"}</span>
                  </span>
                  {unread > 0 && <span className="min-w-[22px] h-[22px] px-1.5 rounded-full bg-[#B42318] text-white text-[11px] font-bold flex items-center justify-center">{unread}</span>}
                </button>
                {tab === "projects" && project && <InvoicesCard invoices={invoices.filter((i) => i.project_id === project.id)} />}
              </aside>
            )}
          </main>
          <Footer />
          </div>
          </div>

          <PortalAssistant />
          <UpdateBanner />
        </div>
      )}
    </PortalAppearance>
  );
}

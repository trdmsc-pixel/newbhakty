import React, { useEffect, useRef, useState } from "react";
import { motion, MotionConfig } from "motion/react";
import { StudioLogo } from "../../brand/StudioLogo";
import { AuraBackdrop } from "../../studio-os/aura";
import type { AdminAppearanceState } from "./AdminAppearance";
import { CommandPalette, type CommandItem } from "../ui/CommandPalette";
import { ADMIN_ROUTES, ADMIN_SECTIONS, sectionTone, adminHref, type AdminTab, type AdminRoute } from "../adminRoutes";
import { Bot, PanelLeft, Palette, BarChart3, Building2, ClipboardList, Compass, ExternalLink, FileText, Film, FolderOpen, HelpCircle, Inbox, LogOut, Menu, MessageSquareQuote, Search, Settings, UploadCloud, X } from "lucide-react";
import "./adminShell.css";


interface AdminShellProps {
  activeTab: AdminTab;
  onTabChange: (tab: string) => void;
  unreadInquiries?: number;
  userEmail?: string;
  onLogout: () => void;
  appearance: AdminAppearanceState;
  commandItems: CommandItem[];
  websiteBadges?: Record<string, number>;
  dirtyTabs: Set<string>;
  changeCount?: number;
  saveStatus?: string;
  children: React.ReactNode;
  overlay?: React.ReactNode;
}
const ICONS = { publish: UploadCloud, ai: Bot, pages: FileText, portfolio: Film, brand_logos: Building2, testimonials: MessageSquareQuote, form: ClipboardList, faq: HelpCircle, footer: Compass, ads: Search, submissions: Inbox, assets: FolderOpen, analytics: BarChart3, system: Settings };

export const AdminShell: React.FC<AdminShellProps> = ({ activeTab, onTabChange, unreadInquiries = 0, userEmail, onLogout, appearance, commandItems, websiteBadges = {}, dirtyTabs, changeCount = 0, saveStatus, children, overlay }) => {
  const darkMode = appearance.dark;
  const [palette, setPalette] = useState(false);
  const [nav, setNav] = useState(false);
  const [collapsed, collapse] = useState(() => {
    try { return localStorage.getItem("tcs_admin_rail") === "compact"; } catch { return false; }
  });
  const account = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const dismiss = (e: Event) => {
      if (account.current && !account.current.contains(e.target as Node)) account.current.open = false;
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => { document.removeEventListener("pointerdown", dismiss); document.removeEventListener("focusin", dismiss); };
  }, []);
  const main = useRef<HTMLElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const menuDialog = useRef<HTMLDialogElement>(null);
  const [mobile, setMobile] = useState(() => typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 767px)");
    const change = () => { setMobile(query.matches); if (!query.matches) setNav(false); };
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!e.defaultPrevented && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setNav(false); setPalette((prev) => !prev); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  useEffect(() => { main.current?.scrollTo(0, 0); setNav(false); }, [activeTab]);
  useEffect(() => {
    if (nav && mobile) menuDialog.current?.showModal();
    if ((!nav || !mobile) && menuDialog.current?.open) menuDialog.current.close();
  }, [nav, mobile]);

  useEffect(() => { if (activeTab !== "system" && appearance.dirty) appearance.cancel(); }, [activeTab]);
  const tabs = !mobile && appearance.preview.theme === "callboard";
  const smallRail = !mobile && !tabs && collapsed;
  const page = ADMIN_ROUTES.find(([id]) => id === activeTab) ?? ADMIN_ROUTES[0];
  const navContent = <>
    <div className="a-admin-rail-brand"><StudioLogo surface={darkMode ? "dark" : "light"} height={24}/><span>Website Admin</span>
      {mobile && <button type="button" className="a-admin-icon" aria-label="Close navigation" onClick={() => setNav(false)}><X size={18}/></button>}
    </div>
    <nav aria-label="Admin sections" className="a-admin-rail-links">
      {ADMIN_SECTIONS.map((section) => <div key={section.name} className="a-admin-rail-group">
        <h2>{section.name}</h2>
        {(section.pages as readonly AdminRoute[]).map(([id, , label]) => {
          const Icon = ICONS[id];
          const badge = id === "publish" ? changeCount : id === "submissions" ? unreadInquiries : websiteBadges[id] || 0;
          return <a key={id} href={adminHref(id)} data-tone={sectionTone(id)} aria-label={label + (dirtyTabs.has(id) ? ", unsaved changes" : "")} title={label} aria-current={activeTab === id ? "page" : undefined}
            onClick={event => { if (event.button || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return; event.preventDefault(); setNav(false); onTabChange(id); }}>
            {activeTab === id && <motion.i layoutId="a-nav-shape" className="a-nav-shape" aria-hidden transition={{ type: "spring", stiffness: 420, damping: 38 }}/>}
            <Icon size={16} aria-hidden="true"/><span>{id === "publish" ? "Review changes" : label}</span>
            {dirtyTabs.has(id) && <i className="a-dirty" aria-hidden/>}
            {!!badge && <span className="a-admin-rail-count" aria-label={badge + (id === "publish" ? " draft changes" : id === "submissions" ? " new leads" : " items to review")}>{badge}</span>}
          </a>;
        })}
      </div>)}
    </nav>
  </>;
  const motionOff = appearance.reduce || appearance.level === "off";
  return <MotionConfig reducedMotion={motionOff ? "always":"user"} transition={{ duration: motionOff ? 0 : .16 }}>
  <div className={appearance.className} {...appearance.attributes} data-tone={sectionTone(activeTab)}
    onKeyDown={event=>{
      if(!["ArrowRight","ArrowLeft","Home","End"].includes(event.key) || !(event.target instanceof HTMLButtonElement)) return;
      const group: Element | null = event.target.closest('[role="group"]');
      if (!group || !event.target.hasAttribute("aria-pressed")) return;
      const buttons = Array.from(group.querySelectorAll<HTMLButtonElement>("button[aria-pressed]:enabled"));
      const current = buttons.indexOf(event.target);
      if(current < 0) return;
      event.preventDefault();
      const next = event.key==="Home" ? 0 : event.key==="End" ? buttons.length-1 : (current + (event.key==="ArrowRight"?1:-1) + buttons.length)%buttons.length;
      buttons[next].focus(); buttons[next].click();
    }}>
    <AuraBackdrop on={appearance.aura && appearance.level !== "off"} />
    {overlay}
    <a className="a-admin-skip" href="#admin-content" onClick={e=>{e.preventDefault();main.current?.focus();}}>Skip to admin content</a>
    <div className="a-admin-frame" data-collapsed={smallRail}>
      {!mobile && <aside className="a-admin-rail">{navContent}</aside>}
      {mobile && <dialog className="a-admin-mobile-rail" ref={menuDialog} aria-label="Admin navigation" onClose={() => setNav(false)} onClick={(e) => { if (e.currentTarget === e.target) setNav(false); }}>
        <div className="a-admin-rail">{navContent}</div>
      </dialog>}
      <div className="a-admin-main">
        <header className="a-admin-top">
          {mobile && <button ref={menuButton} type="button" className="a-admin-icon" aria-label="Open admin navigation" aria-expanded={nav} onClick={() => setNav(true)}><Menu size={20}/></button>}
          {!mobile && !tabs && <button type="button" className="a-admin-icon" aria-label={collapsed ? "Expand sidebar":"Collapse sidebar"} aria-expanded={!collapsed}
            onClick={()=>{ collapse(!collapsed); try { localStorage.setItem("tcs_admin_rail",collapsed ? "full":"compact"); } catch {} }}><PanelLeft size={17}/></button>}
          <span className="a-admin-context">{mobile ? page[2] : <>Website <span aria-hidden="true">/</span> {page[2]}</>}</span>
          <div className="a-admin-top-actions">
            <span className="a-admin-save" role="status">{saveStatus}</span>
            <button type="button" className="a-admin-search sos-pill-btn border" onClick={() => setPalette(true)} aria-label="Search content and sections"><Search size={16} aria-hidden="true"/><span>Search</span><kbd>⌘K</kbd></button>
            <a className="a-admin-icon sos-pill-btn border" href="/" target="_blank" rel="noreferrer" aria-label="Open live website"><ExternalLink size={17} aria-hidden="true"/></a>
            {activeTab!=="publish" && <button type="button" className="a-publish-primary a-review" onClick={()=>onTabChange("publish")}>Publish <span key={changeCount} className="a-pop">{changeCount}</span></button>}
            <details className="a-account" ref={account} onKeyDown={e=>{if(e.key==="Escape"){account.current!.open=false;account.current!.querySelector("summary")?.focus();}}}>
              <summary aria-label="Account and appearance">{userEmail?.[0]?.toUpperCase() || "A"}</summary>
              <div>
                <small>{userEmail}</small>
                <button type="button" onClick={()=>{account.current!.open=false;onTabChange("system");}}><Palette size={16}/>Appearance</button>
                <button type="button" onClick={()=>{appearance.cancel();onLogout();}}><LogOut size={16}/>Sign out</button>
              </div>
            </details>
          </div>
        </header>
        <main ref={main} id="admin-content" className="a-admin-scroll" tabIndex={-1}>
          <div className="a-admin-content">
            <div className="a-admin-heading"><div><h1>{page[2]}</h1><p>{page[3]}</p></div></div>
            {children}
          </div>
        </main>
      </div>
    </div>
    <CommandPalette open={palette} onClose={() => setPalette(false)} items={commandItems}/>
  </div></MotionConfig>;
};

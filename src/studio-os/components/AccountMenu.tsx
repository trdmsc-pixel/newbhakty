/**
 * The account chip in the top bar (name · role) opens the account menu: Settings, Public Website,
 * appearance (light / dark, theme & aura) and Sign out — everything that used to sit at the foot of the sidebar.
 */
import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeft, ChevronDown, LogOut, Settings } from "lucide-react";
import { ThemeSwitch } from "../aura";

export const AccountMenu: React.FC<{
  name: string; role: string; initials: string; color?: string; email?: string | null;
  settingsActive?: boolean; onSettings: () => void; onPublicSite: () => void; onSignOut: () => void;
}> = ({ name, role, initials, color, email, settingsActive, onSettings, onPublicSite, onSignOut }) => {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Element;
      // the theme picker opens in its own layer; picking a theme there keeps this menu open
      if (wrap.current?.contains(t) || t.closest?.(".sos-theme-menu")) return;
      setOpen(false);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector(".sos-theme-menu")) { setOpen(false); btn.current?.focus(); } };
    document.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away, true); window.removeEventListener("keydown", esc); };
  }, [open]);
  const go = (fn: () => void) => () => { setOpen(false); fn(); };
  const item = "sos-account-item w-full flex items-center gap-2.5 px-3 h-10 rounded-[12px] text-[13px] font-medium text-left";
  return (
    <div ref={wrap} className="relative hidden sm:block">
      <button ref={btn} type="button" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} aria-label={`Account: ${name}`} title={email || name}
        className="sos-account-chip flex items-center gap-2.5 pl-1.5 pr-2.5 py-1 rounded-full border" style={{ borderColor: "var(--sos-border)" }}>
        <span className="w-7 h-7 rounded-full text-white text-[11px] font-bold flex items-center justify-center" style={{ background: color || "var(--sos-primary-fill)" }}>{initials}</span>
        <span className="sos-top-label leading-tight text-left whitespace-nowrap">
          <span className="block text-[12px] font-semibold" style={{ color: "var(--sos-text-1)" }}>{name}</span>
          <span className="block text-[10px]" style={{ color: "var(--sos-text-3)" }}>{role}</span>
        </span>
        <ChevronDown className="w-3.5 h-3.5 ml-0.5 transition-transform duration-200" style={{ color: "var(--sos-text-3)", transform: open ? "rotate(180deg)" : undefined }} />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div role="menu" aria-label="Account" className="sos-account-menu absolute right-0 top-[calc(100%+8px)] z-50 w-[272px] p-2"
            initial={{ opacity: 0, y: -6, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 520, damping: 34, mass: 0.7 }} style={{ transformOrigin: "top right" }}>
            <div className="flex items-center gap-2.5 px-2.5 pt-1.5 pb-3">
              <span className="w-9 h-9 rounded-full text-white text-[12px] font-bold flex items-center justify-center shrink-0" style={{ background: color || "var(--sos-primary-fill)" }}>{initials}</span>
              <span className="min-w-0">
                <span className="block text-[13px] font-semibold truncate" style={{ color: "var(--sos-text-1)" }}>{name}</span>
                <span className="block text-[11px] truncate" style={{ color: "var(--sos-text-3)" }}>{role}{email && email !== name ? ` · ${email}` : ""}</span>
              </span>
            </div>
            <div className="border-t pt-1.5 space-y-0.5" style={{ borderColor: "var(--sos-border)" }}>
              <button type="button" role="menuitem" onClick={go(onSettings)} className={item} style={{ color: "var(--sos-text-1)", background: settingsActive ? "var(--sos-surface-2)" : undefined }}>
                <Settings className="w-4 h-4 shrink-0" strokeWidth={1.75} /> Settings
              </button>
              <button type="button" role="menuitem" onClick={go(onPublicSite)} className={item} style={{ color: "var(--sos-text-1)" }}>
                <ArrowLeft className="w-4 h-4 shrink-0" strokeWidth={1.75} /> Public Website
              </button>
            </div>
            <div className="mt-1.5 border-t pt-2.5 pb-1 px-2.5 flex items-center justify-between gap-2" style={{ borderColor: "var(--sos-border)" }}>
              <span className="text-[12px] font-semibold" style={{ color: "var(--sos-text-2)" }}>Appearance</span>
              <ThemeSwitch />
            </div>
            <div className="mt-1.5 border-t pt-1.5" style={{ borderColor: "var(--sos-border)" }}>
              <button type="button" role="menuitem" onClick={go(onSignOut)} className={item} style={{ color: "var(--sos-danger-text)" }}>
                <LogOut className="w-4 h-4 shrink-0" strokeWidth={1.75} /> Sign out
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

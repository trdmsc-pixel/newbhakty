/** Settings as an index and one open section, so nothing sits at the end of a long scroll. The last open section is remembered for this visit. */
import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Bell, Bot, Cable, CalendarDays, Database, Download, Gauge, Kanban, Mail, Palette, Search, Smartphone, Users, Wallet, type LucideIcon } from "lucide-react";
import "./settings-index.css";

export const SETTINGS = [
  { id: "appearance", label: "Appearance", note: "Workspace, colours, text size", words: "theme dark light density contrast effects aura", icon: Palette },
  { id: "notifications", label: "Notifications", note: "Messages on this device", words: "push phone alerts bell renders", icon: Bell },
  { id: "forecast", label: "Hours and forecast", note: "Working days, buffer, delivery dates", words: "calibration overrun working hours capacity studio", icon: Gauge, owner: true },
  { id: "holidays", label: "Holidays", note: "Days off by region", words: "calendar india us argentina", icon: CalendarDays, owner: true },
  { id: "team", label: "Team", note: "People and what they can see", words: "members roles invite access", icon: Users, owner: true },
  { id: "money", label: "Money", note: "Currency and rates", words: "invoice bank exchange fees", icon: Wallet, owner: true },
  { id: "inputs", label: "Mail and automatic inputs", note: "Gmail, briefs, daily jobs", words: "gmail connect reconnect signature whatsapp automation email accounts", icon: Mail, owner: true },
  { id: "connectors", label: "Connectors", note: "Google, generators, other services", words: "connections google calendar gmail drive notion canva plugins custom sync credits models mcp higgsfield kling connector api servers gemini nova claude chatgpt call antigravity", icon: Cable, owner: true },
  { id: "workspace", label: "Workspace", note: "Defaults, presets, AI presence", words: "prompt studio generation image video engine model aspect resolution preset auto sync glow motion cursor follow phone layout", icon: Kanban },
  { id: "ai", label: "AI control", note: "What each AI may do", words: "nova claude gemini permissions", icon: Bot, owner: true },
  { id: "storage", label: "Storage", note: "Files and space used", words: "disk files usage", icon: Database, owner: true },
  { id: "export", label: "Export data", note: "Take a copy of everything", words: "download backup csv json", icon: Download, owner: true },
  { id: "app", label: "Install the app", note: "On a phone or computer", words: "pwa home screen dock", icon: Smartphone },
] as const satisfies readonly { id: string; label: string; note: string; words: string; icon: LucideIcon; owner?: boolean }[];
export type SettingsId = (typeof SETTINGS)[number]["id"];

const KEY = "sos-settings-open";
/** Opens Settings on a section, from anywhere. */
export const aimSettings = (id: SettingsId) => { try { sessionStorage.setItem(KEY, id); } catch { /* private mode */ } window.dispatchEvent(new CustomEvent("sos:settings", { detail: id })); };
const Open = createContext<{ open: string; seen: ReadonlySet<string> }>({ open: "", seen: new Set() });

export const SettingsIndex: React.FC<{ owner: boolean; children: React.ReactNode }> = ({ owner, children }) => {
  const list = SETTINGS.filter((s) => owner || !("owner" in s));
  const [open, setOpen] = useState<string>(() => {
    if (new URLSearchParams(window.location.search).has("gmail")) return "inputs";
    if (["calendar", "connector"].some((k) => new URLSearchParams(window.location.search).has(k))) return "connectors";
    try { const k = sessionStorage.getItem(KEY); if (list.some((s) => s.id === k)) return k!; } catch { /* private mode */ }
    return "appearance";
  });
  const [inside, setInside] = useState(() => ["gmail", "calendar", "connector"].some((k) => new URLSearchParams(window.location.search).has(k))); // phones: index first, then the section
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set([open]));
  const [find, setFind] = useState("");
  const go = (id: string) => { setOpen(id); setInside(true); setSeen((s) => new Set(s).add(id)); try { sessionStorage.setItem(KEY, id); } catch { /* private mode */ } window.scrollTo({ top: 0 }); };
  useEffect(() => { const f = (e: Event) => go((e as CustomEvent).detail); window.addEventListener("sos:settings", f); return () => window.removeEventListener("sos:settings", f); }, []);
  const q = find.trim().toLowerCase(), shown = list.filter((s) => !q || `${s.label} ${s.note} ${s.words}`.toLowerCase().includes(q));
  const value = useMemo(() => ({ open, seen }), [open, seen]);
  return (
    <div className="set" data-inside={inside || undefined}>
      <div className="set-index">
        <label className="set-find"><Search aria-hidden /><input aria-label="Find a setting" placeholder="Find a setting" value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && shown[0]) go(shown[0].id); }} /></label>
        <nav aria-label="Settings sections">
          {shown.map((s) => <button key={s.id} type="button" aria-current={open === s.id ? "true" : undefined} onClick={() => go(s.id)}><s.icon aria-hidden /><span><b>{s.label}</b><small>{s.note}</small></span></button>)}
          {!shown.length && <p>No setting matches “{find.trim()}”</p>}
        </nav>
      </div>
      <div className="set-open">
        <button type="button" className="set-back" onClick={() => setInside(false)}><ArrowLeft aria-hidden /> All settings</button>
        <Open.Provider value={value}>{children}</Open.Provider>
      </div>
    </div>
  );
};

/** One section. It is first drawn when opened and then kept, so half-typed values survive a look elsewhere. */
export const SettingsSection: React.FC<{ id: SettingsId; children: React.ReactNode }> = ({ id, children }) => {
  const { open, seen } = useContext(Open);
  return seen.has(id) ? <div hidden={open !== id} data-settings={id}>{children}</div> : null;
};

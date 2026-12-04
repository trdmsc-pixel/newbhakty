/**
 * Prompts — the studio's prompt library. Copy a prompt, or copy a ready-made request for Claude,
 * which generates it through the Higgsfield / PixVerse MCP and saves the result back here.
 */
import React, { useMemo, useState } from "react";
import { Check, Copy, ExternalLink, Film, Image as ImageIcon, Search, Sparkles, Wand2 } from "lucide-react";
import { useStudioOS } from "../StudioOSContext";
import { PROMPTS, type StudioPrompt } from "../prompts/library";

const TOOL_LINKS: Record<string, { label: string; href: string }> = {
  higgsfield: { label: "Higgsfield", href: "https://higgsfield.ai" },
  pixverse: { label: "PixVerse", href: "https://app.pixverse.ai" },
};

function fullText(p: StudioPrompt) {
  return p.negative ? `${p.prompt}\n\nNegative: ${p.negative}` : p.prompt;
}
function claudeRequest(p: StudioPrompt) {
  const tool = p.tool === "any" ? "Higgsfield or PixVerse" : TOOL_LINKS[p.tool].label;
  const s = p.settings || {};
  const opts = [s.model && `model ${s.model}`, s.aspect && `aspect ${s.aspect}`, s.duration && `duration ${s.duration}`, s.resolution && `resolution ${s.resolution}`].filter(Boolean).join(", ");
  return `Generate Studio OS prompt ${p.id} (${p.kind}) with the ${tool} MCP${opts ? ` — ${opts}` : ""}, then save the result link back to the Prompts panel.`;
}

const Chip: React.FC<{ children: React.ReactNode; tone?: "muted" | "ok" | "primary" }> = ({ children, tone = "muted" }) => (
  <span className="inline-flex items-center gap-1 h-6 px-2.5 rounded-full text-[11.5px] font-semibold"
    style={tone === "ok" ? { background: "var(--sos-success-bg, #e7f6ec)", color: "var(--sos-success-text, #17663a)" } : tone === "primary" ? { background: "var(--sos-ink)", color: "var(--sos-ink-text)" } : { background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }}>
    {children}
  </span>
);

const CopyBtn: React.FC<{ text: string; label: string; icon?: React.ReactNode; primary?: boolean }> = ({ text, label, icon, primary }) => {
  const [done, setDone] = useState(false);
  return (
    <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1400); } catch { /* clipboard blocked */ } }}
      className="sos-pill-btn h-9 px-3.5 rounded-full text-[13px] font-semibold inline-flex items-center gap-1.5"
      style={primary ? { background: "var(--sos-primary)", color: "#fff" } : { background: "var(--sos-surface-2)", color: "var(--sos-text-1)" }}>
      {done ? <Check className="w-4 h-4" /> : icon || <Copy className="w-4 h-4" />}{done ? "Copied" : label}
    </button>
  );
};

export const PromptsScreen: React.FC = () => {
  const { projects } = useStudioOS() as any;
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<"all" | "image" | "video">("all");
  const [project, setProject] = useState("all");
  const codes = useMemo(() => Array.from(new Set(PROMPTS.map((p) => p.projectCode).filter(Boolean))) as string[], []);
  const projectName = (code?: string) => (projects || []).find((p: any) => p.code === code)?.title || (projects || []).find((p: any) => p.code === code)?.name;
  const list = PROMPTS.filter((p) => (kind === "all" || p.kind === kind) && (project === "all" || p.projectCode === project) &&
    (!q.trim() || `${p.id} ${p.title} ${p.prompt} ${(p.tags || []).join(" ")}`.toLowerCase().includes(q.trim().toLowerCase())))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="sos-display text-[32px] font-semibold" style={{ color: "var(--sos-text-1)" }}>Prompts</h1>
        <p className="text-[14px] mt-1 max-w-2xl" style={{ color: "var(--sos-text-2)" }}>Image and video prompts for each production. Copy a prompt to use anywhere, or copy the request for Claude — it generates through the Higgsfield / PixVerse MCP and saves the result here.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2" style={{ color: "var(--sos-text-3)" }} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search prompts" aria-label="Search prompts" className="w-full h-10 pl-9 pr-3 rounded-full border text-[14px]" style={{ background: "var(--sos-surface)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" }} />
        </label>
        {(["all", "image", "video"] as const).map((k) => (
          <button key={k} type="button" onClick={() => setKind(k)} className="h-10 px-4 rounded-full text-[13px] font-semibold capitalize" style={kind === k ? { background: "var(--sos-ink)", color: "var(--sos-ink-text)" } : { background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }}>{k === "all" ? "All" : `${k}s`}</button>
        ))}
        {codes.length > 0 && (
          <select value={project} onChange={(e) => setProject(e.target.value)} aria-label="Project" className="h-10 px-3 rounded-full border text-[13px]" style={{ background: "var(--sos-surface)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" }}>
            <option value="all">All projects</option>
            {codes.map((c) => <option key={c} value={c}>{c}{projectName(c) ? ` · ${projectName(c)}` : ""}</option>)}
          </select>
        )}
      </div>

      {list.length === 0 ? (
        <div className="sos-card p-10 text-center space-y-2">
          <Sparkles className="w-6 h-6 mx-auto" style={{ color: "var(--sos-primary)" }} />
          <p className="text-[16px] font-semibold" style={{ color: "var(--sos-text-1)" }}>{PROMPTS.length ? "No prompts match" : "No prompts yet"}</p>
          <p className="text-[13.5px] max-w-md mx-auto" style={{ color: "var(--sos-text-2)" }}>Ask Claude to write prompts for a project (e.g. “write 6 video prompts for TCS-014”). They’re pushed here, ready to copy or generate.</p>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {list.map((p) => (
            <article key={p.id} className="sos-card p-5 space-y-3 min-w-0">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[11.5px] font-semibold tracking-wide sos-tabular" style={{ color: "var(--sos-text-3)" }}>{p.id}{p.projectCode ? ` · ${p.projectCode}${projectName(p.projectCode) ? ` ${projectName(p.projectCode)}` : ""}` : ""}</p>
                  <h2 className="text-[16px] font-semibold truncate" style={{ color: "var(--sos-text-1)" }}>{p.title}</h2>
                </div>
                <Chip tone={p.status === "generated" ? "ok" : p.status === "ready" ? "primary" : "muted"}>{p.status}</Chip>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Chip>{p.kind === "video" ? <Film className="w-3.5 h-3.5" /> : <ImageIcon className="w-3.5 h-3.5" />}{p.kind}</Chip>
                <Chip>{p.tool === "any" ? "Any tool" : TOOL_LINKS[p.tool].label}</Chip>
                {p.settings?.model && <Chip>{p.settings.model}</Chip>}
                {p.settings?.aspect && <Chip>{p.settings.aspect}</Chip>}
                {p.settings?.duration && <Chip>{p.settings.duration}</Chip>}
                {p.settings?.resolution && <Chip>{p.settings.resolution}</Chip>}
              </div>
              <pre className="whitespace-pre-wrap break-words text-[13px] leading-relaxed rounded-[14px] p-3.5 max-h-56 overflow-auto" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-1)", fontFamily: "inherit" }}>{p.prompt}</pre>
              {p.negative && <p className="text-[12.5px]" style={{ color: "var(--sos-text-3)" }}><span className="font-semibold">Avoid:</span> {p.negative}</p>}
              {!!p.results?.length && (
                <div className="flex flex-wrap gap-2">
                  {p.results.map((r, i) => (
                    <a key={i} href={r.url} target="_blank" rel="noopener noreferrer" className="block w-24 h-24 rounded-[12px] overflow-hidden border" style={{ borderColor: "var(--sos-border)", background: "var(--sos-surface-2)" }} title={r.note || `Result ${i + 1}`}>
                      {r.kind === "image" ? <img src={r.url} alt={`${p.title} result ${i + 1}`} className="w-full h-full object-cover" loading="lazy" /> : <video src={r.url} muted playsInline preload="metadata" className="w-full h-full object-cover" />}
                    </a>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <CopyBtn text={fullText(p)} label="Copy prompt" primary />
                <CopyBtn text={claudeRequest(p)} label="Copy for Claude" icon={<Wand2 className="w-4 h-4" />} />
                {p.tool !== "any" && (
                  <a href={TOOL_LINKS[p.tool].href} target="_blank" rel="noopener noreferrer" className="h-9 px-3 rounded-full text-[13px] font-semibold inline-flex items-center gap-1.5" style={{ color: "var(--sos-text-2)" }}>
                    Open {TOOL_LINKS[p.tool].label}<ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
};

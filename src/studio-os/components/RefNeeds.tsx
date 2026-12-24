/**
 * "References to attach" — the list Claude pushes with each prompt (which character sheets, locations,
 * props, costumes… this shot needs). Each item is matched to the project's Media (references first),
 * so it can be attached in one click, or all at once.
 */
import React, { useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Box, Check, ChevronDown, Copy, Image as ImageIcon, Layers, MapPin, Paperclip, Shirt, Sparkles, User } from "lucide-react";
import type { PromptRef } from "../prompts/models";
import type { LibItem } from "./MediaLibrary";
import { isVideoUrl } from "./MediaLibrary";
import { PreviewImg } from "../../components/PreviewImg";

export interface RefNeed { key?: string; name: string; kind?: string; type?: "image" | "video" | "audio"; note?: string }

const KIND: Record<string, { icon: React.ElementType; label: string; tint: string }> = {
  character: { icon: User, label: "Character", tint: "var(--sos-brand)" },
  location: { icon: MapPin, label: "Location", tint: "#0E7490" },
  environment: { icon: MapPin, label: "Environment", tint: "#0E7490" },
  prop: { icon: Box, label: "Prop", tint: "#B45309" },
  costume: { icon: Shirt, label: "Costume", tint: "#BE185D" },
  style: { icon: Sparkles, label: "Style", tint: "#7C3AED" },
  other: { icon: Layers, label: "Reference", tint: "#475467" },
};
const STOP = new Set("the a an of and with for ref reference image photo sheet version v1 v2 final new use in on at to from".split(" "));
const toks = (s: string) => ((s.toLowerCase().replace(/@/g, " ").replace(/[_\-–—/|·.,()]+/g, " ").match(/[a-z0-9]+/g) || []) as string[]).filter((t) => t.length > 1 && !STOP.has(t));

/** Best Media match for a needed reference (references first, then newest). */
export function matchNeed(need: RefNeed, lib: LibItem[]): LibItem | null {
  const want = toks(need.name);
  if (!want.length) return null;
  let best: { it: LibItem; score: number } | null = null;
  for (const it of lib) {
    if (need.type === "video" ? !isVideoUrl(it.url, it.kind) : need.type !== "audio" && isVideoUrl(it.url, it.kind)) continue;
    const have = new Set(toks(`${it.label || ""} ${it.promptTitle || ""} ${it.promptCode || ""}`));
    const hit = want.filter((t) => have.has(t)).length;
    if (!hit) continue;
    const score = hit / want.length + (it.ref ? 0.35 : 0) + (it.label ? 0.1 : 0);
    if (hit / want.length >= 0.5 && (!best || score > best.score)) best = { it, score };
  }
  return best?.it || null;
}

const sameUrl = (a?: string, b?: string) => !!a && !!b && a.split("?")[0] === b.split("?")[0];

export const RefNeeds: React.FC<{
  needs: RefNeed[]; refs: PromptRef[]; library: LibItem[];
  onAttach: (next: PromptRef[]) => void;
}> = ({ needs, refs, library, onAttach }) => {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const rows = useMemo(() => needs.map((n, i) => {
    const key = (n.key || "").replace(/^@/, "").toLowerCase();
    const attached = refs.find((r) => (key && r.key === key && (r.url || r.media_id)) || (r.label && toks(r.label).join(" ") === toks(n.name).join(" ")));
    const match = attached ? null : matchNeed(n, library);
    return { n, i, key, attached, match };
  }), [needs, refs, library]);
  if (!needs.length) return null;
  const done = rows.filter((r) => r.attached).length;
  const ready = rows.filter((r) => !r.attached && r.match);

  const nextKey = (list: PromptRef[], type: "image" | "video" | "audio", want?: string) => {
    if (want && /^(image|video|audio)\d+$/.test(want) && !list.some((r) => r.key === want)) return want;
    let i = 1;
    while (list.some((r) => r.key === `${type}${i}`)) i++;
    return `${type}${i}`;
  };
  const attach = (targets: typeof rows) => {
    let list = [...refs];
    for (const r of targets) {
      if (!r.match) continue;
      const type = r.n.type || (isVideoUrl(r.match.url, r.match.kind) ? "video" : "image");
      if (list.some((x) => sameUrl(x.url, r.match!.url) && x.key === r.key)) continue;
      // replace an empty slot with the same key, else add
      list = list.filter((x) => !(x.key === r.key && !x.url && !x.media_id));
      list.push({ key: nextKey(list, type, r.key), type, url: r.match.url, label: r.n.name, source: "studio" } as PromptRef);
    }
    onAttach(list);
  };
  const copyList = async () => {
    const t = needs.map((n) => `${n.key ? `@${n.key.replace(/^@/, "")} — ` : ""}${n.name}${n.note ? ` (${n.note})` : ""}`).join("\n");
    try { await navigator.clipboard.writeText(t); setCopied(true); setTimeout(() => setCopied(false), 1400); } catch { /* */ }
  };

  // Nothing left to attach → nothing to show (the editor and From media cover changes).
  if (done === needs.length) return null;
  return (
    <div className="mt-3 rounded-2xl overflow-hidden" style={{ border: "1px solid color-mix(in srgb, var(--sos-primary) 22%, var(--sos-border))", background: "color-mix(in srgb, var(--sos-primary) 4%, var(--sos-surface))" }}>
      <div className="flex items-center gap-2 px-3 py-2.5">
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="sos-refneeds-toggle flex items-center gap-2 min-w-0 flex-1 text-left rounded-xl">
          <span className="w-7 h-7 rounded-lg grid place-items-center shrink-0" style={{ background: "var(--sos-violet-soft)", color: "var(--sos-primary)" }}><Paperclip className="w-3.5 h-3.5" /></span>
          <span className="min-w-0">
            <span className="block text-[13px] font-bold" style={{ color: "var(--sos-text-1)" }}>References to attach</span>
            <span className="block text-[11.5px] font-semibold truncate" style={{ color: done === needs.length ? "var(--sos-ok-text)" : "var(--sos-text-3)" }}>
              {done === needs.length ? `All ${needs.length} attached` : `${done} of ${needs.length} attached${ready.length ? ` · ${ready.length} in Media` : ""}`}
            </span>
          </span>
          <ChevronDown className={`w-4 h-4 ml-1 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} style={{ color: "var(--sos-text-3)" }} />
        </button>
        <button type="button" onClick={copyList} className="h-7 px-2.5 rounded-full text-[11.5px] font-semibold inline-flex items-center gap-1" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }} title="Copy the list">
          {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}<span className="hidden sm:inline">{copied ? "Copied" : "Copy"}</span>
        </button>
        {ready.length > 0 && (
          <button type="button" onClick={() => attach(ready)} className="h-7 px-3 rounded-full text-[11.5px] font-bold inline-flex items-center gap-1" style={{ background: "var(--sos-primary-fill)", color: "#fff" }}>
            <Paperclip className="w-3 h-3" /> Attach {ready.length === 1 ? "1" : `all ${ready.length}`}
          </button>
        )}
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.ul initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.22 }} className="overflow-hidden px-2 pb-2 grid grid-cols-[minmax(0,1fr)] gap-1.5">
            {rows.map(({ n, i, key, attached, match }) => {
              const k = KIND[(n.kind || "other").toLowerCase()] || KIND.other;
              const I = k.icon;
              const thumb = attached?.url || match?.url;
              return (
                <li key={i} className="flex items-center gap-2.5 rounded-xl p-2" style={{ background: "var(--sos-surface)", border: "1px solid var(--sos-border)" }}>
                  <span className="relative w-11 h-11 rounded-lg overflow-hidden shrink-0" style={{ background: "var(--sos-surface-2)" }}>
                    {thumb && !isVideoUrl(thumb) ? <PreviewImg url={thumb} width={88} className="w-full h-full" />
                      : <span className="w-full h-full grid place-items-center" style={{ color: k.tint }}>{thumb ? <ImageIcon className="w-4 h-4" /> : <I className="w-4 h-4" />}</span>}
                    {attached && <span className="absolute bottom-0.5 right-0.5 w-4 h-4 rounded-full grid place-items-center" style={{ background: "var(--sos-ok-text, #12B76A)", color: "#fff" }}><Check className="w-2.5 h-2.5" /></span>}
                  </span>
                  <span className="min-w-0 flex-1 overflow-hidden">
                    <span className="flex items-center gap-1.5 min-w-0 overflow-hidden whitespace-nowrap">
                      {(attached?.key || key) && <span className="text-[10.5px] font-extrabold sos-tabular px-1.5 rounded" style={{ background: "var(--sos-violet-soft)", color: "var(--sos-primary)" }}>@{attached?.key || key}</span>}
                      <span className="text-[10.5px] font-bold uppercase tracking-wide" style={{ color: k.tint }}>{k.label}</span>
                    </span>
                    <span className="block text-[12.5px] font-semibold leading-snug truncate" style={{ color: "var(--sos-text-1)" }} title={n.name}>{n.name}</span>
                    {n.note && <span className="block text-[11px] leading-snug truncate" style={{ color: "var(--sos-text-3)" }} title={n.note}>{n.note}</span>}
                  </span>
                  {attached ? <span className="text-[11px] font-bold shrink-0" style={{ color: "var(--sos-ok-text)" }}>Attached</span>
                    : match ? <button type="button" onClick={() => attach([{ n, i, key, attached, match }])} className="h-7 px-2.5 rounded-full text-[11px] font-bold shrink-0" style={{ background: "var(--sos-violet-soft)", color: "var(--sos-primary)" }} title={`From ${match.promptCode}${match.label ? ` · ${match.label}` : ""}`}>Attach</button>
                    : <span className="text-[11px] font-semibold shrink-0 whitespace-nowrap" style={{ color: "var(--sos-warn-text)" }}>Not in Media</span>}
                </li>
              );
            })}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
};

import React, { useState } from "react";
import { PAGE_SECTIONS } from "../../home/schema";
import { studioPages } from "../../home/studioPages";
import { Select } from "./Select";
import { TextInput } from "./TextInput";

/** Section and page addresses the website really has. */
const PLACES = [
  { value: "#top", label: "Top of the homepage" },
  ...PAGE_SECTIONS.map((s) => ({ value: `#${s.id}`, label: s.label })).filter((s) => ["#work", "#services", "#process", "#about", "#contact", "#faq"].includes(s.value)),
  { value: "/", label: "Homepage" },
  { value: "/brand-films", label: "Brand films" },
  { value: "/ai-commercials", label: "AI commercials" },
  { value: "/product-videos", label: "Product videos" },
  { value: "/trailers", label: "Trailers" },
  { value: "/epic-cinema", label: "Epic cinema" },
  { value: "/for-agencies", label: "For agencies" },
  ...studioPages.map((p) => ({ value: p.path as string, label: `${p.label} page` })),
  { value: "/portal", label: "Client portal" },
  { value: "/privacy", label: "Privacy" },
  { value: "/terms", label: "Terms" },
  { value: "/refunds", label: "Refunds" },
].map((p) => ({ ...p, meta: p.value }));
const OTHER = "__other";

/** Pick where a link goes instead of typing it. Any other web address still works. */
export const LinkField: React.FC<{ value: string; onChange: (v: string) => void; id?: string; label?: string }> = ({ value, onChange, id, label = "Link" }) => {
  const known = PLACES.some((p) => p.value === value);
  const [typing, setTyping] = useState(false);
  const other = typing || (!!value && !known);
  return (
    <div className="space-y-2">
      <Select
        ariaLabel={label}
        value={other ? OTHER : value}
        onChange={(v) => { if (v === OTHER) { setTyping(true); return; } setTyping(false); onChange(v); }}
        options={[...(value ? [] : [{ value: "", label: "Choose where it goes" }]), ...PLACES, { value: OTHER, label: "Another web address…" }]}
        compact
      />
      {other && <TextInput id={id} aria-label={`${label}: web address`} value={value} onChange={(e) => onChange(e.target.value)} placeholder="https://…" className="!h-10" />}
    </div>
  );
};

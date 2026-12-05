/** Small shared pieces for the Money tabs (sos-* tokens, phone-first). */
import React, { useState } from "react";
import { FlaskConical, Loader2, X } from "lucide-react";
import { MoneyClient, Receipt, ReceiptStatus, STATUS_CHIP, STATUS_LABEL } from "./data";

export const inputCls = "w-full h-11 px-3.5 rounded-[14px] border text-[14px]";
export const inputStyle: React.CSSProperties = { background: "var(--sos-surface-2)", borderColor: "var(--sos-border)", color: "var(--sos-text-1)" };

export const Field: React.FC<{ label: string; children: React.ReactNode; className?: string; hint?: string }> = ({ label, children, className = "", hint }) => (
  <label className={`block space-y-1 ${className}`}>
    <span className="text-[12px] font-semibold" style={{ color: "var(--sos-text-2)" }}>
      {label}
    </span>
    {children}
    {hint && (
      <span className="block text-[11px]" style={{ color: "var(--sos-text-3)" }}>
        {hint}
      </span>
    )}
  </label>
);

export const Btn: React.FC<React.ButtonHTMLAttributes<HTMLButtonElement> & { kind?: "primary" | "ghost" | "quiet"; busy?: boolean; icon?: React.ReactNode }> = ({
  kind = "ghost",
  busy,
  icon,
  children,
  className = "",
  style,
  ...rest
}) => (
  <button
    type="button"
    {...rest}
    disabled={rest.disabled || busy}
    className={`sos-pill-btn px-4 min-h-[44px] text-[14px] font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 ${kind === "ghost" ? "border" : ""} ${className}`}
    style={{
      ...(kind === "primary"
        ? { background: "var(--sos-primary-fill)", color: "#fff" }
        : kind === "ghost"
          ? { borderColor: "var(--sos-border)", color: "var(--sos-text-1)", background: "var(--sos-surface)" }
          : { color: "var(--sos-primary)" }),
      ...style,
    }}
  >
    {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : icon}
    {children}
  </button>
);

export const Modal: React.FC<{ title: string; sub?: string; onClose: () => void; children: React.ReactNode; wide?: boolean }> = ({ title, sub, onClose, children, wide }) => (
  <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/40 backdrop-blur-[2px] p-0 md:p-4" onClick={onClose}>
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className={`w-full ${wide ? "md:max-w-2xl" : "md:max-w-lg"} max-h-[92vh] overflow-y-auto rounded-t-[28px] md:rounded-[28px] p-6 shadow-2xl border space-y-4`}
      style={{ background: "var(--sos-surface)", borderColor: "var(--sos-border)" }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="sos-display text-[18px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
            {title}
          </h3>
          {sub && (
            <p className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>
              {sub}
            </p>
          )}
        </div>
        <button type="button" onClick={onClose} className="w-11 h-11 rounded-full flex items-center justify-center shrink-0" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }} aria-label="Close">
          <X className="w-4 h-4" />
        </button>
      </div>
      {children}
    </div>
  </div>
);

/** Right-hand side panel (full screen on phones). */
export const Drawer: React.FC<{ title: string; sub?: React.ReactNode; onClose: () => void; children: React.ReactNode }> = ({ title, sub, onClose, children }) => (
  <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={onClose}>
    <aside
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="w-full md:max-w-[480px] h-full overflow-y-auto p-5 md:p-6 shadow-2xl border-l space-y-5"
      style={{ background: "var(--sos-surface)", borderColor: "var(--sos-border)" }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="sos-display text-[18px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
            {title}
          </h3>
          {sub && (
            <div className="text-[12px]" style={{ color: "var(--sos-text-3)" }}>
              {sub}
            </div>
          )}
        </div>
        <button type="button" onClick={onClose} className="w-11 h-11 rounded-full flex items-center justify-center shrink-0" style={{ background: "var(--sos-surface-2)", color: "var(--sos-text-2)" }} aria-label="Close">
          <X className="w-4 h-4" />
        </button>
      </div>
      {children}
    </aside>
  </div>
);

export const StatusPill: React.FC<{ status: ReceiptStatus }> = ({ status }) => (
  <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap" style={{ background: STATUS_CHIP[status].bg, color: STATUS_CHIP[status].text }}>
    {STATUS_LABEL[status]}
  </span>
);

export const Pill: React.FC<{ children: React.ReactNode; tone?: "grey" | "green" | "amber" | "violet" | "blue" | "red"; title?: string }> = ({ children, tone = "grey", title }) => {
  const t = {
    grey: { bg: "#F1F2F4", text: "#4B5260" },
    green: { bg: "#E7F7EE", text: "#17663F" },
    amber: { bg: "#FFF1E6", text: "#9A3412" },
    violet: { bg: "var(--sos-violet-soft)", text: "var(--sos-primary)" },
    blue: { bg: "#E8F0FF", text: "#1D4FD8" },
    red: { bg: "#FDECEC", text: "#B42318" },
  }[tone];
  return (
    <span title={title} className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap" style={{ background: t.bg, color: t.text }}>
      {children}
    </span>
  );
};

export const DemoBadge: React.FC = () => (
  <Pill tone="amber" title="Demo client: used for testing, never counted as real money">
    <FlaskConical className="w-3 h-3" /> Demo
  </Pill>
);

/** Client name that respects is_confidential: hidden until tapped. */
export const ClientName: React.FC<{ client: MoneyClient | null | undefined; fallback?: string; className?: string; strong?: boolean }> = ({ client, fallback = "Unknown", className = "", strong }) => {
  const [show, setShow] = useState(false);
  if (!client) return <span className={className}>{fallback}</span>;
  const hidden = client.is_confidential && !show;
  return (
    <span className={`inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 min-w-0 max-w-full ${className}`}>
      {hidden ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setShow(true);
          }}
          className="underline decoration-dotted underline-offset-2"
          style={{ color: "var(--sos-text-2)" }}
          title="Confidential client: tap to show the name"
        >
          Confidential client
        </button>
      ) : (
        <span className={`truncate ${strong ? "font-semibold" : ""}`}>{client.name}</span>
      )}
      {client.is_demo && <DemoBadge />}
    </span>
  );
};

/** Masks a payer label that names a confidential client. */
export function payerText(r: Receipt, client: MoneyClient | null | undefined) {
  if (client?.is_confidential) return "Confidential payer";
  return r.payer_label || r.narration || "Unknown payer";
}

export const Card: React.FC<{ title?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; className?: string }> = ({ title, action, children, className = "" }) => (
  <section className={`sos-card p-4 md:p-5 ${className}`}>
    {(title || action) && (
      <div className="flex items-center justify-between gap-3 mb-3">
        {title && (
          <h3 className="text-[15px] font-semibold" style={{ color: "var(--sos-text-1)" }}>
            {title}
          </h3>
        )}
        {action}
      </div>
    )}
    {children}
  </section>
);

export const Empty: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="p-6 text-center text-[13px]" style={{ color: "var(--sos-text-3)" }}>
    {children}
  </p>
);

export const Segmented = <T extends string>({ value, options, onChange, label }: { value: T; options: { v: T; l: React.ReactNode }[]; onChange: (v: T) => void; label: string }) => (
  <div className="inline-flex p-1 rounded-full max-w-full overflow-x-auto" style={{ background: "var(--sos-surface-2)" }} role="tablist" aria-label={label}>
    {options.map((o) => (
      <button
        key={o.v}
        type="button"
        role="tab"
        aria-selected={value === o.v}
        onClick={() => onChange(o.v)}
        className="px-4 min-h-[40px] rounded-full text-[13px] font-medium whitespace-nowrap"
        style={{ background: value === o.v ? "var(--sos-ink)" : "transparent", color: value === o.v ? "var(--sos-ink-text)" : "var(--sos-text-2)" }}
      >
        {o.l}
      </button>
    ))}
  </div>
);

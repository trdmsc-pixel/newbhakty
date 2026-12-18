/**
 * Themed replacements for window.confirm / window.prompt — used across the admin,
 * Studio OS and the client portal. Promise based:
 *   if (!(await askConfirm("Delete this?"))) return;
 *   const v = await askPrompt("Name this view", "Default");
 *   const c = await askChoice({ title, message, choices: [{ id, label, tone }] });
 * The first line of the message becomes the title; the rest is the body.
 */
import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { AlertTriangle, HelpCircle, Info, Sparkles, Trash2 } from "lucide-react";

type Tone = "danger" | "primary" | "neutral";
export interface Choice {
  id: string;
  label: string;
  tone?: Tone;
  hint?: string;
}
interface Opts {
  title?: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: Tone;
  input?: { value?: string; placeholder?: string };
  choices?: Choice[];
  /** OK-only notice (replaces window.alert). */
  alert?: boolean;
  icon?: "sparkles" | "info";
}

const DANGER = /\b(delete|remove|revoke|reset|disconnect|discard|decline|scrap|lost|cancel this|turn off|free up|unlink)\b/i;

function isDark() {
  if (typeof document === "undefined") return false;
  return !!document.querySelector(".studio-os-dark, .tcs-admin-dark") || document.documentElement.classList.contains("dark");
}

function split(text: string) {
  const t = String(text ?? "").trim();
  const [first, ...rest] = t.split(/\n+/);
  return { title: first, message: rest.join("\n").trim() };
}

const Dialog: React.FC<{ o: Opts; done: (v: any) => void }> = ({ o, done }) => {
  const [val, setVal] = useState(o.input?.value ?? "");
  const [show, setShow] = useState(false);
  const okRef = useRef<HTMLButtonElement>(null);
  const inRef = useRef<HTMLInputElement>(null);
  const tone: Tone = o.tone || (DANGER.test(`${o.title} ${o.confirmLabel || ""}`) ? "danger" : "primary");
  const close = (v: any) => {
    setShow(false);
    setTimeout(() => done(v), 160);
  };
  const cancelValue = o.input ? null : o.choices ? null : false;
  const okValue = () => (o.input ? val : true);
  useEffect(() => {
    requestAnimationFrame(() => setShow(true));
    setTimeout(() => (o.input ? inRef.current?.focus() : okRef.current?.focus()), 30);
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close(cancelValue);
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const okLabel = o.confirmLabel || (o.alert ? "OK" : o.input ? "Save" : tone === "danger" ? (/remove/i.test(o.title || "") ? "Remove" : /delete/i.test(o.title || "") ? "Delete" : "Confirm") : "Confirm");
  const Icon = o.icon === "sparkles" ? Sparkles : o.icon === "info" || o.alert ? Info : tone === "danger" ? (/delete|remove/i.test(o.title || "") ? Trash2 : AlertTriangle) : HelpCircle;
  return (
    <div className={`tcs-dlg ${isDark() ? "tcs-dlg-dark" : ""} ${show ? "is-in" : ""}`} onMouseDown={(e) => e.target === e.currentTarget && close(cancelValue)}>
      <div className="tcs-dlg__card" role="alertdialog" aria-modal="true" aria-labelledby="tcs-dlg-title">
        <span className="tcs-dlg__sheen" aria-hidden />
        <div className={`tcs-dlg__icon tcs-dlg__icon--${tone}`}>
          <Icon className="w-5 h-5" />
        </div>
        <h2 id="tcs-dlg-title" className="tcs-dlg__title">{o.title}</h2>
        {o.message ? <p className="tcs-dlg__msg">{o.message}</p> : null}
        {o.input ? (
          <input
            ref={inRef}
            className="tcs-dlg__input"
            value={val}
            placeholder={o.input.placeholder}
            onChange={(e) => setVal(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && close(okValue())}
          />
        ) : null}
        {o.choices ? (
          <div className="tcs-dlg__choices">
            {o.choices.map((c, i) => (
              <button key={c.id} ref={i === 0 ? okRef : undefined} type="button" className={`tcs-dlg__choice tcs-dlg__btn--${c.tone || "neutral"}`} onClick={() => close(c.id)}>
                <span className="tcs-dlg__choice-label">{c.label}</span>
                {c.hint ? <span className="tcs-dlg__choice-hint">{c.hint}</span> : null}
              </button>
            ))}
            <button type="button" className="tcs-dlg__btn tcs-dlg__btn--ghost" onClick={() => close(null)}>
              {o.cancelLabel || "Cancel"}
            </button>
          </div>
        ) : (
          <div className="tcs-dlg__row">
            {!o.alert && (
              <button type="button" className="tcs-dlg__btn tcs-dlg__btn--ghost" onClick={() => close(cancelValue)}>
                {o.cancelLabel || "Cancel"}
              </button>
            )}
            <button ref={okRef} type="button" className={`tcs-dlg__btn tcs-dlg__btn--${tone}`} onClick={() => close(okValue())}>
              {okLabel}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

function open<T>(o: Opts): Promise<T> {
  return new Promise((resolve) => {
    const host = document.createElement("div");
    // Inside Studio OS, the dialog takes the active theme's colours (it is mounted outside the themed root).
    const themed = document.querySelector<HTMLElement>(".studio-os-root");
    if (themed) {
      const cs = getComputedStyle(themed);
      for (const k of ["--sos-grad", "--sos-glow", "--sos-primary", "--sos-primary-fill", "--sos-on-primary", "--sos-surface", "--sos-surface-2", "--sos-text-1", "--sos-text-2", "--sos-border", "--sos-accent-1", "--sos-accent-2", "--sos-accent-3"]) {
        const v = cs.getPropertyValue(k).trim();
        if (v) host.style.setProperty(k, v);
      }
      host.className = "tcs-dlg-themed";
    }
    document.body.appendChild(host);
    const root = createRoot(host);
    root.render(
      <Dialog
        o={o}
        done={(v) => {
          root.unmount();
          host.remove();
          resolve(v);
        }}
      />
    );
  });
}

/** Themed confirm. Accepts the same text you'd give window.confirm, or options. */
export function askConfirm(text: string | Opts): Promise<boolean> {
  const o = typeof text === "string" ? split(text) : { ...(text.title ? {} : split(text.message || "")), ...text };
  return open<boolean>(o).then(Boolean);
}

/** Themed prompt. Resolves to the text, or null if cancelled. */
export function askPrompt(text: string, value = "", extra: Partial<Opts> = {}): Promise<string | null> {
  return open<string | null>({ ...split(text), input: { value }, tone: "primary", ...extra });
}

/** Several labelled choices. Resolves to the chosen id, or null if cancelled. */
export function askChoice(o: { title: string; message?: string; choices: Choice[] }): Promise<string | null> {
  return open<string | null>({ ...o, tone: "primary" });
}

/** Themed notice with a single OK (replaces window.alert). */
export function askAlert(text: string, extra: Partial<Opts> = {}): Promise<void> {
  return open<boolean>({ ...split(text), alert: true, tone: "primary", ...extra }).then(() => undefined);
}

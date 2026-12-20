import React, { useEffect, useRef, useState } from "react";
import type { Home } from "../useHome";
import { whatsappLink } from "../useHome";
import { getConsent, newEventId, readAttribution, readCookie, track } from "../tracking";
import { supabase, isSupabaseConfigured } from "../../lib/supabase";
import { IconArrow, IconWhatsApp } from "./Media";
import { ThemedSelect } from "../../components/ThemedSelect";

const COUNTRY_CODES: [string, string][] = [
  ["IN", "+91"], ["US", "+1"], ["GB", "+44"], ["AE", "+971"], ["SG", "+65"], ["AU", "+61"], ["CA", "+1"], ["DE", "+49"],
  ["FR", "+33"], ["NL", "+31"], ["IE", "+353"], ["IT", "+39"], ["ES", "+34"], ["AR", "+54"], ["BR", "+55"], ["MX", "+52"],
  ["ZA", "+27"], ["NZ", "+64"], ["SA", "+966"], ["QA", "+974"], ["MY", "+60"], ["JP", "+81"], ["NP", "+977"], ["LK", "+94"],
  ["BD", "+880"], ["CH", "+41"], ["SE", "+46"], ["HK", "+852"],
];

const inIndia = () => {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    return tz === "Asia/Kolkata" || tz === "Asia/Calcutta" || /-IN$/i.test(navigator.language || "");
  } catch {
    return false;
  }
};

/** Rough lower-bound value for the Pixel Lead event. */
const budgetValue = (label: string, currency: "INR" | "USD"): number | undefined => {
  const m = label.replace(/,/g, "").match(/(\d+(?:\.\d+)?)/);
  if (!m) return undefined;
  const x = parseFloat(m[1]);
  if (currency === "INR") return /lakh|l\b|L\b/i.test(label) ? x * 100000 : /cr/i.test(label) ? x * 10000000 : x;
  return /k/i.test(label) ? x * 1000 : x;
};

interface Props {
  h: Home;
  preset: { type: string; n: number } | null;
  heroVariant: string;
  lane: string;
  onWatchReel: () => void;
  onSuccess: () => void;
  /** Exercises the real client validation without writes, outbound actions, or tracking. */
  preview?: boolean;
}

export const LeadForm: React.FC<Props> = ({ h, preset, heroVariant, lane, onWatchReel, onSuccess, preview = false }) => {
  const types = h.list("hp_form_types");
  const budgets = (h.items("hp_form_budgets") as { inr: string; usd: string }[]);
  const timelines = h.list("hp_form_timelines");
  const hearOpts = h.list("hp_form_hear");
  const oneStep = !h.b("hp_form_two_step");
  const showPhone = h.b("hp_form_show_phone");
  const reqPhone = h.b("hp_form_req_phone");
  const showCompany = h.b("hp_form_show_company");
  const reqCompany = h.b("hp_form_req_company");
  const showRef = h.b("hp_form_show_ref");
  const showHear = h.b("hp_form_show_hear") && hearOpts.length > 0;

  const [step, setStep] = useState<1 | 2>(1);
  const [type, setType] = useState("");
  const [budget, setBudget] = useState(-1);
  const [timeline, setTimeline] = useState("");
  const [currency, setCurrency] = useState<"INR" | "USD">(() => {
    const mode = h.s("hp_form_currency");
    return mode === "INR" || mode === "USD" ? mode : inIndia() ? "INR" : "USD";
  });
  const [f, setF] = useState({ name: "", email: "", cc: h.s("hp_form_default_cc") || "+91", phone: "", company: "", brief: "", ref: "", hear: "", website: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [testError, setTestError] = useState("");
  const [done, setDone] = useState(false);
  const startedRef = useRef(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (preset?.type) {
      const match = types.find((t) => t.toLowerCase() === preset.type.toLowerCase());
      if (match) setType(match);
      setStep(1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset?.n]);

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    setF((p) => ({ ...p, [k]: e.target.value }));
    if (errors[k]) setErrors((p) => ({ ...p, [k]: "" }));
  };

  const budgetLabel = budget >= 0 && budgets[budget] ? (currency === "INR" ? budgets[budget].inr : budgets[budget].usd) : "";
  const budgetBoth = budget >= 0 && budgets[budget] ? (budgets[budget].inr === budgets[budget].usd ? budgets[budget].inr : `${budgets[budget].inr} / ${budgets[budget].usd}`) : "";

  const goStep2 = () => {
    if (!type) {
      setErrors({ type: h.s("hp_form_err_type") });
      rootRef.current?.querySelector<HTMLInputElement>('input[name="hp-type"]')?.focus();
      return;
    }
    setErrors({});
    setStep(2);
    if (!preview && !startedRef.current) {
      startedRef.current = true;
      track("InitiateCheckout", { content_name: "Project brief", content_category: type, hero_variant: heroVariant, lane });
    }
    requestAnimationFrame(() => rootRef.current?.querySelector<HTMLInputElement>("#hp-name")?.focus());
  };

  const validate = () => {
    const e: Record<string, string> = {};
    if (oneStep && !type) e.type = h.s("hp_form_err_type");
    if (!f.name.trim()) e.name = h.s("hp_form_err_name");
    if (!/^\S+@\S+\.\S{2,}$/.test(f.email.trim())) e.email = h.s("hp_form_err_email");
    if (showPhone && ((reqPhone && !f.phone.trim()) || (f.phone.trim() && f.phone.replace(/\D/g, "").length < 6))) e.phone = h.s("hp_form_err_phone");
    if (showCompany && reqCompany && !f.company.trim()) e.company = h.s("hp_form_err_company");
    if (f.brief.trim().length < 10) e.brief = h.s("hp_form_err_brief");
    if (showRef && f.ref.trim() && !/^https?:\/\/\S+\.\S+/i.test(f.ref.trim())) e.ref = h.s("hp_form_err_ref");
    setErrors(e);
    const first = Object.keys(e)[0];
    if (first) rootRef.current?.querySelector<HTMLElement>(`#hp-${first}`)?.focus();
    return !first;
  };

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (step === 1 && !oneStep) return goStep2();
    if (busy || !validate()) return;
    setBusy(true);
    setFailed(false);
    setTestError("");
    const phone = f.phone.trim() ? `${f.cc} ${f.phone.trim()}` : "";
    if (preview) {
      try {
        const { adminAuthHeaders } = await import("../../lib/adminAuth");
        const res = await fetch("/api/admin/lead/test", {
          method: "POST",
          headers: { ...await adminAuthHeaders(), "Content-Type": "application/json" },
          body: JSON.stringify({
            name: f.name.trim(), email: f.email.trim(), company: f.company.trim(), brief: f.brief.trim(), phone,
            reference_url: f.ref.trim(), heard_from: f.hear, project_type: type, budget: budgetBoth, currency, timeline,
            page_url: window.location.origin + "/", website: f.website,
          }),
        });
        const check = await res.json().catch(() => null);
        if (!res.ok || check?.dryRun !== true) {
          setTestError(res.status === 401 ? "Admin session expired. Sign in again to test the form." : check?.error || "The lead test could not reach the server. No lead was sent.");
          return;
        }
        setDone(true);
        onSuccess();
      } catch {
        setTestError("The lead test could not reach the server. No lead was sent.");
      } finally { setBusy(false); }
      return;
    }
    const eventId = newEventId();
    const attribution = { ...readAttribution(), hero_variant: heroVariant, lane, consent: getConsent(), fbp: readCookie("_fbp"), fbc: readCookie("_fbc") };
    const payload = {
      name: f.name.trim(),
      email: f.email.trim(),
      phone,
      company: f.company.trim(),
      brief: f.brief.trim(),
      reference_url: f.ref.trim(),
      heard_from: f.hear,
      project_type: type,
      budget: budgetBoth,
      currency,
      timeline,
      event_id: eventId,
      attribution,
      page_url: window.location.href,
      website: f.website, // honeypot
    };

    let ok = false;
    try {
      const res = await fetch("/api/lead", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      ok = res.ok;
    } catch {
      ok = false;
    }
    // Never lose a lead: if the server route is unavailable, keep the old direct insert as a backup.
    if (!ok && isSupabaseConfigured && supabase && !f.website) {
      const { error } = await supabase.from("bookings").insert([
        {
          name: payload.name,
          email: payload.email,
          company: payload.company || "Independent",
          brief: `${payload.brief}${payload.reference_url ? `\n\nReference: ${payload.reference_url}` : ""}`,
          budget: payload.budget,
          selected_tier: type,
          selectedTier: type,
          status: "Pending",
          phone,
          timeline,
          heard_from: f.hear,
          reference_url: payload.reference_url,
          source: "website-v2 (fallback)",
          event_id: eventId,
          attribution,
        },
      ]);
      ok = !error;
      await supabase.from("form_submissions").insert([
        { full_name: payload.name, email: payload.email, phone: phone || null, company: payload.company || null, grade_selected: type || null, duration: timeline || null, budget: payload.budget || null, project_brief: `${payload.brief}${payload.reference_url ? `\n— Reference: ${payload.reference_url}` : ""}\n— Entry page: ${attribution.last.entry_path || "/"}`, source: attribution.last.channel || "website" },
      ]);
    }
    setBusy(false);
    if (!ok) {
      setFailed(true);
      return;
    }
    const value = budgetValue(budgetLabel, currency);
    track(
      "Lead",
      { content_name: "Project brief", content_category: type, lead_channel: attribution.last.channel, entry_page: attribution.last.entry_path, currency, ...(value ? { value } : {}), hero_variant: heroVariant, lane },
      { eventId, userData: { em: f.email.trim().toLowerCase(), ph: phone.replace(/\D/g, "") || undefined, fn: f.name.trim().split(" ")[0]?.toLowerCase() } }
    );
    setDone(true);
    onSuccess();
    requestAnimationFrame(() => rootRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }));
  };

  const wa = preview ? "" : whatsappLink(h.site("whatsapp_number"), h.s("hp_whatsapp_text"));
  const reply = h.s("hp_reply_promise");

  if (done) {
    return (
      <div className="hp-form" ref={rootRef} tabIndex={-1}>
        <div className="hp-success" role="status">
          <span className="hp-micro hp-eyebrow" style={{ marginBottom: 0 }}>
            {type || h.s("hp_form_eyebrow")}
          </span>
          <h3 className="hp-h2">{h.s("hp_success_title")}</h3>
          <p className="hp-statement" style={{ fontSize: "clamp(18px, 1.7vw, 26px)" }}>
            {h.s("hp_success_text")}
            {reply ? ` ${reply}` : ""}
          </p>
          <div className="hp-success__actions">
            {wa && (
              <a className="hp-btn hp-btn--primary" href={wa} target="_blank" rel="noopener noreferrer" onClick={() => track("Contact", { method: "whatsapp", where: "success" })}>
                <IconWhatsApp s={16} /> {h.s("hp_success_whatsapp")}
              </a>
            )}
            {!preview && <button type="button" className="hp-success__link" onClick={onWatchReel}>
              {h.s("hp_success_reel")}
            </button>}
          </div>
        </div>
      </div>
    );
  }

  const err = (k: string) =>
    errors[k] ? (
      <span className="hp-err" id={`hp-${k}-err`} role="alert">
        {errors[k]}
      </span>
    ) : null;
  const aria = (k: string) => ({ "aria-invalid": errors[k] ? true : undefined, "aria-describedby": errors[k] ? `hp-${k}-err` : undefined });

  return (
    <div className="hp-form" ref={rootRef}>
      {!oneStep && <div className="hp-form__steps hp-micro" aria-hidden="true">
        <span data-on="true">01 · {h.s("hp_form_step1")}</span>
        <span data-on={step === 2 ? "true" : "false"}>02 · {h.s("hp_form_step2")}</span>
      </div>}
      <form onSubmit={submit} noValidate onChangeCapture={()=>{
        if(oneStep && !preview && !startedRef.current){
          startedRef.current=true;
          track("InitiateCheckout",{content_name:"Project brief",hero_variant:heroVariant,lane});
        }
      }}>
        {testError && <p className="hp-err" role="alert">{testError}</p>}
        {(oneStep || step === 1) && (
          <>
            <fieldset className="hp-q" {...aria("type")}>
              <legend>
                {h.s("hp_form_q_type")} <small>*</small>
              </legend>
              <div className="hp-opts">
                {types.map((t) => (
                  <label key={t} className="hp-opt">
                    <input type="radio" name="hp-type" value={t} checked={type === t} onChange={() => { setType(t); setErrors({}); }} />
                    <span>{t}</span>
                  </label>
                ))}
              </div>
              {err("type")}
            </fieldset>
            {h.b("hp_form_show_budget") && budgets.length > 0 && (
              <fieldset className="hp-q">
                <div className="hp-q__row">
                  <legend>{h.s("hp_form_q_budget")}</legend>
                  <div className="hp-toggle" role="group" aria-label="Currency">
                    {(["INR", "USD"] as const).map((c) => (
                      <button key={c} type="button" aria-pressed={currency === c} onClick={() => setCurrency(c)}>
                        {c}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="hp-opts">
                  {budgets.map((b, i) => (
                    <label key={i} className="hp-opt">
                      <input type="radio" name="hp-budget" checked={budget === i} onChange={() => setBudget(i)} />
                      <span>{currency === "INR" ? b.inr : b.usd}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            {h.b("hp_form_show_timeline") && timelines.length > 0 && (
              <fieldset className="hp-q">
                <legend>{h.s("hp_form_q_timeline")}</legend>
                <div className="hp-opts">
                  {timelines.map((t) => (
                    <label key={t} className="hp-opt">
                      <input type="radio" name="hp-timeline" checked={timeline === t} onChange={() => setTimeline(t)} />
                      <span>{t}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            {!oneStep && <div className="hp-form__actions">
              <span className="hp-micro hp-muted">{type ? `${type}${budgetLabel ? ` · ${budgetLabel}` : ""}${timeline ? ` · ${timeline}` : ""}` : ""}</span>
              <button type="submit" className="hp-btn hp-btn--primary">
                {h.s("hp_form_next").replace(/\s*→\s*$/, "")} <IconArrow />
              </button>
            </div>}
          </>
        )}
        {(oneStep || step === 2) && (
          <>
            <div className="hp-fields">
              <div>
                <label className="hp-label" htmlFor="hp-name">
                  {h.s("hp_form_l_name")} <small>*</small>
                </label>
                <input id="hp-name" className="hp-input" autoComplete="name" value={f.name} onChange={set("name")} required {...aria("name")} />
                {err("name")}
              </div>
              <div>
                <label className="hp-label" htmlFor="hp-email">
                  {h.s("hp_form_l_email")} <small>*</small>
                </label>
                <input id="hp-email" className="hp-input" type="email" autoComplete="email" inputMode="email" value={f.email} onChange={set("email")} required {...aria("email")} />
                {err("email")}
              </div>
              {showPhone && (
              <div>
                <label className="hp-label" htmlFor="hp-phone">
                  {h.s("hp_form_l_phone")} {reqPhone && <small>*</small>}
                </label>
                <div className="hp-phone">
                  <ThemedSelect className="hp-select" aria-label="Country code" value={f.cc} onChange={set("cc")} autoComplete="tel-country-code">
                    {!COUNTRY_CODES.some(([, c]) => c === f.cc) && <option value={f.cc}>{f.cc}</option>}
                    {COUNTRY_CODES.map(([iso, code]) => (
                      <option key={iso} value={code}>
                        {iso} {code}
                      </option>
                    ))}
                  </ThemedSelect>
                  <input id="hp-phone" className="hp-input" type="tel" autoComplete="tel-national" inputMode="tel" value={f.phone} onChange={set("phone")} {...aria("phone")} />
                </div>
                {err("phone")}
              </div>
              )}
              {showCompany && (
              <div>
                <label className="hp-label" htmlFor="hp-company">
                  {h.s("hp_form_l_company")} {reqCompany && <small>*</small>}
                </label>
                <input id="hp-company" className="hp-input" autoComplete="organization" value={f.company} onChange={set("company")} {...aria("company")} />
                {err("company")}
              </div>
              )}
              <div className="hp-span">
                <label className="hp-label" htmlFor="hp-brief">
                  {h.s("hp_form_l_brief")} <small>*</small>
                </label>
                <textarea id="hp-brief" className="hp-textarea" placeholder={h.s("hp_form_p_brief")} value={f.brief} onChange={set("brief")} required {...aria("brief")} />
                {err("brief")}
              </div>
              {showRef && (
              <div>
                <label className="hp-label" htmlFor="hp-ref">
                  {h.s("hp_form_l_ref")}
                </label>
                <input id="hp-ref" className="hp-input" type="url" inputMode="url" placeholder="https://" value={f.ref} onChange={set("ref")} {...aria("ref")} />
                {err("ref")}
              </div>
              )}
              {showHear && (
              <div>
                <label className="hp-label" htmlFor="hp-hear">
                  {h.s("hp_form_l_hear")}
                </label>
                <ThemedSelect id="hp-hear" className="hp-select" value={f.hear} onChange={set("hear")}>
                  <option value="">—</option>
                  {hearOpts.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </ThemedSelect>
              </div>
              )}
              <div className="hp-hp" aria-hidden="true">
                <label htmlFor="hp-website">Website</label>
                <input id="hp-website" tabIndex={-1} autoComplete="off" value={f.website} onChange={set("website")} />
              </div>
            </div>
            <div className="hp-form__actions" style={{ marginTop: 26 }}>
              {oneStep ? <span /> : (
                <button type="button" className="hp-micro hp-muted" style={{ minHeight: 44 }} onClick={() => setStep(1)}>
                  {h.s("hp_form_back")}
                </button>
              )}
              <button type="submit" className="hp-btn hp-btn--primary" disabled={busy} aria-busy={busy}>
                {busy ? h.s("hp_form_sending") : preview ? "Test submission" : h.s("hp_form_submit")} {!busy && <IconArrow />}
              </button>
            </div>
            {failed && (
              <div className="hp-banner-err" role="alert">
                {h.s("hp_form_error")}
                {wa && (
                  <>
                    {" "}
                    <a href={wa} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "underline" }}>
                      WhatsApp ↗
                    </a>
                  </>
                )}
              </div>
            )}
            {h.s("hp_form_privacy") && (
              <p className="hp-form__fine">
                {h.s("hp_form_privacy").replace(/privacy policy\.?$/i, "")}
                {/privacy policy/i.test(h.s("hp_form_privacy")) && <a href="/privacy">privacy policy</a>}
                {/privacy policy\./i.test(h.s("hp_form_privacy")) ? "." : ""}
              </p>
            )}
          </>
        )}
      </form>
    </div>
  );
};

export default LeadForm;

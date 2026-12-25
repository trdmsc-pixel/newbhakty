import { recordWebsiteFunnelStep } from "./websiteFunnel";
/**
 * Homepage tracking: attribution capture, consent, and ad/analytics tags.
 *
 * - Meta Pixel is initialised in index.html with consent REVOKED unless the
 *   visitor already accepted. Nothing is sent until `applyConsent()` grants it.
 * - GA4 / Google Ads / Clarity load only after consent, and only when their IDs
 *   are set in the admin (Homepage → Tracking & consent).
 * - The Lead event shares one event_id between the browser Pixel and the
 *   server-side Conversions API so Meta de-duplicates them.
 */

type Dict = Record<string, string>;
const W = () => (typeof window === "undefined" ? undefined : (window as any));

const safeGet = (store: "local" | "session", key: string): string | null => {
  try {
    return (store === "local" ? localStorage : sessionStorage).getItem(key);
  } catch {
    return null;
  }
};
const safeSet = (store: "local" | "session", key: string, value: string) => {
  try {
    (store === "local" ? localStorage : sessionStorage).setItem(key, value);
  } catch {
    /* private mode / blocked storage */
  }
};

// ───────────────────────────────────────────── attribution

// gbraid / wbraid are Google's click IDs on iOS (gclid is often missing there).
const PARAMS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "utm_id", "fbclid", "gclid", "gbraid", "wbraid", "msclkid"];

export interface Attribution {
  first: Dict;
  last: Dict;
  landing_url: string;
  referrer: string;
  captured_at: string;
}

function trafficSource(tags: Dict, host: string): string {
  const medium = (tags.utm_medium || "").toLowerCase();
  if (tags.gclid || tags.msclkid || tags.gbraid || tags.wbraid || /^(cpc|ppc|paid.*|display|ads?)$/.test(medium)) return "Paid";
  if (tags.fbclid || medium === "social") return "Social";
  if (medium === "email") return "Email";
  if (medium && medium !== "organic") return "Campaign";
  if (/^(www\.)?google\.(com|co\.in|co\.uk|com\.au|ca|de|fr|ae|in|sg|co\.jp|com\.sg)$/.test(host) || host === "com.google.android.googlequicksearchbox") return "Organic search · Google";
  if (/^(www\.)?(bing\.com|duckduckgo\.com|search\.yahoo\.com|ecosia\.org)$/.test(host)) return "Organic search";
  if (medium === "organic") return "Organic search";
  if (tags.utm_source || tags.utm_campaign) return "Campaign";
  return host ? "Referral" : "Direct / unknown";
}

/** Call once per page load. Keeps first touch forever and last touch per session. */
export function captureAttribution(): Attribution {
  const w = W();
  const now = new Date().toISOString();
  if (!w) return { first: {}, last: {}, landing_url: "", referrer: "", captured_at: now };
  const qs = new URLSearchParams(w.location.search);
  const current: Dict = {};
  PARAMS.forEach((p) => {
    const v = qs.get(p);
    if (v) current[p] = v.slice(0, 300);
  });
  let host = "";
  try {
    const referringHost = new URL(document.referrer).hostname;
    if (referringHost.replace(/^www\./, "") !== w.location.hostname.replace(/^www\./, "")) host = referringHost;
  } catch { /* Empty or unavailable referrer */ }
  const touch = {
    channel: trafficSource(current, host),
    entry_path: w.location.pathname.slice(0, 200),
    ...current,
    landing_url: w.location.href.slice(0, 500),
    referrer: (document.referrer || "").slice(0, 500),
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone || "",
    at: now,
  };
  if (!safeGet("local", "tcs_first_touch")) safeSet("local", "tcs_first_touch", JSON.stringify(touch));
  if (host || Object.keys(current).length || !safeGet("session", "tcs_last_touch")) safeSet("session", "tcs_last_touch", JSON.stringify(touch));
  if (current.fbclid) {
    // Meta's click-id cookie format, so the Conversions API can match ad clicks.
    const fbc = `fb.1.${Date.now()}.${current.fbclid}`;
    try {
      document.cookie = `_fbc=${fbc}; path=/; max-age=${90 * 86400}; SameSite=Lax`;
    } catch {
      /* ignore */
    }
  }
  return readAttribution();
}

export function readAttribution(): Attribution {
  const w = W();
  const parse = (v: string | null): Dict => {
    try {
      return v ? JSON.parse(v) : {};
    } catch {
      return {};
    }
  };
  return {
    first: parse(safeGet("local", "tcs_first_touch")),
    last: parse(safeGet("session", "tcs_last_touch")),
    landing_url: w ? w.location.href.slice(0, 500) : "",
    referrer: w ? (document.referrer || "").slice(0, 500) : "",
    captured_at: new Date().toISOString(),
  };
}

export function readCookie(name: string): string {
  try {
    const m = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
    return m ? decodeURIComponent(m[1]) : "";
  } catch {
    return "";
  }
}

// ───────────────────────────────────────────── consent

export type ConsentMode = "all" | "eu" | "off";
export type ConsentState = "granted" | "denied" | "unset";

export const getConsent = (): ConsentState => {
  const v = safeGet("local", "tcs_consent");
  return v === "granted" || v === "denied" ? v : "unset";
};

export const isEuVisitor = () => {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    return tz.startsWith("Europe/") || tz === "Atlantic/Reykjavik" || tz === "Atlantic/Canary" || tz === "Atlantic/Madeira";
  } catch {
    return false;
  }
};

/** Does this visitor need to see the banner? */
export const needsBanner = (mode: ConsentMode) => getConsent() === "unset" && (mode === "all" || (mode === "eu" && isEuVisitor()));

/** May non-essential tags run right now? */
export const tagsAllowed = (mode: ConsentMode) => {
  const c = getConsent();
  if (c === "granted") return true;
  if (c === "denied") return false;
  return mode === "off" || (mode === "eu" && !isEuVisitor());
};

export function setConsent(state: "granted" | "denied") {
  safeSet("local", "tcs_consent", state);
}

// ───────────────────────────────────────────── tags

export interface TagIds {
  ga4: string;
  gads: string;
  gadsLeadLabel: string;
  clarity: string;
}

let started = false;
let googleStarted = false;
let ids: TagIds = { ga4: "", gads: "", gadsLeadLabel: "", clarity: "" };
let pageViewSent = false;

const loadScript = (src: string) => {
  const s = document.createElement("script");
  s.async = true;
  s.src = src;
  document.head.appendChild(s);
};

/**
 * Starts tags. Safe to call repeatedly.
 *  - Google (GA4 + Ads) always loads, in Consent Mode v2: "denied" until the visitor may be
 *    tracked, which sends cookieless pings Google uses to model conversions; "granted" otherwise.
 *  - Meta Pixel and Clarity load only once consent allows.
 */
let websiteConsentAllowed = false;

// Only measure actual player playback or explicit enquiry actions. Keep the
// older engagement series available for comparisons across the rollout.
export function measureAction(stage:"website_play"|"website_cta", film?:string) {
  if(websiteConsentAllowed && getConsent()!=="denied") void recordWebsiteFunnelStep(stage,film);
}
export function applyConsent(mode: ConsentMode, tagIds: TagIds) {
  const w = W();
  if (!w) return;
  ids = tagIds;
  const allowed = tagsAllowed(mode);
  websiteConsentAllowed = allowed;
  if (allowed) void recordWebsiteFunnelStep("website_view");
  const state = allowed ? "granted" : "denied";

  const gtagId = ids.ga4 || ids.gads;
  if (gtagId && /^(G|AW)-[A-Z0-9-]+$/i.test(gtagId)) {
    if (!googleStarted) {
      googleStarted = true;
      w.dataLayer = w.dataLayer || [];
      w.gtag = function gtag() {
        // eslint-disable-next-line prefer-rest-params
        w.dataLayer.push(arguments);
      };
      w.gtag("consent", "default", { ad_storage: state, analytics_storage: state, ad_user_data: state, ad_personalization: state, wait_for_update: 500 });
      w.gtag("set", "url_passthrough", true); // keeps gclid on internal links when cookies are denied
      w.gtag("set", "ads_data_redaction", !allowed);
      w.gtag("js", new Date());
      if (ids.ga4) w.gtag("config", ids.ga4);
      if (ids.gads) w.gtag("config", ids.gads, { allow_enhanced_conversions: true });
      loadScript(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(gtagId)}`);
    } else if (w.gtag) {
      w.gtag("consent", "update", { ad_storage: state, analytics_storage: state, ad_user_data: state, ad_personalization: state });
      w.gtag("set", "ads_data_redaction", !allowed);
    }
  }

  if (!allowed || started) return;
  started = true;

  // Meta Pixel (initialised, consent-revoked, in index.html).
  if (w.fbq) {
    try {
      w.fbq("consent", "grant");
      if (!pageViewSent) {
        w.fbq("track", "PageView");
        pageViewSent = true;
      }
    } catch {
      /* ignore */
    }
  }

  // Microsoft Clarity.
  if (ids.clarity && /^[a-z0-9]{6,20}$/i.test(ids.clarity)) {
    w.clarity =
      w.clarity ||
      function clarity() {
        // eslint-disable-next-line prefer-rest-params
        (w.clarity.q = w.clarity.q || []).push(arguments);
      };
    loadScript(`https://www.clarity.ms/tag/${encodeURIComponent(ids.clarity)}`);
  }
}

export const newEventId = () => {
  try {
    return crypto.randomUUID();
  } catch {
    return `ev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }
};

/** One event to every configured destination. No-ops when consent is missing. */
export function track(
  name: "ViewContent" | "InitiateCheckout" | "Lead" | "Contact",
  params: Record<string, unknown> = {},
  opts: { eventId?: string; userData?: Record<string, string | undefined> } = {}
) {
  const w = W();
  if (!w) return;
  if (websiteConsentAllowed && getConsent() !== "denied") {
    const step = name === "Lead" ? "website_lead" : name === "InitiateCheckout" ? "website_form_start" : "website_engaged";
    void recordWebsiteFunnelStep(step);
    if(name==="Contact") measureAction("website_cta");
  }
  try {
    if (started && w.fbq) {
      if (opts.userData && Object.values(opts.userData).some(Boolean)) {
        const clean = Object.fromEntries(Object.entries(opts.userData).filter(([, v]) => v));
        w.fbq("init", "1503541224635678", clean);
      }
      w.fbq("track", name, params, opts.eventId ? { eventID: opts.eventId } : undefined);
    }
  } catch {
    /* ignore */
  }
  try {
    if (w.gtag) {
      const ga: Record<string, string> = { ViewContent: "view_item", InitiateCheckout: "begin_checkout", Lead: "generate_lead", Contact: "contact" };
      // Enhanced conversions: Google hashes these in the browser. Only with consent.
      if (name === "Lead" && started && opts.userData) {
        const ud = opts.userData;
        const phone = ud.ph ? `+${ud.ph.length === 10 ? `91${ud.ph}` : ud.ph}` : undefined;
        w.gtag("set", "user_data", { ...(ud.em ? { email: ud.em } : {}), ...(phone ? { phone_number: phone } : {}) });
      }
      if (ids.ga4) w.gtag("event", ga[name], params);
      if (name === "Lead" && ids.gads && ids.gadsLeadLabel) {
        w.gtag("event", "conversion", {
          send_to: `${ids.gads}/${ids.gadsLeadLabel}`,
          transaction_id: opts.eventId,
          ...(params.value ? { value: params.value, currency: params.currency || "INR" } : {}),
        });
      }
    }
  } catch {
    /* ignore */
  }
}

/** True for a visit that came from a paid click (kept for the session). */
export function isPaidVisit(): boolean {
  try {
    if (sessionStorage.getItem("tcs_paid") === "1") return true;
    const q = new URLSearchParams(window.location.search);
    const paid = ["gclid", "gbraid", "wbraid", "fbclid", "msclkid"].some((k) => q.get(k)) || /^(cpc|ppc|paid|paid_social|paidsocial|ads?|display)$/i.test(q.get("utm_medium") || "");
    if (paid) sessionStorage.setItem("tcs_paid", "1");
    return paid;
  } catch {
    return false;
  }
}

/** The search keyword passed by Google Ads ({keyword} in utm_term, or kw / keyword). */
export function searchKeyword(): string {
  try {
    const q = new URLSearchParams(window.location.search);
    const kw = (q.get("utm_term") || q.get("kw") || q.get("keyword") || "").replace(/[+_]/g, " ").trim().toLowerCase();
    if (kw) sessionStorage.setItem("tcs_kw", kw);
    return kw || sessionStorage.getItem("tcs_kw") || "";
  } catch {
    return "";
  }
}

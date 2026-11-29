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

const PARAMS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "fbclid", "gclid"];

export interface Attribution {
  first: Dict;
  last: Dict;
  landing_url: string;
  referrer: string;
  captured_at: string;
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
  const touch = {
    ...current,
    landing_url: w.location.href.slice(0, 500),
    referrer: (document.referrer || "").slice(0, 500),
    at: now,
  };
  if (!safeGet("local", "tcs_first_touch")) safeSet("local", "tcs_first_touch", JSON.stringify(touch));
  if (Object.keys(current).length || !safeGet("session", "tcs_last_touch")) safeSet("session", "tcs_last_touch", JSON.stringify(touch));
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
let ids: TagIds = { ga4: "", gads: "", gadsLeadLabel: "", clarity: "" };
let pageViewSent = false;

const loadScript = (src: string) => {
  const s = document.createElement("script");
  s.async = true;
  s.src = src;
  document.head.appendChild(s);
};

/** Starts every non-essential tag once consent allows. Safe to call repeatedly. */
export function applyConsent(mode: ConsentMode, tagIds: TagIds) {
  const w = W();
  if (!w) return;
  ids = tagIds;
  if (!tagsAllowed(mode)) return;
  if (started) return;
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

  // Google tag (GA4 + Ads) — only when an ID is configured.
  const gtagId = ids.ga4 || ids.gads;
  if (gtagId && /^(G|AW)-[A-Z0-9-]+$/i.test(gtagId)) {
    w.dataLayer = w.dataLayer || [];
    w.gtag = function gtag() {
      // eslint-disable-next-line prefer-rest-params
      w.dataLayer.push(arguments);
    };
    w.gtag("consent", "default", { ad_storage: "granted", analytics_storage: "granted", ad_user_data: "granted", ad_personalization: "granted" });
    w.gtag("js", new Date());
    if (ids.ga4) w.gtag("config", ids.ga4);
    if (ids.gads) w.gtag("config", ids.gads);
    loadScript(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(gtagId)}`);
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
  if (!w || !started) return;
  try {
    if (w.fbq) {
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
      if (ids.ga4) w.gtag("event", ga[name], params);
      if (name === "Lead" && ids.gads && ids.gadsLeadLabel) {
        w.gtag("event", "conversion", { send_to: `${ids.gads}/${ids.gadsLeadLabel}`, transaction_id: opts.eventId });
      }
    }
  } catch {
    /* ignore */
  }
}

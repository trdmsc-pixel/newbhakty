import { supabase } from "../lib/supabase";

const stages = ["website_view", "website_engaged", "website_form_start", "website_lead", "website_play", "website_cta"] as const;
type Stage = typeof stages[number];
let sequence: Promise<unknown> = Promise.resolve();
const pending = new Set<Stage>();

/** First-party, per-browser-tab and consent-gated at the tracking entry point.
 * Never persists UTM values, URLs, names, email, phone, or lead content. */
export async function recordWebsiteFunnelStep(stage: Stage, film?:string) {
  if (!supabase || pending.has(stage)) return;
  try {
    let id = sessionStorage.getItem("tcs_website_measurement_session");
    if (!id) {
      id = crypto.randomUUID();
      sessionStorage.setItem("tcs_website_measurement_session", id);
    }
    const params = new URLSearchParams(location.search);
    const external = document.referrer && new URL(document.referrer).origin!==location.origin;
    const source = params.has("gclid") || params.has("fbclid") || params.has("utm_campaign") ? "Campaign" :
      !external ? "Direct" : /(^|\.)(google|bing|duckduckgo)\./i.test(new URL(document.referrer).hostname) ? "Search" : "Referral";
    const device = innerWidth<600 ? "Phone" : innerWidth<1024 ? "Tablet":"Desktop";
    const key = "tcs_funnel_" + stage;
    if (sessionStorage.getItem(key)) return;
    pending.add(stage);
    const eventId = "web-" + id + "-" + stages.indexOf(stage);
    // Capture event order before awaiting any preceding writes.
    const timestamp = new Date(Date.now()).toISOString();
    sequence = sequence.catch(()=>{}).then(async () => {
      if (localStorage.getItem("tcs_consent")==="denied") return;
      const result = await supabase!.from("analytics_events").insert({
        id: eventId, event_type: "click", action_name: stage, metadata: { session: id, ...(stage==="website_view" ? {source,device}:{}), ...(stage==="website_play" && film ? {film:film.slice(0,100)}:{}) },
        source_page: "ai_production", timestamp,
      });
      if (!result.error || result.error.code === "23505") sessionStorage.setItem(key, "1");
    });
    await sequence;
  } catch {
    // Analytics must never block navigation or lead delivery.
  } finally { pending.delete(stage); }
}

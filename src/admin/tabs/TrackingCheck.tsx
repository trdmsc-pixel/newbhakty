import React, { useState } from "react";

const providers = [
  { name:"GA4", key:"hp_ga4_id", pattern:/^G-[A-Z0-9]+$/i },
  { name:"Google Ads", key:"hp_gads_id", pattern:/^AW-\d+$/i },
  { name:"Microsoft Clarity", key:"hp_clarity_id", pattern:/^[a-z0-9]+$/i },
];

export function TrackingCheck({ settings }: { settings: Record<string,string> }) {
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<Record<string,string>>({});
  const tags = providers.map(p => ({...p, id:(settings[p.key] || "").trim()}));
  async function check() {
    setRunning(true);
    setResults({});
    const checks = await Promise.all(tags.filter(p => p.pattern.test(p.id)).map(async ({key,id}) => {
      const url = key === "hp_clarity_id" ? "https://www.clarity.ms/tag/" + id
        : "https://www.googletagmanager.com/gtag/js?id=" + id;
      try {
        const response = await fetch(url, {credentials:"omit", referrerPolicy:"no-referrer",
          signal:AbortSignal.timeout(8000), cache:"no-store"});
        const ok = response.ok && /javascript/i.test(response.headers.get("content-type") || "");
        await response.body?.cancel();
        return [key+id, ok ? "Script reachable" : "Check response · HTTP " + response.status];
      } catch {
        return [key+id, "Unverified · network or browser blocked the check"];
      }
    }));
    setResults(Object.fromEntries(checks));
    setRunning(false);
  }
  return <section className="space-y-2">
    <h3 className="font-semibold">Tracking connections</h3>
    <p>Checks provider scripts using the IDs in this draft. Scripts do not run. Verify event delivery in each provider’s reports.</p>
    <ul role="status">{tags.map(({key,name,id,pattern})=><li key={key}>
      <strong>{name}</strong> · {!id ? "ID missing" : !pattern.test(id) ? "Check ID format" : results[key+id] || "Ready to test"}
      {key==="hp_gads_id" && id && !settings.hp_gads_lead_label?.trim() && " · Missing lead label"}
    </li>)}</ul>
    <button type="button" className="ad-growth-button" disabled={running || !tags.some(p=>p.pattern.test(p.id))} onClick={check}>
      {running ? "Checking…" : "Test connections"}
    </button>
  </section>;
}

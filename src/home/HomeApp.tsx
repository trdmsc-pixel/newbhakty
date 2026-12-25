import React, { useEffect } from "react";
import { SiteDataProvider } from "../context/SiteDataContext";
import { supabase, isSupabaseConfigured } from "../lib/supabase";
import HomePage from "./HomePage";

/** Paths served by the lightweight homepage entry (no admin / toast / motion bundles). */
export const HOME_PATHS = ["/", "/brand-films", "/ai-commercials", "/product-videos", "/trailers", "/epic-cinema", "/for-agencies", "/about", "/contact", "/thank-you"];
export const isHomePath = (p: string) => HOME_PATHS.includes(p.replace(/(.)\/+$/, "$1"));

/** Visitor city/device log (same as before) — first-party, once per session. */
function useVisitorLog() {
  useEffect(() => {
    const run = async () => {
      try {
        if (sessionStorage.getItem("session_geo_logged") === "true") return;
        const res = await fetch("/api/edge-sync?tz=" + encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone || ""));
        if (!res.ok) return;
        const data = await res.json();
        const deviceType = window.innerWidth < 768 ? "mobile" : window.innerWidth < 1024 ? "tablet" : "desktop";
        if (isSupabaseConfigured && supabase) {
          await supabase.from("visitor_locations").insert({
            city: data.city || "Unknown City",
            region: data.region || "Unknown Region",
            country: data.country || "Unknown Country",
            device_type: deviceType,
            source_page: "studio_main",
          });
        }
        sessionStorage.setItem("session_geo_logged", "true");
      } catch {
        /* ignore */
      }
    };
    // After the page is interactive, so it never competes with the hero.
    const t = setTimeout(run, 2500);
    return () => clearTimeout(t);
  }, []);
}

function Root() {
  useVisitorLog();
  // Other routes (legal pages, admin, portal, Studio OS) live in the full app bundle.
  const navigate = (to: string) => {
    if (to.startsWith("#")) return;
    window.location.assign(to);
  };
  return <HomePage navigate={navigate} />;
}

export default function HomeApp() {
  return (
    <SiteDataProvider fromPage>
      <Root />
    </SiteDataProvider>
  );
}

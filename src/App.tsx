import React, { useState, useEffect, Suspense, lazy } from "react";
import HomePage from "./home/HomePage";
import LegalPage from "./components/LegalPages";
import { SiteDataProvider } from "./context/SiteDataContext";
import { ToastProvider } from "./context/ToastContext";
import { Ring } from "./components/brand/Ring";
import { supabase, isSupabaseConfigured } from "./lib/supabase";
import { SafeArea } from "./admin/ui/SafeArea";

// Code-split heavy administrative and client-portal bundles
const AdminPanel = lazy(() => import("./components/AdminPanel"));
const PremiereWorkspaceApp = lazy(() => import("./studio-os/PremiereWorkspaceApp"));
const StudioOSApp = lazy(() => import("./studio-os/StudioOSApp"));
const PortalApp = lazy(() => import("./portal/PortalApp"));

function AppContent() {
  const [path, setPath] = useState(() => window.location.pathname);
  const [hash, setHash] = useState(() => window.location.hash);

  // Listen for history and hash navigation
  useEffect(() => {
    const handleLocationChange = () => {
      setPath(window.location.pathname);
      setHash(window.location.hash);
    };

    window.addEventListener("popstate", handleLocationChange);
    window.addEventListener("hashchange", handleLocationChange);

    // Redirect retired legacy routes
    if (window.location.pathname === "/client" || window.location.hash === "#client") {
      window.history.replaceState(null, "", "/portal");
      setPath("/portal");
      setHash("");
    } else if (window.location.pathname === "/mobile-app" || window.location.pathname === "/cinematic-websites") {
      window.history.replaceState(null, "", "/");
      setPath("/");
    }

    return () => {
      window.removeEventListener("popstate", handleLocationChange);
      window.removeEventListener("hashchange", handleLocationChange);
    };
  }, []);

  // Zero-Overhead Geolocation Visitor Logging
  useEffect(() => {
    const trackVisitorLocation = async () => {
      try {
        if (sessionStorage.getItem("session_geo_logged") === "true" || /^\/admin(?:\/|$)/.test(window.location.pathname) || window.location.hash === "#admin") return;

        const res = await fetch("/api/edge-sync?tz=" + encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone || ""));
        if (!res.ok) return;

        const data = await res.json();
        const city = data.city || "Unknown City";
        const region = data.region || "Unknown Region";
        const country = data.country || "Unknown Country";

        let deviceType = "desktop";
        if (window.innerWidth < 768) deviceType = "mobile";
        else if (window.innerWidth < 1024) deviceType = "tablet";

        if (isSupabaseConfigured && supabase) {
          await supabase.from("visitor_locations").insert({
            city,
            region,
            country,
            device_type: deviceType,
            source_page: "studio_main",
          });
        }
        sessionStorage.setItem("session_geo_logged", "true");
      } catch (e) {}
    };

    trackVisitorLocation();
  }, []);

  const navigate = (to: string) => {
    if (to.startsWith("#")) {
      const cleanId = to.replace("#", "");
      const el = document.getElementById(cleanId);
      if (el) {
        el.scrollIntoView({ behavior: "smooth" });
      }
      window.history.pushState(null, "", to);
      setHash(to);
    } else {
      window.history.pushState({}, "", to);
      setPath(to);
      setHash("");
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  // Route Dispatcher
  // The Premiere panel has its own entry point, not a hidden StudioOSApp sidebar.
  if (path.replace(/\/+$/, "") === "/studio-os/premiere") {
    return <Suspense fallback={<div role="status">Opening Premiere Workspace…</div>}><PremiereWorkspaceApp /></Suspense>;
  }
  if (path === "/privacy" || hash === "#privacy") {
    return <LegalPage type="privacy" onBack={() => navigate("/")} />;
  }

  if (path === "/terms" || hash === "#terms") {
    return <LegalPage type="terms" onBack={() => navigate("/")} />;
  }

  if (path === "/refunds" || hash === "#refunds") {
    return <LegalPage type="refunds" onBack={() => navigate("/")} />;
  }

  if (path === "/admin" || path.startsWith("/admin/") || hash === "#admin") {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen bg-[var(--tcs-night)] flex items-center justify-center">
            <Ring size={48} stroke={4} animate="spin-slow" />
          </div>
        }
      >
        <SafeArea name="The admin"><AdminPanel onNavigateHome={() => navigate("/")} /></SafeArea>
      </Suspense>
    );
  }

  const isNativeStudioOS =
    import.meta.env.VITE_STUDIO_OS_ONLY === "true" ||
    (typeof window !== "undefined" && Boolean((window as any).Capacitor?.isNativePlatform?.()));

  if (isNativeStudioOS || path === "/studio-os" || path.startsWith("/studio-os/") || hash === "#studio-os") {
    const handleHome = () => {
      if (isNativeStudioOS && typeof window !== "undefined") {
        window.open("https://www.thechantingstudio.in", "_blank", "noopener,noreferrer");
        return;
      }
      navigate("/");
    };
    return (
      <Suspense
        fallback={
          <div className="min-h-screen bg-[#EEF0F4] flex items-center justify-center">
            <Ring size={48} stroke={4} animate="spin-slow" />
          </div>
        }
      >
        <StudioOSApp onNavigateHome={handleHome} />
      </Suspense>
    );
  }

  if (path === "/portal" || path.startsWith("/portal/")) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen bg-[#EEF0F4] flex items-center justify-center">
            <Ring size={48} stroke={4} animate="spin-slow" />
          </div>
        }
      >
        <PortalApp onNavigateHome={() => navigate("/")} />
      </Suspense>
    );
  }

  // Homepage + ad landing variants (/brand-films, /epic-cinema) + /thank-you
  return <HomePage key={path} navigate={navigate} />;
}

export default function App() {
  return (
    <SiteDataProvider>
      <ToastProvider>
        <AppContent />
      </ToastProvider>
    </SiteDataProvider>
  );
}

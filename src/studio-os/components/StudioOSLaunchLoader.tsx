import React, { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Ring } from "../../components/brand/Ring";

/**
 * Animated launch sequence for Studio OS (especially tailored for the Android APK).
 * Respects light/dark preference and reduced-motion settings, then smoothly reveals the workspace.
 */
export const StudioOSLaunchLoader: React.FC = () => {
  const prefersReducedMotion = useReducedMotion();
  const [dark] = useState<boolean>(() => {
    try {
      return localStorage.getItem("tcs_studio_os_dark") === "true";
    } catch {
      return false;
    }
  });

  const [visible, setVisible] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    try {
      return !sessionStorage.getItem("tcs_studio_os_launched");
    } catch {
      return true;
    }
  });
  const [glow, setGlow] = useState(false);

  useEffect(() => {
    // Hide native Capacitor splash cleanly once our animated React launch screen is painted
    import("@capacitor/splash-screen")
      .then(({ SplashScreen }) => SplashScreen.hide({ fadeOutDuration: 180 }).catch(() => {}))
      .catch(() => {});

    if (!visible) return;
    if (prefersReducedMotion) {
      setVisible(false);
      try {
        sessionStorage.setItem("tcs_studio_os_launched", "1");
      } catch {}
      return;
    }

    const tGlow = setTimeout(() => setGlow(true), 260);
    const tDone = setTimeout(() => {
      setVisible(false);
      try {
        sessionStorage.setItem("tcs_studio_os_launched", "1");
      } catch {}
    }, 950);

    return () => {
      clearTimeout(tGlow);
      clearTimeout(tDone);
    };
  }, [visible, prefersReducedMotion]);

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key="studio-os-launch"
          initial={{ opacity: 1 }}
          exit={{ opacity: 0, scale: 1.02 }}
          transition={{ duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
          className="fixed inset-0 z-[9999] flex flex-col items-center justify-center select-none pointer-events-none"
          style={{
            background: dark
              ? "radial-gradient(circle at 50% 42%, #1B1829 0%, #0B0B0D 70%)"
              : "radial-gradient(circle at 50% 42%, #FFFFFF 0%, #EEF0F4 72%)",
          }}
        >
          <motion.div
            initial={{ scale: 0.86, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
            className="relative flex flex-col items-center"
          >
            <div className="relative mb-5">
              <div
                className="absolute -inset-4 rounded-full blur-2xl transition-opacity duration-500"
                style={{
                  background: "color-mix(in srgb, var(--sos-primary-fill) 22%, transparent)",
                  opacity: glow ? 1 : 0,
                }}
              />
              <Ring size={64} stroke={6} glow={glow} animate="draw" />
            </div>

            <motion.h1
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.25, duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
              className="sos-display text-[28px] font-bold tracking-[-0.03em]"
              style={{ color: dark ? "#EDEDEF" : "#0F1115" }}
            >
              Studio OS
            </motion.h1>

            <motion.p
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.38, duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
              className="text-[12px] tracking-[0.14em] uppercase mt-1"
              style={{ color: dark ? "#A1A1AA" : "#5F6672" }}
            >
              The Chanting Studio
            </motion.p>

            {/* Subtle loading bar */}
            <div
              className="w-28 h-1 rounded-full overflow-hidden mt-6"
              style={{ background: dark ? "#26262B" : "#E1E5EE" }}
            >
              <motion.div
                initial={{ x: "-100%" }}
                animate={{ x: "0%" }}
                transition={{ duration: 1.05, ease: [0.22, 1, 0.36, 1] }}
                className="h-full rounded-full"
                style={{ background: "var(--sos-grad-x)" }}
              />
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

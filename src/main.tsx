import React, { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';

// Route-aware boot: Studio OS and the client portal skip the marketing-site
// bundle entirely, which keeps their first load small on mobile.
const root = createRoot(document.getElementById('root')!);
const path = window.location.pathname;
const goHome = () => window.location.assign('/');

// A tab left open while the site was updated asks for files that are gone. Load the new version once instead of going blank.
window.addEventListener('vite:preloadError', () => {
  try {
    if (Date.now() - Number(sessionStorage.getItem('tcs_reloaded_at') || 0) < 60000) return;
    // Only when the site itself answers: on a dropped connection the page stays.
    void fetch('/', { method: 'HEAD', cache: 'no-store' }).then((r) => {
      if (!r.ok) return;
      sessionStorage.setItem('tcs_reloaded_at', String(Date.now()));
      window.location.reload();
    }).catch(() => {});
  } catch { /* storage is off: leave the page as it is */ }
});

const boot = async () => {
  if (path.replace(/\/+$/, '') === '/studio-os/premiere') {
    const { default: PremiereWorkspaceApp } = await import('./studio-os/PremiereWorkspaceApp');
    root.render(<StrictMode><PremiereWorkspaceApp /></StrictMode>);
  } else if (path === '/studio-os' || path.startsWith('/studio-os/')) {
    const { default: StudioOSApp } = await import('./studio-os/StudioOSApp');
    root.render(<StrictMode><StudioOSApp onNavigateHome={goHome} /></StrictMode>);
  } else if (path.startsWith('/i/')) {
    // Client invoice share link.
    const { default: PublicInvoice } = await import('./invoicing/PublicInvoice');
    root.render(<StrictMode><PublicInvoice /></StrictMode>);
  } else if (path === '/portal' || path.startsWith('/portal/')) {
    const { default: PortalApp } = await import('./portal/PortalApp');
    root.render(<StrictMode><PortalApp onNavigateHome={goHome} /></StrictMode>);
  } else if (["/", "/brand-films", "/ai-commercials", "/product-videos", "/trailers", "/epic-cinema", "/for-agencies", "/about", "/contact", "/thank-you"].includes(path.replace(/(.)\/+$/, "$1"))) {
    // Homepage + ad landings: the lightweight entry (no admin, toast or animation bundles).
    const { default: HomeApp } = await import('./home/HomeApp');
    root.render(<StrictMode><HomeApp /></StrictMode>);
  } else {
    const { default: App } = await import('./App.tsx');
    root.render(<StrictMode><App /></StrictMode>);
  }
};
/** Fade the branded boot loader out once the first real frame has painted. */
const hideBootLoader = () => {
  const el = document.getElementById('boot-loader');
  if (!el) return;
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      el.classList.add('boot-done');
      setTimeout(() => el.remove(), 600);
    })
  );
};
boot()
  .catch((err) => console.error(err))
  .finally(() => {
    // Open straight onto the top video or image: wait for its first frame, but never long.
    const hero = (window as { __heroReady?: Promise<unknown> }).__heroReady;
    Promise.race([hero, new Promise((r) => setTimeout(r, hero ? 1800 : 0))]).then(() => setTimeout(hideBootLoader, 60));
  });
// Safety net: never leave the loader up.
setTimeout(hideBootLoader, 8000);

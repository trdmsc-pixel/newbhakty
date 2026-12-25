const CACHE_NAME = "studio-os-shell-v4";
const SHELL_URLS = ["/studio-os", "/studio-os-manifest.json", "/favicon.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_URLS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (!url.pathname.startsWith("/studio-os")) return;
  event.respondWith(
    fetch(event.request).catch(() => caches.match("/studio-os") || caches.match(event.request))
  );
});

// Phase 2 Web Push Notification Handler
// Triggered only for: promises due <= 3h, client portal approvals/changes, or project forecast turning late
self.addEventListener("push", (event) => {
  let payload = {
    title: "Studio OS",
    body: "Studio OS alert",
    url: "/studio-os",
    tag: "studio-os-alert",
  };
  try {
    if (event.data) {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    }
  } catch {
    // Unreadable content: still show the default notification. Apple ends the subscription if a push shows nothing.
  }

  event.waitUntil(payload.renders ? showRenders(payload) :
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: "/favicon.png",
      badge: "/favicon.png",
      tag: payload.tag || "studio-os-alert",
      data: { url: payload.url || "/studio-os", kind: payload.kind, title: payload.title },
    })
  );
});

// Renders: one notification, replaced in place. Quiet while it runs, a sound when something ends.
async function showRenders(p) {
  if (!p.mustShow) {
    // Studio OS is in front of you and shows this itself. (Apple requires every push to be shown.)
    const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (open.some((c) => c.url.includes("/studio-os") && c.visibilityState === "visible")) {
      (await self.registration.getNotifications({ tag: "renders" })).forEach((n) => n.close());
      return;
    }
  }
  const options = {
    body: p.body,
    icon: "/studio-os-icon-192.png",
    badge: "/favicon.png",
    tag: "renders",
    silent: !!p.silent,
    renotify: !p.silent,
    timestamp: Date.now(),
    data: { url: p.url || "/studio-os/workspace", code: p.code, progress: !!p.progress },
  };
  if (p.image) options.image = p.image;
  return self.registration.showNotification(p.title, options);
}

// Swiped away while rendering: this device gets no more progress until another run starts. The result still comes.
self.addEventListener("notificationclose", (event) => {
  if (!event.notification.data || !event.notification.data.progress) return;
  event.waitUntil(
    self.registration.pushManager.getSubscription()
      .then((s) => s && fetch("/api/studio-os/push-mute", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpoint: s.endpoint }) }))
      .catch(() => {})
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || "/studio-os";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (client.url.includes("/studio-os") && "focus" in client) {
          const d = event.notification.data || {};
          client.postMessage(d.code ? { type: "sos-open-prompt", code: d.code } : { type: "sos-open-update", url: targetUrl, kind: d.kind, title: d.title });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});

// The phone replaced this device's push address: tell the server, or alerts would quietly stop.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil((async () => {
    const old = event.oldSubscription;
    let fresh = event.newSubscription || (await self.registration.pushManager.getSubscription());
    if (!fresh && old && old.options) fresh = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: old.options.applicationServerKey });
    if (!fresh || !old || fresh.endpoint === old.endpoint) return; // otherwise the app repairs it when next opened
    await fetch("/api/studio-os/push-renew", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ old: old.endpoint, subscription: fresh.toJSON() }) });
  })().catch(() => {}));
});

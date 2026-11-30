// Aiyo service worker: shows helper notifications sent by the tower (FCM web
// push, data-only) and opens the helper inbox when one is tapped.

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = {};
  }
  const data = payload.data || {};
  const note = payload.notification || {};
  const title = note.title || data.title || "Someone needs help";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: note.body || data.body || "Tap to answer.",
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      tag: "aiyo-request",
      renotify: true,
      data: { url: data.url || "/#/help" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/#/help";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
      for (const w of wins) {
        if ("focus" in w) {
          w.navigate(url).catch(() => {});
          return w.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

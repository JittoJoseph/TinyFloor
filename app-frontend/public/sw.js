// TinyFloor's service worker, for push notifications only (lib/push.ts). It
// caches nothing and answers no requests, so the app always loads as deployed.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// A direct message or a mention, sent while TinyFloor was closed, or someone
// waiting for a seat (worker-realtime's push.ts): { title, body, tag, url, sticky }.
self.addEventListener("push", (event) => {
  let data;
  try {
    data = event.data.json();
  } catch {
    return;
  }
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(data.title, {
        body: data.body,
        tag: data.tag,
        icon: "/icon-192.png",
        requireInteraction: !!data.sticky,
        data: { url: data.url },
      }),
      // The installed app's icon gets a dot; the app sets the real count, or clears it, once it's open.
      self.navigator.setAppBadge?.().catch(() => {}),
    ]),
  );
});

// Clicked: a TinyFloor window that's open goes there without reloading (and
// leaving a call); otherwise a new one opens at the conversation.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url ?? "/", self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = windows.find((client) => client.focused) ?? windows[0];
      if (open) {
        await open.focus();
        open.postMessage({ type: "open", url });
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});

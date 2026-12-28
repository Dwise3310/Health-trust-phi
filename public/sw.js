self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data ? event.data.text() : "" };
  }

  const title = payload.title || "Sure Health update";
  const target = typeof payload.url === "string" && payload.url.startsWith("/")
    ? payload.url
    : "/dashboard/notifications";

  event.waitUntil(
    self.registration.showNotification(title, {
      body: payload.body || "There is a new update on your Sure Health account.",
      icon: "/favicon.svg",
      badge: "/favicon.svg",
      tag: payload.tag || "sure-health-update",
      data: { url: target },
      renotify: false,
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = event.notification.data && typeof event.notification.data.url === "string"
    ? event.notification.data.url
    : "/dashboard/notifications";

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if ("focus" in client) {
        await client.focus();
        if ("navigate" in client) await client.navigate(target);
        return;
      }
    }
    await self.clients.openWindow(target);
  })());
});

self.addEventListener("pushsubscriptionchange", () => {
  // Subscriptions are re-saved when the member next opens Notifications
  // and chooses Enable browser notifications again.
});

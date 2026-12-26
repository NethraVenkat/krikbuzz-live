self.addEventListener("push", (event) => {
  let data;
  try {
    data = event.data?.json();
  } catch {
    return;
  }
  if (typeof data?.title !== "string" || typeof data.body !== "string") return;
  const url = new URL(data.url || "/", self.location.origin);
  if (url.origin !== self.location.origin || url.pathname !== "/") return;
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: "/mark.svg",
      tag: data.tag,
      data: { url: url.href },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(
    event.notification.data?.url || "/",
    self.location.origin,
  );
  if (url.origin !== self.location.origin || url.pathname !== "/") return;
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((windows) => {
        const existing = windows.find((client) => client.url === url.href);
        return existing ? existing.focus() : self.clients.openWindow(url.href);
      }),
  );
});

const shownWicketAlerts = new Set();
const pendingWicketAlerts = new Set();

async function showWicketAlert(data, delivery) {
  if (
    typeof data?.title !== "string" ||
    typeof data.body !== "string" ||
    typeof data.url !== "string" ||
    !(delivery === "web-push"
      ? /^wicket-(?:test-)?(live|demo)-\d+$/
      : /^wicket-(live|demo)-\d+$/).test(data.tag)
  )
    return;
  const url = new URL(data.url || "/", self.location.origin);
  if (url.origin !== self.location.origin || url.pathname !== "/") return;
  const { tag } = data;
  if (pendingWicketAlerts.has(tag) || shownWicketAlerts.has(tag)) return;
  pendingWicketAlerts.add(tag);
  try {
    const visible = await self.registration.getNotifications({ tag });
    if (!visible.length)
      await self.registration.showNotification(data.title, {
        body: data.body,
        icon: "/icon-192.png",
        tag,
        data: { url: url.href, delivery },
      });
    shownWicketAlerts.add(tag);
    if (shownWicketAlerts.size > 256)
      shownWicketAlerts.delete(shownWicketAlerts.values().next().value);
  } finally {
    pendingWicketAlerts.delete(tag);
  }
}

self.addEventListener("push", (event) => {
  let data;
  try {
    data = event.data?.json();
  } catch {
    return;
  }
  event.waitUntil(showWicketAlert(data, "web-push"));
});

self.addEventListener("message", (event) => {
  if (
    event.source?.type === "window" &&
    event.data?.type === "wicket-notification"
  )
    event.waitUntil(showWicketAlert(event.data.notification, "scorecard"));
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

import { read, save } from "./match.js";

const preferenceKey = (match, userId) =>
  "krikbuzz.alerts." + match + "." + userId;

export function wicketNotification(ball, spoilerFree) {
  const query = new URLSearchParams({ match: ball.matchId });
  if (spoilerFree) query.set("at", String(Math.max(1, ball.seq - 1)));
  return {
    title: spoilerFree ? "A big moment just happened" : "Wicket!",
    body: spoilerFree
      ? "Open the scorecard to see it when you're ready."
      : `${ball.teamName || ball.team} ${ball.scoreAfter.runs}/${ball.scoreAfter.wickets} · ${ball.label}`,
    url: "/?" + query.toString(),
    tag: "wicket-" + ball.matchId + "-" + ball.seq,
  };
}

export function readWicketAlerts(match, userId) {
  return userId ? read(preferenceKey(match, userId), null) : null;
}

export function saveWicketAlerts(match, userId, preference) {
  save(preferenceKey(match, userId), preference);
}

export async function notifyLiveWicket(ball, userId, delayed, onNotification) {
  if (!ball.wicket || !userId) return;
  const preference = readWicketAlerts(ball.matchId, userId);
  const now = Date.now();
  const recordedAt = Date.parse(ball.recordedAt);
  if (
    !preference ||
    preference.round !== ball.roundId ||
    preference.afterSeq >= ball.seq ||
    preference.expiresAt <= now ||
    !Number.isFinite(recordedAt) ||
    now - recordedAt > 120000 ||
    globalThis.Notification?.permission !== "granted"
  )
    return;
  const notification = wicketNotification(ball, preference.spoilerFree || delayed);
  onNotification(notification);
  const registration = await navigator.serviceWorker?.getRegistration();
  registration?.active?.postMessage({
    type: "wicket-notification",
    notification: wicketNotification(ball, true),
  });
}

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";
import {
  notifyLiveWicket,
  saveWicketAlerts,
  wicketNotification,
} from "../src/wicket-alerts.js";

const wicket = {
  wicket: true,
  matchId: "live",
  roundId: 3,
  seq: 42,
  teamName: "Stars",
  label: "7.4",
  scoreAfter: { runs: 53, wickets: 3 },
};

test("the live scorecard alerts only for fresh wickets in the subscribed round", async (t) => {
  const storage = new Map();
  const messages = [];
  const displayed = [];
  const show = (notice) => displayed.push(notice);
  for (const [name, value] of Object.entries({
    localStorage: {
      getItem: (key) => storage.get(key),
      setItem: (key, data) => storage.set(key, data),
    },
    Notification: { permission: "granted" },
    navigator: {
      serviceWorker: {
        getRegistration: async () => ({
          active: { postMessage: (message) => messages.push(message) },
        }),
      },
    },
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else delete globalThis[name];
    });
  }
  const ball = { ...wicket, recordedAt: new Date().toISOString() };
  saveWicketAlerts("live", "fan", {
    round: 3,
    afterSeq: 41,
    expiresAt: Date.now() + 60000,
    spoilerFree: false,
  });
  await notifyLiveWicket(ball, "other", false, show);
  await notifyLiveWicket({ ...ball, seq: 41 }, "fan", false, show);
  await notifyLiveWicket({ ...ball, roundId: 4 }, "fan", false, show);
  await notifyLiveWicket({ ...ball, recordedAt: "2025-01-01" }, "fan", false, show);
  await notifyLiveWicket({ ...ball, wicket: false }, "fan", false, show);
  await notifyLiveWicket(ball, "fan", true, show);
  await notifyLiveWicket(ball, "fan", false, show);
  saveWicketAlerts("live", "fan", null);
  await notifyLiveWicket(ball, "fan", false, show);
  assert.deepEqual(displayed, [wicketNotification(ball, true), wicketNotification(ball, false)]);
  assert.deepEqual(messages, [
    { type: "wicket-notification", notification: wicketNotification(ball, true) },
    { type: "wicket-notification", notification: wicketNotification(ball, true) },
  ]);
});

test("the service worker displays one notification across scorecard and push delivery", async () => {
  const handlers = new Map();
  const shown = [];
  const worker = await readFile(new URL("../public/push-worker.js", import.meta.url), "utf8");
  runInNewContext(worker, {
    URL,
    self: {
      location: { origin: "https://example.test" },
      addEventListener: (name, listener) => handlers.set(name, listener),
      registration: {
        getNotifications: async () => [],
        showNotification: async (title, options) => shown.push({ title, ...options }),
      },
    },
  });
  const notification = wicketNotification(wicket, false);
  const work = [];
  const waitUntil = (promise) => work.push(promise);
  handlers.get("message")({
    source: { type: "window" },
    data: { type: "wicket-notification", notification },
    waitUntil,
  });
  handlers.get("push")({ data: { json: () => notification }, waitUntil });
  await Promise.all(work);
  assert.equal(shown.length, 1);
  assert.equal(shown[0].tag, "wicket-live-42");
  assert.equal(shown[0].body, "Stars 53/3 · 7.4");
  assert.equal(shown[0].data.url, "https://example.test/?match=live");
  assert.equal(shown[0].data.delivery, "scorecard");
});

test("a closed scorecard opens one ball before a spoiler-free wicket", async () => {
  const handlers = new Map();
  const worker = await readFile(new URL("../public/push-worker.js", import.meta.url), "utf8");
  let shown, opened, task;
  runInNewContext(worker, {
    URL,
    self: {
      location: { origin: "https://example.test" },
      addEventListener: (name, listener) => handlers.set(name, listener),
      registration: {
        getNotifications: async () => [],
        showNotification: async (title, options) => { shown = { title, ...options }; },
      },
      clients: {
        matchAll: async () => [],
        openWindow: async (url) => { opened = url; },
      },
    },
  });
  const waitUntil = (promise) => { task = promise; };
  handlers.get("push")({ data: { json: () => wicketNotification(wicket, true) }, waitUntil });
  await task;
  assert.doesNotMatch(shown.title + shown.body, /wicket|53\/3|7\.4/i);
  handlers.get("notificationclick")({ notification: { ...shown, close() {} }, waitUntil });
  await task;
  assert.equal(opened, "https://example.test/?match=live&at=41");
});

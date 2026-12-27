import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { preview } from "vite";
import { initialSeq, roundThrough } from "../src/match.js";
const server = await preview({
  build: { outDir: process.env.PREVIEW_DIR || "dist" },
  preview: { host: "127.0.0.1", port: 0 },
});
const url = "http://127.0.0.1:" + server.httpServer.address().port;
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || "chrome",
});
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  const connected = process.env.TEST_CONNECTED === "1";
  let head = initialSeq;
  if (connected) {
    await context.route("**/api/**", (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/auth/config")) return route.fulfill({ json: { required: false } });
      if (path.endsWith("/matches")) return route.fulfill({ json: [{ id: "demo", seq: head }] });
      if (path.endsWith("/replay")) return route.fulfill({ json: { balls: roundThrough(head) } });
      return route.fulfill({ status: 404, json: {} });
    });
    await context.routeWebSocket("**/ws?*", (socket) => {
      const since = Number(new URL(socket.url()).searchParams.get("since"));
      for (const ball of roundThrough(head)) {
        if (ball.seq > since) socket.send(JSON.stringify({ type: "ball", ...ball }));
      }
      socket.send(JSON.stringify({ type: "ready", seq: head }));
    });
  }
  const manifest = await (await fetch(url + "/manifest.webmanifest")).json();
  assert.ok(manifest.icons.some((icon) => icon.sizes === "192x192"));
  assert.ok(manifest.icons.some((icon) => icon.sizes === "512x512"));
  const offlineScorecard = url + manifest.shortcuts[0].url;
  page.on("pageerror", (error) => console.error(error.message));
  page.on("requestfailed", (request) =>
    console.error(request.url(), request.failure()),
  );
  await page.goto(offlineScorecard);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.locator(".score").waitFor();
  if (connected) await page.locator(".status").filter({ hasText: /^Connected$/ }).waitFor();
  await page.getByRole("cell", { name: /Arjun Rao/ }).waitFor();
  const savedTable = await page.locator(".scorecard table").first().innerText();
  await context.setOffline(true);
  await page.getByText("Offline · showing saved score").waitFor();
  const before = await page.locator(".score").innerText();
  await page.close();
  const reopened = await context.newPage();
  await reopened.goto(offlineScorecard);
  await reopened.locator(".score").waitFor();
  assert.equal(await reopened.locator(".score").innerText(), before);
  assert.equal(await reopened.locator(".scorecard table").first().innerText(), savedTable);
  if (connected) {
    await reopened.getByRole("button", { name: "Ask the match", exact: true }).first().click();
    await reopened.getByRole("button", { name: "Who is at the crease?" }).click();
    await reopened.getByText(/Saved scorecard · Innings/).waitFor();
    await reopened.keyboard.press("Escape");
    head += 3;
  } else {
    await reopened.waitForTimeout(2800);
  }
  await context.setOffline(false);
  await reopened.getByRole("button", { name: "60-second catch-up" }).click();
  await reopened.getByRole("dialog", { name: "60-second catch-up" }).waitFor();
  if (connected) {
    assert.match(await reopened.getByRole("dialog").innerText(), /3\s+Missed deliveries/);
  }
  console.log(
    "Production shell, offline reload, saved score and reconnect recap passed.",
  );
} finally {
  await browser.close();
  await new Promise((resolve) => server.httpServer.close(resolve));
}

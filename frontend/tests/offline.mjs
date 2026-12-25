import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { preview } from "vite";
const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const url = "http://127.0.0.1:" + server.httpServer.address().port;
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || "chrome",
});
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on("pageerror", (error) => console.error(error.message));
  page.on("requestfailed", (request) =>
    console.error(request.url(), request.failure()),
  );
  await page.goto(url);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.locator(".score").waitFor();
  await context.setOffline(true);
  await page.getByText("Offline · showing saved score").waitFor();
  const before = await page.locator(".score").innerText();
  await page.reload();
  await page.locator(".score").waitFor();
  assert.equal(await page.locator(".score").innerText(), before);
  await page.waitForTimeout(2800);
  await context.setOffline(false);
  await page.getByRole("button", { name: "View deliveries" }).waitFor();
  await page.getByRole("button", { name: "View deliveries" }).click();
  await page.getByRole("dialog", { name: "While you were away" }).waitFor();
  console.log(
    "Production shell, offline reload, saved score and reconnect recap passed.",
  );
} finally {
  await browser.close();
  await new Promise((resolve) => server.httpServer.close(resolve));
}

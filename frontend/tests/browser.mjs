import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { initialSeq, ballAt } from "../src/match.js";
const url = process.env.TEST_URL || "http://127.0.0.1:5173";
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || "chrome",
  headless: true,
});
try {
  const page = await browser.newPage({
      viewport: { width: 1440, height: 1000 },
    }),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    // Keep prediction deadlines stable while browser actions are scheduled.
    Date.now = () => 1_800_000_000_000;
  });
  await page.goto(url);
  await page.locator(".score").waitFor();
  // Fix the live head just after the scripted wicket and run the actual sync flow.
  await page.evaluate(() =>
    localStorage.setItem(
      "krikbuzz.demo.epoch",
      JSON.stringify(Date.now() - 10000),
    ),
  );
  await page.reload();
  await page.getByRole("button", { name: "Sync my broadcast" }).click();
  await page
    .getByLabel("Delivery on your screen")
    .selectOption(String(initialSeq));
  await page.getByRole("button", { name: "I just saw this ball" }).click();
  await page.getByRole("button", { name: "Pause here" }).click();
  await page.reload();
  assert.match(await page.locator(".score").innerText(), /14.2/);
  await page
    .getByRole("button", { name: "Ask the match", exact: true })
    .first()
    .click();
  await page.getByRole("button", { name: "Who is at the crease?" }).click();
  assert.match(await page.locator(".receipt").innerText(), /Arjun Rao/);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Next ball" }).click();
  assert.match(await page.locator(".score").innerText(), /14.3/);
  await page.getByRole("button", { name: "Go live", exact: true }).click();
  await page.getByRole("button", { name: "Scorecard", exact: true }).click();
  await page.getByRole("cell", { name: /Arjun Rao/ }).waitFor();
  await page
    .getByRole("button", { name: "Predictions", exact: true })
    .first()
    .click();
  await page.locator(".choices button").first().click();
  await page.getByRole("button", { name: "Submit prediction" }).click();
  await page.getByLabel("Display name").fill("Test fan");
  await page.getByRole("button", { name: "Join demo", exact: true }).click();
  await page.getByRole("button", { name: "Submit prediction" }).click();
  await page.getByRole("button", { name: "Prediction submitted" }).waitFor();
  await page
    .getByRole("button", { name: "Fan chat", exact: true })
    .first()
    .click();
  await page.getByLabel("Chat message").fill("Great over");
  await page.getByRole("button", { name: "Send message" }).click();
  await page.getByText("Great over", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Krikbuzz Live home" }).click();
  for (const width of [1440, 768, 390, 360]) {
    await page.setViewportSize({ width, height: 850 });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "Overflow at " + width,
    );
    if (process.env.SAVE_PREVIEWS && [1440, 390].includes(width)) {
      await mkdir("previews", { recursive: true });
      await page.screenshot({
        path: "previews/" + (width === 1440 ? "desktop" : "mobile") + ".png",
      });
    }
  }
  await page.getByRole("button", { name: "Sync my broadcast" }).click();
  await page.keyboard.press("Escape");
  assert.deepEqual(errors, []);
  console.log(
    "Browser checks passed: alignment, pause/reload, scoped Ask, wicket reveal, live switch, scorecard, profile, prediction, chat, mobile and desktop layout.",
  );
} finally {
  await browser.close();
}

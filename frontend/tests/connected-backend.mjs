import { chromium } from "playwright-core";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || "chrome",
});
try {
  const page = await browser.newPage(),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(process.env.TEST_URL || "http://127.0.0.1:5174");
  await page.getByText("Connected match service", { exact: true }).waitFor();
  await page
    .locator(".status")
    .filter({ hasText: /^Connected$/ })
    .waitFor();
  await page
    .getByRole("button", { name: "Ask the match", exact: true })
    .first()
    .click();
  await page.getByRole("button", { name: "Who is at the crease?" }).click();
  await page.locator(".receipt").waitFor();
  assert.match(await page.locator(".receipt").innerText(), /crease/);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("button", { name: "Create an account" }).click();
  await page.getByLabel("Display name").fill("Integration fan");
  await page.getByLabel("Email").fill(randomUUID() + "@example.test");
  await page.getByLabel("Password").fill(randomUUID());
  await page
    .getByRole("button", { name: "Create account", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Account for Integration fan" })
    .waitFor();
  await page.reload();
  await page
    .getByRole("button", { name: "Account for Integration fan" })
    .waitFor();
  await page
    .getByRole("link", { name: "Fan chat", exact: true })
    .first()
    .click();
  await page.getByLabel("Chat message").fill("you idiot");
  await page.getByRole("button", { name: "Send message" }).click();
  await page.getByText("This message was blocked by moderation.").waitFor();
  assert.equal(await page.getByLabel("Chat message").inputValue(), "you idiot");
  assert.deepEqual(errors, []);
  console.log(
    "Connected browser passed: real HTTP/WS service, grounded Ask, local signup, refresh and moderated chat.",
  );
} finally {
  await browser.close();
}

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
  await page.getByRole("link", { name: "Predictions", exact: true }).first().click();
  const choices = page.locator(".choices").getByRole("button");
  assert.equal(await choices.count(), 3);
  for (const choice of await choices.all()) {
    await choice.click();
    assert.equal(await choice.getAttribute("aria-pressed"), "true");
  }
  await page.getByRole("button", { name: "Submit prediction" }).click();
  await page.getByRole("button", { name: "Prediction submitted" }).waitFor();
  assert.ok(await page.getByRole("button", { name: "Prediction submitted" }).isDisabled());
  await page
    .getByRole("link", { name: "Fan chat", exact: true })
    .first()
    .click();
  await page.getByLabel("Chat message").fill("you idiot");
  await page.getByRole("button", { name: "Send message" }).click();
  await page.getByText("This message was blocked by moderation.").waitFor();
  assert.equal(await page.getByLabel("Chat message").inputValue(), "you idiot");
  await page.getByLabel("Chat message").fill("Great cricket today");
  await page.getByRole("button", { name: "Send message" }).click();
  await page.getByText("Great cricket today", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Watch room", exact: true }).click();
  await page.getByRole("button", { name: "Start watch room" }).click();
  const room = page.getByRole("dialog", { name: "Watch room" });
  await room.getByText(/You are hosting this room/).waitFor();
  const invite = await room.getByLabel("Invite link").inputValue();
  assert.match(invite, /#room=[\da-f-]{36}$/);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await room.getByRole("button", { name: "Copy invite" }).click();
  await room.getByText("Invite copied.").waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), invite);
  await room.getByRole("textbox", { name: "Room message", exact: true }).fill("Live from this delivery");
  await room.getByRole("button", { name: "Send", exact: true }).click();
  await room.getByText("Live from this delivery").waitFor();
  await room.getByRole("button", { name: "Close dialog" }).click();
  await page.getByRole("link", { name: "Replay", exact: true }).first().click();
  const replay = page.getByRole("region", { name: "Replay controls" });
  await replay.getByRole("button", { name: "Previous ball" }).click();
  await page.getByRole("button", { name: "Room chat", exact: true }).click();
  await room.getByText("No visible messages at this delivery.").waitFor();
  await room.getByRole("button", { name: "Leave room" }).click();
  assert.equal(new URL(page.url()).hash, "");
  await page.getByRole("button", { name: "Account for Integration fan" }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "Connected browser passed: HTTP and WebSockets, signup, refresh, sign-out, Ask, prediction choices and submission, moderated chat, and watch room creation, invite, chat, rewind and leave.",
  );
} finally {
  await browser.close();
}

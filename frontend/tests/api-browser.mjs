import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { roundThrough, initialSeq, ballAt, askAt } from "../src/match.js";
const server = await createServer({
  server: { host: "127.0.0.1", port: 0, hmr: false },
  define: { "import.meta.env.VITE_MATCH_SOURCE": '"api"' },
});
await server.listen();
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || "chrome",
});
try {
  const page = await browser.newPage();
  let head = initialSeq,
    socket,
    askedSeq,
    chatAuthorized = false,
    replays = [];
  await page.route("**/api/**", async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      path = url.pathname;
    let status = 200,
      body = {};
    if (path.endsWith("/balls")) {
      const since = Number(url.searchParams.get("since"));
      replays.push(since);
      body = { balls: roundThrough(head).filter((x) => x.seq > since) };
    } else if (path.endsWith("/ask")) {
      const args = req.postDataJSON();
      askedSeq = args.asOfSeq;
      body = { answer: askAt(args.question, roundThrough(askedSeq)) };
    } else if (path.endsWith("/auth/login"))
      body = {
        token: "fixture-token",
        user: { id: "demo-fan", name: "Example fan" },
      };
    else if (path.endsWith("/auth/refresh")) status = 401;
    else if (path.endsWith("/leaderboard")) body = { leaderboard: [] };
    else if (path.endsWith("/mine")) body = { predictions: [] };
    else if (path.endsWith("/chat") && req.method() === "GET")
      body = { messages: [] };
    else if (path.endsWith("/chat")) {
      chatAuthorized = req.headers().authorization === "Bearer fixture-token";
      status = 422;
      body = { message: "This message was blocked by moderation." };
    } else status = 404;
    await route.fulfill({ status, json: body });
  });
  await page.routeWebSocket("**/ws?*", (s) => {
    socket = s;
  });
  await page.goto("http://127.0.0.1:" + server.httpServer.address().port);
  await page.getByText("Live connection", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Sync my broadcast" }).click();
  await page
    .getByLabel("Delivery on your screen")
    .selectOption(String(initialSeq));
  await page.getByRole("button", { name: "I just saw this ball" }).click();
  await page.getByRole("button", { name: "Pause here" }).click();
  head++;
  socket.send(JSON.stringify({ type: "ball", ...ballAt(head) }));
  await page
    .getByRole("button", { name: "Ask the match", exact: true })
    .first()
    .click();
  await page.getByRole("button", { name: "Who is at the crease?" }).click();
  await page.getByText(/Arjun Rao and Aryan Das are at the crease/).waitFor();
  assert.equal(askedSeq, initialSeq);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Go live", exact: true }).click();
  await page.waitForFunction(() =>
    document.querySelector(".score")?.textContent.includes("14.3"),
  );
  head += 2;
  socket.close();
  await page.waitForFunction(() =>
    document.querySelector(".score")?.textContent.includes("14.5"),
  );
  assert.ok(replays.includes(initialSeq + 1));
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByLabel("Email").fill("fan@example.com");
  await page.getByLabel("Password").fill("fixture-password");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Sign in", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Fan chat", exact: true })
    .first()
    .click();
  await page.getByLabel("Chat message").fill("Moderation fixture");
  await page.getByRole("button", { name: "Send message" }).click();
  await page
    .getByText("This message was blocked by moderation.", { exact: true })
    .waitFor();
  assert.equal(chatAuthorized, true);
  assert.equal(
    await page.getByLabel("Chat message").inputValue(),
    "Moderation fixture",
  );
  console.log(
    "API adapter fixtures passed: socket replay, delayed Ask, bearer authorization, moderation feedback and preserved draft.",
  );
} finally {
  await browser.close();
  await server.close();
}

import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { preview } from "vite";
import { roundThrough, initialSeq, ballAt, askAt } from "../src/match.js";
const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || "chrome",
});
try {
  const page = await browser.newPage({ serviceWorkers: "block" });
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.addInitScript(() => {
    const subscription = {
      endpoint: "https://push.example.test/wicket",
      toJSON() {
        return { endpoint: this.endpoint, keys: { p256dh: "fixture", auth: "fixture" } };
      },
    };
    Object.defineProperty(Notification, "permission", { value: "granted" });
    Notification.requestPermission = async () => "granted";
    navigator.serviceWorker.getRegistration = async () => ({
      active: true,
      pushManager: { getSubscription: async () => subscription },
    });
    window.SpeechRecognition = class {
      start() {
        this.timer = setTimeout(() => {
          if (window.rejectDictation) {
            this.onerror?.({ error: "not-allowed" });
            return;
          }
          this.onresult?.({ results: [Object.assign(
            [{ transcript: "Who is the" }], { isFinal: false },
          )] });
          this.timer = setTimeout(() => this.stop(), 900);
        }, 30);
      }
      stop() {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          this.onresult?.({
            results: [Object.assign(
              [{ transcript: "Who is the top scorer?" }], { isFinal: true },
            )],
          });
          this.onend?.();
        }, 30);
      }
      abort() {
        clearTimeout(this.timer);
        this.onend?.();
      }
    };
  });
  let head = initialSeq,
    socket,
    askedSeq,
    chatAuthorized = false,
    bootstrappedAt,
    officialPlayer = false,
    alertOperations = [],
    replays = [];
  await page.route("https://www.youtube.com/embed/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<title>Test YouTube embed</title>" }),
  );
  await page.route("**/api/**", async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      path = url.pathname;
    let status = 200,
      body = {};
    if (path === "/api/auth/config") {
      body = { required: false };
    } else if (path === "/api/matches") {
      body = [
        {
          id: "demo",
          name: "Mumbai Mavericks vs Bengaluru Blaze",
          status: "live",
          seq: head,
        },
        { id: "live", name: "Real match fixture", status: "live", seq: head },
      ];
    } else if (path === "/api/feed-status") {
      const roundId = ballAt(head).roundId;
      body = {
        configured: true,
        state: officialPlayer ? "live" : "reconciliation_or_network",
        broadcaster: {
          url: "https://www.hotstar.com/in/sports",
          label: "JioHotstar (India)",
          alternate: {
            url: "https://www.willow.tv/live-cricket-stream/151668",
            label: "Willow TV (US & Canada)",
          },
          roundId,
        },
        ...(officialPlayer && {
          player: { url: "https://www.youtube.com/embed/7IKN6U_oHwE", roundId },
        }),
      };
    } else if (path === "/api/match-calendar") {
      body = {
        status: "available",
        fixtures: [
          {
            id: "71112",
            home: "India",
            away: "Sri Lanka",
            league: "Twenty20 International",
            startsAt: new Date(Date.now() - 3600000).toISOString(),
            status: "2nd Innings",
            innings: [{ team: "Sri Lanka", number: 2, runs: 156, wickets: 5, overs: 13.3 }],
          },
          {
            id: "42",
            home: "Sydney Sixers",
            away: "Brisbane Heat",
            league: "Big Bash League",
            startsAt: new Date(Date.now() + 3600000).toISOString(),
            status: "NS",
            innings: [],
          },
        ],
      };
    } else if (path.endsWith("/replay")) {
      bootstrappedAt = Number(url.searchParams.get("at"));
      body = {
        balls: roundThrough(bootstrappedAt).filter(
          (ball) => ball.seq <= bootstrappedAt,
        ).map((ball) => path.includes("/live/")
          ? { ...ball, source: "sportmonks", matchId: "live" }
          : ball),
      };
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
    else if (path.endsWith("/auth/reset-password")) {
      assert.equal(req.postDataJSON().email, "fan@example.com");
      body = { ok: true };
    } else if (path.includes("/wicket-alerts")) {
      const operation = path.split("/").at(-1);
      assert.equal(req.postDataJSON().endpoint, "https://push.example.test/wicket");
      alertOperations.push(operation);
      if (operation === "wicket-alerts") {
        assert.equal(req.postDataJSON().spoilerFree, false);
        body = { subscribed: true, round: ballAt(head).roundId, afterSeq: head, expiresAt: Date.now() + 3600000 };
      }
      if (operation === "test") body = { delaySeconds: 10 };
    } else if (path.endsWith("/leaderboard")) body = { leaderboard: [] };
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
    const params = new URL(s.url()).searchParams;
    const since = Number(params.get("since"));
    const real = params.get("matchId") === "live";
    replays.push(since);
    for (const ball of roundThrough(head)) {
      if (ball.seq > since) s.send(JSON.stringify({
        type: "ball",
        ...ball,
        ...(real && { source: "sportmonks", matchId: "live" }),
      }));
    }
    s.send(JSON.stringify({ type: "ready", seq: head }));
  });
  const initialFeedStatus = page.waitForResponse("**/api/feed-status");
  await page.goto("http://127.0.0.1:" + server.httpServer.address().port, {
    waitUntil: "domcontentloaded",
    timeout: 60000,
  });
  let connection;
  const deadline = Date.now() + 20000;
  do {
    connection = (await page.locator(".status").allTextContents())[0]?.trim();
    if (connection === "Connected") break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  } while (Date.now() < deadline);
  assert.equal(connection, "Connected");
  assert.equal(bootstrappedAt, initialSeq);
  assert.ok(!replays.includes(0));
  assert.equal((await (await initialFeedStatus).json()).state, "reconciliation_or_network");
  const commentary = page.getByRole("region", { name: "Ball commentary" });
  const deliveries = commentary.locator(".delivery");
  const initialDeliveryCount = await deliveries.count();
  await commentary.getByRole("button", { name: "Earlier deliveries" }).click();
  assert.ok(await deliveries.count() > initialDeliveryCount);
  await page.getByLabel("Filter deliveries").selectOption("Wickets");
  assert.equal(await deliveries.count(), await commentary.locator(".wicket-delivery").count());
  await page.getByLabel("Filter deliveries").selectOption("Boundaries");
  assert.ok(await deliveries.count() > 0);
  await page.getByLabel("Filter deliveries").selectOption("All balls");
  await page.getByRole("button", { name: "Pause feed" }).click();
  await page.getByRole("button", { name: "Resume feed" }).click();
  await page.getByRole("button", { name: "Scorecard", exact: true }).click();
  await page.getByRole("cell", { name: /Arjun Rao/ }).waitFor();
  assert.equal(
    await page.getByText("The real match feed is waiting for verified data.", { exact: true }).count(),
    0,
  );
  await page.getByRole("button", { name: "Commentary", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 850 });
  await page.getByRole("button", { name: "Sync", exact: true }).click();
  const mobileSync = page.getByRole("dialog");
  await mobileSync.getByLabel("Delivery on your screen").selectOption(String(initialSeq));
  assert.ok(await mobileSync.getByRole("button", { name: "I just saw this ball" }).isEnabled());
  await mobileSync.getByRole("button", { name: "Close dialog" }).click();
  await page.setViewportSize({ width: 1280, height: 850 });
  await page
    .getByRole("button", { name: "Match calendar", exact: true })
    .click();
  await page
    .getByRole("heading", { name: "Sydney Sixers vs Brisbane Heat" })
    .waitFor();
  await page.keyboard.press("Escape");
  await page
    .getByRole("button", { name: "Replay timeline", exact: true })
    .click();
  await page.getByRole("slider", { name: "Replay position" }).waitFor();
  assert.match(
    await page.getByRole("slider").getAttribute("aria-valuetext"),
    /14.2/,
  );
  await page.keyboard.press("Escape");
  await page
    .getByRole("button", { name: "Explain delivery 14.2", exact: true })
    .first()
    .click();
  await page.getByRole("heading", { name: "Explain this ball" }).waitFor();
  await page.keyboard.press("Escape");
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
  await page.getByRole("button", { name: "Dictate question" }).click();
  await page.getByText("Who is the", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Stop dictation" }).click();
  await page.waitForFunction(
    () =>
      document.querySelector('[aria-label="Your match question"]')?.value ===
      "Who is the top scorer?",
  );
  await page.getByRole("button", { name: "Ask question", exact: true }).click();
  await page.getByText(/runs this innings\./).waitFor();
  assert.equal(askedSeq, initialSeq);
  const question = page.getByLabel("Your match question");
  await question.fill("How many extras?");
  await page.getByRole("button", { name: "Dictate question" }).click();
  await page.getByText("Who is the", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Cancel dictation" }).click();
  assert.equal(await question.inputValue(), "How many extras?");
  await page.evaluate(() => { window.rejectDictation = true; });
  await page.getByRole("button", { name: "Dictate question" }).click();
  await page.getByText(/Microphone access is disabled/).waitFor();
  assert.equal(await question.inputValue(), "How many extras?");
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
  await page
    .getByRole("button", { name: "60-second catch-up", exact: true })
    .click();
  await page.getByText("Missed deliveries", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Dismiss catch-up" }).click();
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await page.getByLabel("Email").fill("fan@example.com");
  await page.getByRole("button", { name: "Send reset link" }).click();
  await page.getByText(/Firebase will send a password reset link/).waitFor();
  await page.getByRole("button", { name: "Use an existing account" }).click();
  await page.getByLabel("Email").fill("fan@example.com");
  await page.getByLabel("Password").fill("fixture-password");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Sign in", exact: true })
    .click();
  await page.getByRole("button", { name: "Wicket alerts", exact: true }).click();
  const alerts = page.getByRole("dialog", { name: "Wicket alerts" });
  await alerts.getByLabel("Hide wicket and score details in the scorecard").uncheck();
  assert.ok(await alerts.getByRole("button", { name: "Test closed-app alert" }).isDisabled());
  await alerts.getByRole("button", { name: "Enable or update alerts" }).click();
  await alerts.getByText(/Wicket alerts enabled/).waitFor();
  await alerts.getByRole("button", { name: "Test closed-app alert" }).click();
  await alerts.getByText(/A test alert will be sent in 10 seconds/).waitFor();
  await alerts.getByRole("button", { name: "Stop alerts" }).click();
  await alerts.getByText(/Wicket alerts stopped/).waitFor();
  assert.ok(await alerts.getByRole("button", { name: "Test closed-app alert" }).isDisabled());
  assert.deepEqual(alertOperations, ["wicket-alerts", "test", "stop"]);
  await alerts.getByRole("button", { name: "Close dialog" }).click();
  await page
    .getByRole("link", { name: "Fan chat", exact: true })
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
  await page
    .getByRole("link", { name: "Fixtures", exact: true })
    .first()
    .click();
  assert.equal(new URL(page.url()).searchParams.get("page"), "fixtures");
  await page.getByLabel("Fixture source").selectOption("real");
  await page.getByRole("heading", { name: "In progress", exact: true }).waitFor();
  await page.getByRole("button", { name: "Details for India vs Sri Lanka" }).click();
  await page.getByText(/156\/5/).waitFor();
  await page.getByRole("button", { name: "Upcoming", exact: true }).click();
  assert.equal(await page.getByRole("heading", { name: "In progress", exact: true }).count(), 0);
  await page.getByRole("button", { name: "All matches", exact: true }).click();
  await page.getByLabel("Competition").selectOption("Big Bash League");
  await page.getByRole("searchbox", { name: "Search fixtures" }).fill("Sydney");
  await page
    .getByRole("heading", { name: "Sydney Sixers vs Brisbane Heat" })
    .waitFor();
  await page.getByRole("button", { name: "Details for Sydney Sixers vs Brisbane Heat" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Add to calendar" }).click();
  assert.equal((await download).suggestedFilename(), "krikbuzz-fixture.ics");
  await page.getByRole("button", { name: "Save match", exact: true }).click();
  await page
    .getByRole("button", { name: "Saved matches", exact: true })
    .first()
    .click();
  await page
    .getByRole("heading", { name: "Sydney Sixers vs Brisbane Heat" })
    .waitFor();
  await page.goBack();
  await page
    .getByRole("heading", { name: "Fan chat", exact: true })
    .first()
    .waitFor();
  await page.getByRole("link", { name: "Replay", exact: true }).first().click();
  const replay = page.getByRole("region", { name: "Replay controls" });
  const slider = replay.getByRole("slider", { name: "Replay position" });
  assert.match(await replay.locator("iframe").getAttribute("src"), /uhxpoob6-h4/);
  const markers = replay.locator(".replay-markers");
  await markers.locator("summary").click();
  const moments = markers.getByRole("button");
  assert.ok(await moments.count() > 1);
  await moments.last().click();
  assert.equal(await moments.last().getAttribute("aria-current"), "true");
  await moments.first().click();
  assert.equal(await moments.first().getAttribute("aria-current"), "true");
  await replay.getByRole("button", { name: "Previous ball" }).click();
  await replay.getByRole("button", { name: "Next ball" }).click();
  assert.equal(await moments.first().getAttribute("aria-current"), "true");
  await replay.locator(".replay-deliveries button").nth(1).click();
  assert.equal(await replay.locator(".replay-deliveries button").first().getAttribute("aria-current"), "true");
  await replay.getByRole("button", { name: "Back to video" }).click();
  const jump = page.getByLabel("Jump to over");
  await jump.selectOption({ index: 0 });
  assert.equal(await slider.inputValue(), "0");
  assert.ok(await replay.getByRole("button", { name: "Previous ball" }).isDisabled());
  await slider.press("ArrowRight");
  assert.equal(await slider.inputValue(), "1");
  await replay.getByRole("button", { name: "Play score replay" }).click();
  await replay.getByRole("button", { name: "Pause score replay" }).click();
  await replay.getByRole("button", { name: "Replay score from the start" }).click();
  await replay.getByRole("button", { name: "Pause score replay" }).waitFor();
  await replay.getByRole("button", { name: "Back to video" }).click();
  assert.ok(await replay.getByRole("button", { name: "Next ball" }).isDisabled());

  async function setVideo(id) {
    await replay.getByText("Play a YouTube live stream or replay", { exact: true }).click();
    await replay.getByLabel("YouTube link").fill("https://example.com/watch?v=" + id);
    await replay.getByRole("button", { name: "Play in Replay" }).click();
    await replay.getByRole("alert").waitFor();
    await replay.getByLabel("YouTube link").fill("https://www.youtube.com/live/" + id);
    await replay.getByRole("button", { name: "Play in Replay" }).click();
    assert.match(await replay.locator("iframe").getAttribute("src"), new RegExp(id));
  }
  await setVideo("Az52B-vdUsw");
  await page.getByRole("link", { name: "Real match", exact: true }).click();
  await page.getByText("Sportmonks", { exact: true }).waitFor();
  assert.equal(await replay.getByRole("link", { name: /Watch on Willow TV/ }).getAttribute("href"),
    "https://www.willow.tv/live-cricket-stream/151668");
  assert.equal(await replay.getByRole("link", { name: /Watch on JioHotstar/ }).getAttribute("href"),
    "https://www.hotstar.com/in/sports");
  await setVideo("qyDpetzHRBA");
  await page.reload();
  assert.match(await replay.locator("iframe").getAttribute("src"), /qyDpetzHRBA/);
  officialPlayer = true;
  await page.reload();
  await replay.getByTitle("Official live cricket telecast").waitFor();
  await replay.getByRole("button", { name: "Replay score from the start" }).click();
  await replay.getByRole("button", { name: "Pause score replay" }).waitFor();
  await replay.getByRole("button", { name: "Back to video" }).click();
  await replay.getByTitle("Official live cricket telecast").waitFor();
  officialPlayer = false;
  await page.getByRole("link", { name: "Simulation", exact: true }).click();
  assert.match(await replay.locator("iframe").getAttribute("src"), /Az52B-vdUsw/);
  await replay.getByText("Change YouTube video", { exact: true }).click();
  await replay.getByRole("button", { name: "Use cricket replay" }).click();
  assert.match(await replay.locator("iframe").getAttribute("src"), /uhxpoob6-h4/);

  await page.getByRole("link", { name: "Match centre", exact: true }).first().click();
  await page.getByRole("button", { name: "Key moments", exact: true }).click();
  const moment = page.locator("section.card").filter({ has: page.getByRole("heading", { name: "Key moments", exact: true }) });
  await moment.getByRole("button").first().click();
  await page.getByRole("heading", { name: "Explain this ball", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  for (const width of [
    320, 360, 390, 430, 768, 820, 841, 920, 1024, 1151, 1280, 1281, 1440, 1586,
  ]) {
    await page.setViewportSize({ width, height: 850 });
    const nav = page.getByRole("navigation", {
      name: width <= 840 ? "Mobile navigation" : "Main navigation",
      exact: true,
    });
    for (const name of [
      "Match centre",
      "Fixtures",
      "Replay",
      "Predictions",
      "Fan chat",
    ]) {
      await nav.getByRole("link", { name, exact: true }).click();
      await page
        .getByRole("heading", { name, exact: true, level: 1 })
        .waitFor();
      const content = {
        "Match centre": ".feed",
        Fixtures: ".fixture-expand",
        Replay: ".replay-controls",
        Predictions: ".picks-grid",
        "Fan chat": ".chat",
      };
      await page.locator(content[name]).first().waitFor();
      if (name === "Match centre" && width > 840) {
        const bounds = await page.evaluate(() => {
          const bottom = (selector) =>
            document.querySelector(selector).getBoundingClientRect().bottom;
          return [
            bottom(".feed"),
            bottom(".prediction"),
            bottom(".delivery:nth-child(5)"),
          ];
        });
        assert.ok(Math.abs(bounds[0] - bounds[1]) < 1, "Panels should align");
        assert.ok(bounds[2] <= bounds[0], "Five deliveries should fit");
      }
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        ),
        0,
        name + " overflows at " + width + " px",
      );
    }
  }
  assert.deepEqual(pageErrors, []);
  console.log(
    "API adapter passed: socket replay, delayed Ask, voice review, bearer authorization, moderation feedback, fixtures, replay controls, and all five pages at fourteen viewport widths.",
  );
} finally {
  await browser.close();
  await new Promise((resolve) => server.httpServer.close(resolve));
}

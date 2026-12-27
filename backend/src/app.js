import Fastify from "fastify";
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import staticFiles from "@fastify/static";
import { fileURLToPath } from "node:url";
import { DEMO_INTERVAL_MS, MatchStore, fail } from "./store.js";
import { createAuth } from "./auth.js";
import { createHub } from "./hub.js";
import { aiService, runWorker } from "./ai.js";
import { SportmonksStore } from "./sportmonks.js";
import { registerFanRooms } from "./fan-rooms.js";
import { broadcasterForFixture, createMatchCalendar } from "./match-calendar.js";
import { registerWicketAlerts } from "./wicket-alerts.js";

const str = (min, max) => ({ type: "string", minLength: min, maxLength: max });
const integer = (min, max = Number.MAX_SAFE_INTEGER) => ({
  type: "integer",
  minimum: min,
  maximum: max,
});
const shape = (properties, required = Object.keys(properties)) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
const credentials = {
  email: { ...str(3, 254), format: "email" },
  password: str(6, 256),
};
const textOf = (s) => {
  if (!s.trim()) throw fail(400, "Enter some text.");
  return s.trim();
};

export async function buildApp(settings, options = {}) {
  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 16384,
    ajv: { customOptions: { removeAdditional: true } },
  });
  const store = new MatchStore(
    settings.uri,
    settings.database,
    !!settings.geminiKey || options.ai?.enabled === true,
  );
  const live = settings.sportmonksToken
    ? new SportmonksStore(
        settings.uri,
        settings.database,
        settings.sportmonksToken,
        settings.sportmonksFixture,
        !!settings.geminiKey || options.ai?.enabled === true,
      )
    : null;
  let auth,
    hub,
    liveHub,
    stopWorker,
    stopLiveWorker,
    timer,
    ticking,
    poll,
    polling;
  app.addHook("preClose", async () => {
    clearInterval(timer);
    clearInterval(poll);
    if (ticking) await ticking;
    if (polling) await polling;
    if (stopWorker) await stopWorker();
    if (stopLiveWorker) await stopLiveWorker();
    if (hub) await hub.close();
    if (liveHub) await liveHub.close();
  });
  app.addHook("onClose", async () => {
    if (auth) await auth.close();
    await store.close();
    if (live) await live.close();
  });
  try {
    await store.init(options.seed);
    if (live) await live.initLive();
    auth = createAuth(store.db, settings);
    const ai = options.ai ?? aiService(settings, app.log);
    await app.register(cookie);
    await app.register(rateLimit, { global: false });
    if (settings.serveFrontend) {
      await app.register(staticFiles, {
        root: fileURLToPath(new URL("../../frontend/dist/", import.meta.url)),
        setHeaders(reply, path) {
          reply.header(
            "Cache-Control",
            /[\\/]assets[\\/]/.test(path)
              ? "public, max-age=31536000, immutable"
              : "no-cache",
          );
        },
      });
    }
    app.decorateRequest("fan", null);
    app.decorateRequest("matchStore", null);
    app.addHook("preHandler", async (req) => {
      if (req.params?.id !== undefined) {
        req.matchStore =
          req.params.id === "demo"
            ? store
            : req.params.id === "live"
              ? live
              : null;
        if (!req.matchStore || !(await req.matchStore.head())?.seq)
          throw fail(404, "Unknown match.");
      }
      if (
        req.method === "POST" &&
        req.headers.origin &&
        !settings.origins.includes(req.headers.origin)
      )
        throw fail(403, "Origin is not permitted.");
    });
    app.setErrorHandler((e, req, reply) => {
      const status = e.statusCode || 500;
      if (status >= 500)
        req.log.error({ message: e.message }, "Request failed");
      if (status === 429) reply.header("Retry-After", "10");
      reply.code(status).send({
        message: status === 500 ? "Match service unavailable." : e.message,
      });
    });
    const bearer = (req) =>
      /^Bearer (\S+)$/i.exec(req.headers.authorization || "")?.[1];
    const fan = async (req) => {
      req.fan = await auth.verify(bearer(req));
    };
    const calendar = createMatchCalendar(settings.sportmonksToken, app.log);
    app.get("/api/match-calendar", async () => {
      const result = await calendar.load();
      return {
        ...result,
        fixtures: result.fixtures.map((fixture) => ({
          ...fixture,
          broadcaster: broadcasterForFixture(fixture, settings.telecasts),
        })),
      };
    });
    app.get(
      "/api/match-calendar/:fixture/scorecard",
      {
        config: { rateLimit: { max: 40, timeWindow: "1 minute" } },
      },
      async (req) => calendar.scorecard(req.params.fixture),
    );
    await registerFanRooms(app, { store, live, fan, ai });
    const sendWicketAlert = await registerWicketAlerts(app, {
      store,
      live,
      fan,
      settings,
    });
    const queueWicket = (ball) => {
      if (ball?.wicket)
        sendWicketAlert(ball).catch(() =>
          app.log.warn("Wicket notification delivery failed"),
        );
    };
    const authLimit = { rateLimit: { max: 30, timeWindow: "1 minute" } };
    const cookies = {
      path: "/api/auth",
      httpOnly: true,
      sameSite: "strict",
      secure: settings.production,
      maxAge: 604800,
    };
    function signed(reply, result) {
      reply.setCookie("krikbuzz_refresh", result.refresh, cookies);
      reply.header("Cache-Control", "no-store");
      return { token: result.token, user: result.user };
    }
    app.get("/api/health", async (_req, reply) => {
      reply.header("Cache-Control", "no-store");
      reply.header("X-Krikbuzz-Time", Date.now());
      return { status: "ok" };
    });
    app.get("/api/feed-status", async (_req, reply) => {
      reply.header("Cache-Control", "no-store");
      return live
        ? live.readiness(settings.telecasts, async (id) => {
            const result = await calendar.load();
            const fixture = result.fixtures.find((item) => item.id === id);
            return fixture && {
              ...broadcasterForFixture(fixture),
              finished: fixture.status === "Finished",
              ...(result.status === "available" && {
                scoreSummary: {
                  updatedAt: result.updatedAt,
                  innings: fixture.innings.filter((innings) =>
                    Number.isSafeInteger(innings.runs) &&
                    Number.isSafeInteger(innings.wickets) &&
                    Number.isFinite(innings.overs),
                  ),
                },
              }),
            };
          }, settings.telecastEmbeds)
        : {
            provider: "sportmonks",
            configured: false,
            state: "missing_token",
            checkedAt: null,
          };
    });
    app.get("/api/version", async () => ({
      revision: process.env.RENDER_GIT_COMMIT || "local",
      authVerification: "firebase-public-keys",
    }));
    function authConfig() {
      return {
        apiKey: settings.firebaseKey,
        authDomain: settings.projectId + ".firebaseapp.com",
        projectId: settings.projectId,
      };
    }
    app.get("/api/auth/config", async (_req, reply) => {
      reply.header("Cache-Control", "no-store");
      if (settings.localAuth) return { required: false };
      return {
        required: true,
        firebase: authConfig(),
        methods: await auth.browserSignInMethods(),
      };
    });
    app.get("/api/auth/google/config", async (_req, reply) => {
      reply.header("Cache-Control", "no-store");
      if (settings.localAuth) return { required: false };
      return {
        required: true,
        firebase: authConfig(),
      };
    });
    app.post(
      "/api/auth/google",
      {
        schema: { body: shape({ idToken: str(1, 12000) }) },
        config: authLimit,
      },
      async (req, reply) => {
        const result = await auth.authenticateGoogle(req.body.idToken);
        reply.clearCookie("krikbuzz_refresh", cookies);
        return reply.header("Cache-Control", "no-store").send(result);
      },
    );
    app.post(
      "/api/auth/session",
      {
        schema: { body: shape({ idToken: str(1, 12000) }) },
        config: authLimit,
      },
      async (req, reply) => {
        const result = await auth.authenticateWeb(req.body.idToken);
        reply.clearCookie("krikbuzz_refresh", cookies);
        return reply.header("Cache-Control", "no-store").send(result);
      },
    );
    for (const signup of [false, true]) {
      const fields = signup
        ? { ...credentials, name: str(1, 60) }
        : credentials;
      app.post(
        "/api/auth/" + (signup ? "signup" : "login"),
        { schema: { body: shape(fields) }, config: authLimit },
        async (req, reply) => {
          if (signup) req.body.name = textOf(req.body.name);
          return signed(reply, await auth.authenticate(signup, req.body));
        },
      );
    }
    app.post("/api/auth/refresh", { config: authLimit }, async (req, reply) =>
      signed(reply, await auth.refresh(req.cookies.krikbuzz_refresh)),
    );
    app.post(
      "/api/auth/reset-password",
      {
        schema: { body: shape({ email: credentials.email }) },
        config: { rateLimit: { max: 6, timeWindow: "10 minutes" } },
      },
      async (req, reply) => {
        await auth.resetPassword(req.body.email);
        reply.header("Cache-Control", "no-store");
        return { ok: true };
      },
    );
    app.post("/api/auth/logout", async (req, reply) => {
      await auth.logout(req.cookies.krikbuzz_refresh, bearer(req));
      reply.clearCookie("krikbuzz_refresh", cookies);
      return { ok: true };
    });
    app.get("/api/matches", async () => {
      const [provider, demo] = await Promise.all([
        live?.snapshot(),
        store.snapshot(),
      ]);
      return provider ? [provider, demo] : [demo];
    });
    const base = "/api/matches/:id/";
    app.get(
      base + "replay",
      {
        schema: { querystring: shape({ at: integer(1) }) },
      },
      async (req) => {
        const marker = await req.matchStore.ball(req.query.at);
        if (!marker) throw fail(404, "That replay position is unavailable.");
        const balls = await req.matchStore.db
          .collection("balls")
          .find(
            {
              matchId: req.params.id,
              roundId: marker.roundId,
              seq: { $lte: marker.seq },
            },
            { projection: { _id: 0 } },
          )
          .sort({ seq: 1 })
          .toArray();
        return { balls };
      },
    );
    app.get(
      base + "balls",
      { schema: { querystring: shape({ since: integer(0) }, []) } },
      async (req, reply) => {
        const high = (await req.matchStore.head()).seq;
        const since = req.query.since ?? 0;
        if (since > high) throw fail(400, "Unknown delivery cursor.");
        const cursor = req.matchStore.range(since, high);
        async function* json() {
          yield '{"balls":[';
          let first = true;
          try {
            for await (const b of cursor) {
              yield (first ? "" : ",") + JSON.stringify(b);
              first = false;
            }
          } finally {
            await cursor.close();
          }
          yield "]}";
        }
        const { Readable } = await import("node:stream");
        return reply.type("application/json").send(Readable.from(json()));
      },
    );
    app.post(
      base + "predictions",
      {
        preHandler: fan,
        schema: {
          body: shape(
            {
              innings: integer(1, 2),
              over: integer(1, 20),
              bucket: { enum: ["0-5", "6-10", "11+"] },
              roundId: integer(1),
            },
            ["innings", "over", "bucket"],
          ),
        },
      },
      async (req, reply) => {
        const prediction = await req.matchStore.predict(req.fan, req.body);
        return reply.code(201).send({ prediction });
      },
    );
    app.get(base + "predictions/mine", { preHandler: fan }, async (req) => ({
      predictions: await req.matchStore.mine(req.fan.id),
    }));
    app.get(base + "leaderboard", async (req) => ({
      leaderboard: await req.matchStore.standings(),
    }));
    app.get(base + "chat", async (req) => ({
      messages: await req.matchStore.messages(),
    }));
    app.get(
      base + "summaries",
      { schema: { querystring: shape({ asOfSeq: integer(1) }, []) } },
      async (req) => {
        const seq = req.query.asOfSeq ?? (await req.matchStore.head()).seq,
          ball = await req.matchStore.ball(seq);
        if (!ball) throw fail(400, "Unknown viewing position.");
        return {
          summaries: await req.matchStore.db
            .collection("summaries")
            .find(
              {
                ...(req.params.id === "demo"
                  ? {
                      $or: [
                        { matchId: "demo" },
                        { matchId: { $exists: false } },
                      ],
                    }
                  : { matchId: req.params.id }),
                roundId: ball.roundId,
                asOfSeq: { $lte: seq },
              },
              { projection: { _id: 0 } },
            )
            .sort({ innings: 1 })
            .toArray(),
        };
      },
    );
    app.post(
      base + "chat",
      { preHandler: fan, schema: { body: shape({ text: str(1, 400) }) } },
      async (req, reply) => {
        const text = textOf(req.body.text);
        await req.matchStore.reserveChat(req.fan.id);
        if (!(await ai.moderate(text)))
          throw fail(422, "This message was blocked by moderation.");
        const message = await req.matchStore.addMessage(req.fan, text);
        (req.params.id === "live" ? liveHub : hub).notify({
          type: "chat",
          message,
        });
        return reply.code(201).send({ message });
      },
    );
    app.post(
      base + "ask",
      {
        config: { rateLimit: { max: 45, timeWindow: "1 minute" } },
        schema: {
          body: shape({ question: str(1, 300), asOfSeq: integer(1) }, [
            "question",
          ]),
        },
      },
      async (req) => {
        const seq = req.body.asOfSeq ?? (await req.matchStore.head()).seq,
          rows = await req.matchStore.inningsAt(seq);
        return {
          answer: await ai.ask(textOf(req.body.question), rows),
          asOfSeq: seq,
        };
      },
    );
    async function advance(force) {
      const result = await store.advance(force);
      if (result) {
        // Mark the durable commit boundary for realtime latency measurement.
        // The stored recordedAt remains the source timestamp used by replay.
        const ball = { ...result.ball, committedAt: new Date().toISOString() };
        hub.notify(ball);
        queueWicket(ball);
        if (result.settled)
          hub.notify({ type: "leaderboard", seq: ball.seq });
      }
      return result?.ball;
    }
    app.post(base + "simulate", { preHandler: fan }, async (req) => {
      if (req.params.id !== "demo")
        throw fail(403, "Real fixtures cannot be simulated.");
      if (req.fan.role !== "admin")
        throw fail(403, "Administrator role required.");
      return { ball: await advance(true) };
    });
    hub = await createHub(app.server, store, settings, app.log);
    if (live) liveHub = await createHub(app.server, live, settings, app.log);
    app.server.on("upgrade", (req, socket) => {
      const url = new URL(req.url, "http://localhost");
      if (
        url.pathname !== "/ws" ||
        !["demo", ...(live ? ["live"] : [])].includes(
          url.searchParams.get("matchId"),
        )
      )
        socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
    });
    if (options.worker !== false)
      stopWorker = runWorker(store, ai, (event) => hub.notify(event), app.log);
    if (live && options.worker !== false)
      stopLiveWorker = runWorker(
        live,
        ai,
        (event) => liveHub.notify(event),
        app.log,
      );
    if (live && options.poll !== false) {
      let lastSourceStatus;
      const sync = () => {
        if (polling) return;
        let corrected = false;
        polling = live
          .sync(
            (correction) => {
              corrected = true;
              liveHub.notify({ type: "ball-correction", ...correction });
            },
            (balls) => {
              for (const ball of balls) {
                // Notify only after SportmonksStore has durably committed this
                // delivery batch; keep the database event unchanged for replay.
                const committed = {
                  ...ball,
                  committedAt: new Date().toISOString(),
                };
                liveHub.notify(committed);
                queueWicket(committed);
              }
              liveHub.notify({ type: "leaderboard", seq: balls.at(-1).seq });
            },
            async (id) => {
              const result = await calendar.load();
              return result.status === "available" && result.fixtures.some(
                (fixture) => fixture.id === id && fixture.status === "Finished",
              );
            },
          )
          .then(async (balls) => {
            if (corrected && !balls.length)
              liveHub.notify({ type: "leaderboard" });
            const status = (await live.head()).sourceStatus;
            if (status && status !== lastSourceStatus) {
              lastSourceStatus = status;
              liveHub.notify({ type: "source-status", status });
            }
          })
          .catch((error) => {
            // Never log the request URL because it contains the provider token.
            app.log.warn(
              {
                reason: error.feedReason || "reconciliation_or_network",
                upstreamStatus: error.upstreamStatus,
              },
              "Sportmonks sync failed",
            );
            if (
              lastSourceStatus !== "stale" &&
              lastSourceStatus !== "finished"
            ) {
              lastSourceStatus = "stale";
              liveHub.notify({ type: "source-status", status: "stale" });
            }
          })
          .finally(() => (polling = null));
      };
      sync();
      poll = setInterval(sync, 3500);
    }
    let nextCheck = 0;
    if (options.simulate !== false)
      timer = setInterval(() => {
        if (ticking || Date.now() < nextCheck) return;
        ticking = advance(false)
          .then((b) => {
            nextCheck = b
              ? Date.parse(b.recordedAt) + DEMO_INTERVAL_MS
              : Date.now() + 150;
          })
          .catch((e) => app.log.error({ err: e }, "Simulator write failed"))
          .finally(() => (ticking = null));
      }, 50);
    return { app, store, live, advance };
  } catch (e) {
    await app.close();
    throw e;
  }
}

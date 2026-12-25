import Fastify from "fastify";
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import staticFiles from "@fastify/static";
import { fileURLToPath } from "node:url";
import { MatchStore, fail } from "./store.js";
import { createAuth } from "./auth.js";
import { createHub } from "./hub.js";
import { aiService, runWorker } from "./ai.js";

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
  let auth, hub, stopWorker, timer, ticking;
  app.addHook("preClose", async () => {
    clearInterval(timer);
    if (ticking) await ticking;
    if (stopWorker) await stopWorker();
    if (hub) await hub.close();
  });
  app.addHook("onClose", async () => {
    if (auth) await auth.close();
    await store.close();
  });
  try {
    await store.init(options.seed);
    auth = createAuth(store.db, settings);
    const ai = options.ai ?? aiService(settings);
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
    app.addHook("preHandler", async (req) => {
      if (req.params?.id !== undefined && req.params.id !== "demo")
        throw fail(404, "Unknown match.");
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
    app.get("/api/health", async () => ({ status: "ok" }));
    app.get("/api/version", async () => ({
      revision: process.env.RENDER_GIT_COMMIT || "local",
      authVerification: "firebase-public-keys",
    }));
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
    app.post("/api/auth/logout", async (req, reply) => {
      await auth.logout(req.cookies.krikbuzz_refresh, bearer(req));
      reply.clearCookie("krikbuzz_refresh", { path: cookies.path });
      return { ok: true };
    });
    app.get("/api/matches", async () => [await store.snapshot()]);
    const base = "/api/matches/:id/";
    app.get(
      base + "balls",
      { schema: { querystring: shape({ since: integer(0) }, []) } },
      async (req, reply) => {
        const high = (await store.head()).seq;
        const since = req.query.since ?? 0;
        if (since > high) throw fail(400, "Unknown delivery cursor.");
        const cursor = store.range(since, high);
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
        const prediction = await store.predict(req.fan, req.body);
        return reply.code(201).send({ prediction });
      },
    );
    app.get(base + "predictions/mine", { preHandler: fan }, async (req) => ({
      predictions: await store.mine(req.fan.id),
    }));
    app.get(base + "leaderboard", async () => ({
      leaderboard: await store.standings(),
    }));
    app.get(base + "chat", async () => ({ messages: await store.messages() }));
    app.get(
      base + "summaries",
      { schema: { querystring: shape({ asOfSeq: integer(1) }, []) } },
      async (req) => {
        const seq = req.query.asOfSeq ?? (await store.head()).seq,
          ball = await store.ball(seq);
        if (!ball) throw fail(400, "Unknown viewing position.");
        return {
          summaries: await store.db
            .collection("summaries")
            .find(
              { roundId: ball.roundId, asOfSeq: { $lte: seq } },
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
        await store.reserveChat(req.fan.id);
        if (!(await ai.moderate(text)))
          throw fail(422, "This message was blocked by moderation.");
        const message = await store.addMessage(req.fan, text);
        hub.notify({ type: "chat", message });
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
        const seq = req.body.asOfSeq ?? (await store.head()).seq,
          rows = await store.inningsAt(seq);
        return {
          answer: await ai.ask(textOf(req.body.question), rows),
          asOfSeq: seq,
        };
      },
    );
    async function advance(force) {
      const result = await store.advance(force);
      if (result) {
        hub.notify(result.ball);
        if (result.settled)
          hub.notify({ type: "leaderboard", seq: result.ball.seq });
      }
      return result?.ball;
    }
    app.post(base + "simulate", { preHandler: fan }, async (req) => {
      if (req.fan.role !== "admin")
        throw fail(403, "Administrator role required.");
      return { ball: await advance(true) };
    });
    hub = await createHub(app.server, store, settings, app.log);
    if (options.worker !== false)
      stopWorker = runWorker(store, ai, (event) => hub.notify(event), app.log);
    let nextCheck = 0;
    if (options.simulate !== false)
      timer = setInterval(() => {
        if (ticking || Date.now() < nextCheck) return;
        ticking = advance(false)
          .then((b) => {
            nextCheck = b ? Date.parse(b.recordedAt) + 2200 : Date.now() + 150;
          })
          .catch((e) => app.log.error({ err: e }, "Simulator write failed"))
          .finally(() => (ticking = null));
      }, 50);
    return { app, store, advance };
  } catch (e) {
    await app.close();
    throw e;
  }
}

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname, basename, resolve } from "node:path";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { WebSocket } from "ws";
import webPush from "web-push";
import { buildApp } from "../src/app.js";
import { config } from "../src/config.js";
import { launchMongo } from "../scripts/local-mongo.js";
import { aiService, runWorker } from "../src/ai.js";
import { createAuth } from "../src/auth.js";
import { Auth as FirebaseAuth } from "firebase-admin/auth";
import { initialSeq, ballAt, bucket, award } from "../../frontend/src/match.js";

let folder,
  mongo,
  app,
  store,
  advance,
  url,
  settings,
  account,
  access,
  cookie,
  admin;
const open = async () => {
  ({ app, store, advance } = await buildApp(settings, {
    simulate: false,
    worker: false,
  }));
  url = await app.listen({ host: "127.0.0.1", port: 0 });
};
const req = (method, path, body, token, extra = {}) =>
  app.inject({
    method,
    url: "/api/" + path,
    payload: body,
    headers: {
      ...(token ? { authorization: "Bearer " + token } : {}),
      ...extra,
    },
  });
const base = "matches/demo/";
before(async () => {
  let uri = process.env.TEST_MONGODB_URI;
  if (!uri) {
    folder = await mkdtemp(join(tmpdir(), "krikbuzz-contract-"));
    mongo = await launchMongo(
      folder,
      Number(process.env.TEST_MONGO_PORT || 27318),
    );
    uri = mongo.uri;
  }
  settings = config({
    KRIKBUZZ_LOCAL: "1",
    MONGODB_URI: uri,
    MONGODB_DB: "krikbuzz_test_" + randomUUID().replaceAll("-", ""),
  });
  await open();
});
after(async () => {
  try {
    if (store && settings.database.startsWith("krikbuzz_test_"))
      await store.db.dropDatabase();
  } finally {
    if (app) await app.close();
    await mongo?.stop();
    if (
      folder &&
      dirname(resolve(folder)) === resolve(tmpdir()) &&
      basename(folder).startsWith("krikbuzz-contract-")
    )
      await rm(folder, { recursive: true, force: true });
  }
});
test("health, match discovery, bounded replay, validation", async () => {
  assert.deepEqual((await req("GET", "health")).json(), { status: "ok" });
  assert.equal((await req("GET", "matches")).json()[0].id, "demo");
  assert.equal(
    (await req("GET", base + "balls?since=" + (initialSeq - 2))).json().balls
      .length,
    2,
  );
  assert.deepEqual(
    (await req("GET", base + "balls?since=" + initialSeq)).json().balls,
    [],
  );
  assert.equal((await req("GET", base + "balls?since=-1")).statusCode, 400);
  assert.equal((await req("GET", "matches/missing/balls")).statusCode, 404);
});
test("signup, role isolation, refresh and authenticated admin simulation", async () => {
  const body = {
    name: "Match fan",
    email: "fan@example.test",
    password: "development-only",
    role: "admin",
  };
  const res = await req("POST", "auth/signup", body);
  assert.equal(res.statusCode, 200, res.body);
  account = res.json().user;
  access = res.json().token;
  cookie = res.headers["set-cookie"].split(";")[0];
  assert.equal(account.role, "fan");
  assert.equal((await req("POST", "auth/signup", body)).statusCode, 409);
  assert.equal(
    (
      await req("POST", "auth/login", {
        email: body.email,
        password: "wrong-password",
      })
    ).statusCode,
    401,
  );
  assert.equal((await req("POST", "auth/login", body)).statusCode, 200);
  const renewed = await req("POST", "auth/refresh", undefined, null, {
    cookie,
  });
  assert.equal(renewed.statusCode, 200);
  access = renewed.json().token;
  cookie = renewed.headers["set-cookie"].split(";")[0];
  assert.equal((await req("POST", base + "simulate")).statusCode, 401);
  assert.equal(
    (await req("POST", base + "simulate", {}, access)).statusCode,
    403,
  );
  const reg = await req("POST", "auth/signup", {
    name: "Operator",
    email: "operator@example.test",
    password: "private-test",
  });
  admin = reg.json().token;
  await store.db
    .collection("profiles")
    .updateOne({ _id: reg.json().user.id }, { $set: { role: "admin" } });
  assert.equal(
    (await req("POST", base + "simulate", {}, admin)).json().ball.seq,
    initialSeq + 1,
  );
});
test("Ask is bounded to the selected delivery and refuses absent facts", async () => {
  const ask = async (seq) =>
    (
      await req("POST", base + "ask", {
        question: "Who is at the crease?",
        asOfSeq: seq,
      })
    ).json().answer;
  assert.match(await ask(initialSeq), /Arjun Rao/);
  assert.doesNotMatch(await ask(initialSeq + 1), /Arjun Rao/);
  assert.match(
    (
      await req("POST", base + "ask", { question: "What is the wind speed?" })
    ).json().answer,
    /cannot answer/,
  );
  assert.equal(
    (
      await req("POST", base + "ask", {
        question: "Who is at the crease?",
        asOfSeq: 999999,
      })
    ).statusCode,
    400,
  );
});

test("watch rooms restrict the host cursor and withhold chat after rewinding", async () => {
  const created = await req(
    "POST",
    "watch-rooms",
    { match: "demo", seq: initialSeq },
    admin,
  );
  assert.equal(created.statusCode, 201, created.body);
  const { room } = created.json();
  const path = "watch-rooms/" + room.code;
  assert.equal((await req("GET", path)).statusCode, 401);
  assert.equal(
    (await req("POST", path + "/position", { seq: initialSeq + 1 }, access))
      .statusCode,
    403,
  );
  assert.equal(
    (await req("POST", path + "/position", { seq: initialSeq + 1 }, admin))
      .statusCode,
    200,
  );
  assert.equal(
    (
      await req(
        "POST",
        path + "/messages",
        { seq: initialSeq + 1, text: "An event at this ball" },
        admin,
      )
    ).statusCode,
    201,
  );
  const visible = (await req("GET", path, undefined, access)).json();
  assert.equal(visible.room.host, false);
  assert.equal(visible.messages.length, 1);
  assert.equal(
    (await req("POST", path + "/position", { seq: initialSeq }, admin))
      .statusCode,
    200,
  );
  const rewound = (await req("GET", path, undefined, access)).json();
  assert.equal(rewound.room.seq, initialSeq);
  assert.deepEqual(rewound.messages, []);
  const replay = (await req("GET", base + "replay?at=" + initialSeq)).json();
  assert.equal(replay.balls.at(-1).seq, initialSeq);
});

test("wicket notification keys survive app restart and subscriptions require sign-in", async () => {
  const first = (await req("GET", "wicket-alerts/key")).json();
  assert.match(first.publicKey, /^[a-zA-Z0-9_-]{87}$/);
  assert.deepEqual(Object.keys(first), ["publicKey"]);
  const subscription = {
    endpoint: "https://fcm.googleapis.com/fcm/send/test",
    keys: { p256dh: "a".repeat(87), auth: "b".repeat(22) },
    spoilerFree: true,
  };
  assert.equal(
    (await req("POST", base + "wicket-alerts", subscription)).statusCode,
    401,
  );
  assert.equal(
    (
      await req(
        "POST",
        base + "wicket-alerts",
        { ...subscription, endpoint: "https://example.com/push" },
        admin,
      )
    ).statusCode,
    400,
  );
  assert.equal(
    (await req("POST", base + "wicket-alerts", subscription, admin)).statusCode,
    200,
  );
  const testPayload = { endpoint: subscription.endpoint };
  assert.equal((await req("POST", base + "wicket-alerts/test", testPayload)).statusCode, 401);
  assert.equal((await req("POST", base + "wicket-alerts/test", testPayload, access)).statusCode, 409);
  const scheduled = await req("POST", base + "wicket-alerts/test", testPayload, admin);
  assert.equal(scheduled.statusCode, 202, scheduled.body);
  assert.equal(scheduled.json().delaySeconds, 10);
  assert.equal((await req("POST", base + "wicket-alerts/test", testPayload, admin)).statusCode, 429);
  await app.close();
  await open();
  assert.deepEqual((await req("GET", "wicket-alerts/key")).json(), first);
  assert.equal(
    (
      await req(
        "POST",
        base + "wicket-alerts/stop",
        { endpoint: subscription.endpoint },
        admin,
      )
    ).statusCode,
    200,
  );
  assert.equal(
    await store.db.collection("wicketSubscriptions").countDocuments(),
    0,
  );
});
test("prediction concurrency, deadline, settlement and ranking", async () => {
  const pick = { innings: 2, over: 16, bucket: "6-10" };
  const both = await Promise.all([
    req("POST", base + "predictions", pick, access),
    req("POST", base + "predictions", pick, access),
  ]);
  assert.deepEqual(both.map((x) => x.statusCode).sort(), [201, 409]);
  let b = ballAt((await store.head()).seq);
  while (b.over < 16) b = await advance(true);
  assert.equal(
    (await req("POST", base + "predictions", pick, admin)).statusCode,
    409,
  );
  while (b.scoreAfter.legalBalls < 96) b = await advance(true);
  const mine = (
    await req("GET", base + "predictions/mine", undefined, access)
  ).json().predictions;
  assert.equal(mine.length, 1);
  assert.equal(mine[0].status, "scored");
  assert.equal(mine[0].points, award("6-10", bucket(mine[0].actualRuns)));
  assert.equal(
    (await req("GET", base + "leaderboard")).json().leaderboard[0].points,
    mine[0].points,
  );
});
test("unapproved chat stays private and rolling admission caps concurrent sends", async () => {
  assert.equal(
    (await req("POST", base + "chat", { text: "you idiot" }, admin)).statusCode,
    422,
  );
  const res = await Promise.all(
    Array.from({ length: 6 }, (_, i) =>
      req("POST", base + "chat", { text: "Nice over " + i }, access),
    ),
  );
  assert.deepEqual(
    res.map((r) => r.statusCode).sort(),
    [201, 201, 201, 201, 201, 429],
  );
  assert.equal((await req("GET", base + "chat")).json().messages.length, 5);
});
test("native sockets recover the exact gap before live delivery, including rollover", async () => {
  const since = (await store.head()).seq;
  const delivered = [];
  const ws = new WebSocket(
    url.replace("http:", "ws:") + "/ws?matchId=demo&since=" + (since - 4),
  );
  ws.on("message", (raw) => {
    const b = JSON.parse(raw);
    if (b.type === "ball") delivered.push(b.seq);
  });
  try {
    await once(ws, "open");
    let b;
    do {
      b = await advance(true);
    } while (b.roundId === 1);
    const deadline = Date.now() + 5000;
    while (delivered.at(-1) !== b.seq && Date.now() < deadline) await delay(20);
    const logs = (await req("GET", base + "balls?since=" + (since - 4))).json()
      .balls;
    assert.deepEqual(
      delivered,
      logs.map((x) => x.seq),
    );
  } finally {
    ws.terminate();
  }
});
test("an opted-in socket acknowledges the end of ordered replay before live balls", async () => {
  const since = (await store.head()).seq;
  const delivered = [];
  const ws = new WebSocket(
    url.replace("http:", "ws:") +
      "/ws?matchId=demo&ready=1&since=" +
      (since - 3),
  );
  ws.on("message", (raw) => delivered.push(JSON.parse(raw)));
  try {
    const deadline = Date.now() + 3000;
    while (
      !delivered.some((event) => event.type === "ready") &&
      Date.now() < deadline
    )
      await delay(15);
    assert.deepEqual(
      delivered.map(({ type, seq }) => [type, seq]),
      [
        ["ball", since - 2],
        ["ball", since - 1],
        ["ball", since],
        ["ready", since],
      ],
    );
    const ball = await advance(true);
    while (
      !delivered.some((event) => event.seq === ball.seq) &&
      Date.now() < deadline
    )
      await delay(15);
    assert.equal(delivered.at(-1).seq, ball.seq);
    assert.ok(Number.isFinite(Date.parse(delivered.at(-1).committedAt)));
    assert.ok(delivered.at(-1).fanoutAt >= Date.parse(delivered.at(-1).committedAt));
  } finally {
    ws.terminate();
  }
});
test("restart preserves match cursor, profiles, messages and revocation", async () => {
  const head = (await store.head()).seq;
  await app.close();
  await open();
  assert.equal((await store.head()).seq, head);
  assert.equal((await req("GET", base + "chat")).json().messages.length, 5);
  assert.equal(
    (await req("GET", base + "predictions/mine", undefined, access)).statusCode,
    200,
  );
  await req("POST", "auth/logout", undefined, access, { cookie });
  assert.equal(
    (await req("GET", base + "predictions/mine", undefined, access)).statusCode,
    401,
  );
});

test("provider-backed signup uses Firebase identity and Atlas-owned roles", async (t) => {
  const auth = createAuth(store.db, {
    localAuth: false,
    projectId: "fixture-project",
    firebaseKey: "fixture-web-key",
  });
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push({ url, body });
    if (url.includes("accounts:sendOobCode")) {
      if (body.email === "missing@example.test")
        return Response.json(
          { error: { message: "EMAIL_NOT_FOUND" } },
          { status: 400 },
        );
      return Response.json({ email: body.email });
    }
    return Response.json({
      localId: "firebase-test-user",
      idToken: "issued-id",
      refreshToken: "issued-refresh",
    });
  });
  try {
    const result = await auth.authenticate(true, {
      email: "firebase@example.test",
      password: "fixture-password",
      name: "Firebase fan",
    });
    assert.equal(result.user.role, "fan");
    assert.equal(result.user.id, "firebase-test-user");
    assert.equal(result.token, "issued-id");
    assert.match(calls[0].url, /accounts:signUp/);
    assert.equal(calls[0].body.returnSecureToken, true);
    assert.equal(await auth.resetPassword("Firebase@Example.test"), undefined);
    assert.equal(await auth.resetPassword("missing@example.test"), undefined);
    assert.deepEqual(calls[1].body, {
      requestType: "PASSWORD_RESET",
      email: "firebase@example.test",
    });
    assert.match(calls[1].url, /accounts:sendOobCode/);
    const p = await store.db
      .collection("profiles")
      .findOne({ _id: result.user.id });
    assert.equal(p.hash, undefined);
    assert.equal(p.password, undefined);
  } finally {
    await auth.close();
  }
});

test("Browser sign-in accepts configured provider identities and keeps roles in MongoDB", async (t) => {
  const auth = createAuth(store.db, {
    localAuth: false,
    projectId: "fixture-project",
    firebaseKey: "fixture-web-key",
  });
  const uid = "firebase-google-test";
  t.mock.method(FirebaseAuth.prototype, "verifyIdToken", async (token) => ({
    uid,
    auth_time: 100,
    email: "VerifiedGoogle@example.test",
    email_verified: token !== "unverified",
    name: "Google Fan",
    role: "admin",
    firebase: {
      sign_in_provider: [
        "password",
        "github.com",
        "microsoft.com",
        "anonymous",
      ].includes(token)
        ? token
        : "google.com",
    },
  }));
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url.includes("accounts:createAuthUri")) {
      return JSON.parse(options.body).providerId === "github.com"
        ? Response.json({ authUri: "https://github.example.test/authorize" })
        : new Response(null, { status: 400 });
    }
    return Response.json({ users: [{ localId: uid }] });
  });
  try {
    await assert.rejects(auth.authenticateGoogle("password"), {
      statusCode: 401,
    });
    await assert.rejects(auth.authenticateGoogle("unverified"), {
      statusCode: 401,
    });
    const { user, token } = await auth.authenticateGoogle("verified");
    assert.equal(token, "verified");
    assert.deepEqual(user, {
      id: uid,
      name: "Google Fan",
      email: "verifiedgoogle@example.test",
      role: "fan",
    });
    assert.equal((await auth.verify(token)).role, "fan");
    for (const method of ["password", "github.com", "microsoft.com"]) {
      const session = await auth.authenticateWeb(method);
      assert.equal(session.user.id, uid);
      assert.equal(session.user.role, "fan");
    }
    await assert.rejects(auth.authenticateWeb("anonymous"), {
      statusCode: 401,
    });
    assert.deepEqual(await auth.browserSignInMethods(), [
      "google.com",
      "password",
      "github.com",
    ]);
  } finally {
    await auth.close();
  }
});
test("queued commentary can stall while balls continue; summaries obey the visible round", async () => {
  const hold = Promise.withResolvers(),
    entered = Promise.withResolvers();
  const real = aiService({});
  const mock = {
    ...real,
    enabled: true,
    async commentary(b) {
      entered.resolve();
      await hold.promise;
      return b.commentary;
    },
  };
  store.generateCommentary = true;
  const first = await advance(true);
  const stop = runWorker(store, mock, () => {}, app.log);
  try {
    await Promise.race([
      entered.promise,
      delay(8500, undefined, { ref: false }).then(() => {
        throw Error("Worker did not claim job");
      }),
    ]);
    const next = await advance(true);
    assert.equal(next.seq, first.seq + 1);
    assert.equal(
      (await store.ball(first.seq)).commentarySource,
      "score-engine",
    );
    hold.resolve();
    const deadline = Date.now() + 8500;
    while (
      (await store.ball(first.seq)).commentarySource !== "gemini" &&
      Date.now() < deadline
    )
      await delay(50);
    assert.equal((await store.ball(first.seq)).commentarySource, "gemini");
    let summaries;
    do {
      summaries = (
        await req("GET", base + "summaries?asOfSeq=" + initialSeq)
      ).json().summaries;
      if (summaries.length) break;
      await delay(50);
    } while (Date.now() < deadline);
    assert.equal(summaries.length, 1);
    assert.equal(summaries[0].highlights.length, 3);
    assert.deepEqual(
      (await req("GET", base + "summaries?asOfSeq=2")).json().summaries,
      [],
    );
  } finally {
    hold.resolve();
    await stop();
    store.generateCommentary = false;
  }
});

test("a second gateway repairs a missed ball signal using persisted deliveries", async () => {
  const replica = await buildApp(settings, { simulate: false, worker: false });
  let socket;
  try {
    const origin = await replica.app.listen({ host: "127.0.0.1", port: 0 });
    const head = (await store.head()).seq;
    socket = new WebSocket(
      origin.replace("http:", "ws:") + "/ws?matchId=demo&since=" + head,
    );
    const observed = once(socket, "message");
    await once(socket, "open");
    const ball = await advance(true);
    const [payload] = await Promise.race([
      observed,
      delay(5000, undefined, { ref: false }).then(() => {
        throw Error("Missing cross-gateway ball");
      }),
    ]);
    assert.equal(JSON.parse(payload).seq, ball.seq);
  } finally {
    socket?.terminate();
    await replica.app.close();
  }
});

test("simulator writers with the same cached cursor commit consecutive balls", async () => {
  const replica = await buildApp(settings, { simulate: false, worker: false });
  try {
    const start = (await store.head()).seq;
    const balls = await Promise.all([advance(true), replica.advance(true)]);
    assert.deepEqual(
      balls.map((ball) => ball.seq).sort((a, b) => a - b),
      [start + 1, start + 2],
    );
    assert.equal((await store.head()).seq, start + 2);
    const stored = await store.range(start).toArray();
    assert.deepEqual(
      stored.map((ball) => ball.seq),
      [start + 1, start + 2],
    );
  } finally {
    await replica.app.close();
  }
});

test(
  "Redis forwards moderated chat between two independent gateways",
  {
    skip: !process.env.TEST_REDIS_URL,
  },
  async () => {
    const shared = { ...settings, redisUrl: process.env.TEST_REDIS_URL };
    const options = { simulate: false, worker: false };
    const sender = await buildApp(shared, options);
    let receiver, socket;
    try {
      receiver = await buildApp(shared, options);
      const origin = await receiver.app.listen({ host: "127.0.0.1", port: 0 });
      const since = (await store.head()).seq;
      socket = new WebSocket(
        origin.replace("http:", "ws:") +
          "/ws?matchId=demo&ready=1&since=" +
          since,
      );
      const ready = once(socket, "message");
      await once(socket, "open");
      assert.equal(JSON.parse((await ready)[0]).type, "ready");
      const { token } = (
        await sender.app.inject({
          method: "POST",
          url: "/api/auth/signup",
          payload: {
            email: "redis-fan@example.test",
            password: "test-password",
            name: "Redis fan",
          },
        })
      ).json();
      const message = once(socket, "message");
      const text = "What a spell of bowling";
      assert.equal(
        (
          await sender.app.inject({
            method: "POST",
            url: "/api/matches/demo/chat",
            headers: { authorization: "Bearer " + token },
            payload: { text },
          })
        ).statusCode,
        201,
      );
      const [raw] = await Promise.race([
        message,
        delay(5000, undefined, { ref: false }).then(() => {
          throw Error("Redis chat event was not delivered");
        }),
      ]);
      const event = JSON.parse(raw);
      assert.equal(event.type, "chat");
      assert.equal(event.message.text, text);
    } finally {
      socket?.terminate();
      await receiver?.app.close();
      await sender.app.close();
    }
  },
);

test("Sportmonks feed persists real-source balls and settles predictions independently", async (t) => {
  const replica = await buildApp(
    { ...settings, sportmonksToken: "fixture-token", sportmonksFixture: "42" },
    { simulate: false, worker: false, poll: false },
  );
  const home = { id: 1, name: "Home", code: "HOM" };
  const away = { id: 2, name: "Away", code: "AWY" };
  let count = 7,
    fixtureId = 42,
    upstreamStatus = 200,
    fallbackAvailable = true,
    finished = false,
    correctedAttribution = false,
    correctedHistoricalRun = false,
    correctedLastRun = false,
    chaseWon = false;
  const providerFetch = t.mock.method(globalThis, "fetch", async (url) => {
    const livescores = url.pathname.endsWith("/livescores");
    if (livescores && !url.searchParams.has("include"))
      return Response.json({
        data: [{ id: fixtureId, type: "T20", live: true, status: "Live" }],
      });
    if (livescores && !fallbackAvailable)
      return new Response(null, { status: 503 });
    if (!livescores && upstreamStatus !== 200)
      return new Response(null, { status: upstreamStatus });
    const fixture = {
      id: fixtureId,
      type: "T20",
      live: !finished,
      status: finished ? "Finished" : "Live",
      localteam: home,
      visitorteam: away,
      runs: [
        {
          inning: 1,
          score:
            5 +
            Number(correctedLastRun && count >= 20) +
            (correctedHistoricalRun ? 6 : 0),
          wickets: Number(finished),
        },
      ],
      balls: Array.from({ length: count }, (_, i) => {
        const n = Math.max(0, i - 1);
        return {
          id: i + 1,
          scoreboard: "S1",
          ball: Math.floor(n / 6) + ((n % 6) + 1) / 10,
          team_id: 1,
          team: home,
          batsman_id: 11,
          bowler_id: 21,
          batsman: { fullname: "Home Batter" },
          bowler: {
            fullname:
              i === 2 && correctedAttribution
                ? "Corrected Bowler"
                : "Away Bowler",
          },
          score: {
            runs:
              i === 7 && correctedHistoricalRun
                ? 6
                : i === 0 || (i === 19 && correctedLastRun)
                  ? 1
                  : i === 2 && !correctedAttribution
                    ? 4
                    : 0,
            bye: i === 2 && correctedAttribution ? 4 : 0,
            ball: i !== 0,
            is_wicket: finished && i === count - 1,
          },
        };
      }),
    };
    if (chaseWon) {
      fixture.runs.push({ inning: 2, score: 6, wickets: 0 });
      fixture.balls.push({
        ...fixture.balls[0],
        id: count + 1,
        scoreboard: "S2",
        ball: 0.1,
        team_id: away.id,
        team: away,
        score: { runs: 6, ball: true, is_wicket: false },
      });
    }
    return Response.json({ data: livescores ? [fixture] : fixture });
  });
  try {
    const readiness = async () =>
      (await replica.app.inject({ url: "/api/feed-status" })).json();
    assert.equal(
      (await app.inject({ url: "/api/feed-status" })).json().state,
      "missing_token",
    );
    assert.equal((await readiness()).state, "waiting");
    upstreamStatus = 403;
    await assert.rejects(replica.live.sync());
    assert.equal((await readiness()).state, "plan_access");
    assert.doesNotMatch(JSON.stringify(await readiness()), /fixture-token/);
    assert.equal(providerFetch.mock.callCount(), 1);
    upstreamStatus = 200;
    replica.live.retryAfter = 0;
    assert.equal((await replica.live.sync()).length, 7);
    assert.equal((await readiness()).state, "live");
    const matches = (await replica.app.inject({ url: "/api/matches" })).json();
    assert.equal(matches[0].id, "live");
    assert.equal(matches[0].score.legalBalls, 6);
    const auth = (
      await replica.app.inject({
        method: "POST",
        url: "/api/auth/signup",
        payload: {
          email: "live-fan@example.test",
          password: "test-password",
          name: "Live fan",
        },
      })
    ).json();
    const pick = await replica.app.inject({
      method: "POST",
      url: "/api/matches/live/predictions",
      headers: { authorization: "Bearer " + auth.token },
      payload: { innings: 1, over: 2, bucket: "0-5" },
    });
    assert.equal(pick.statusCode, 201, pick.body);
    count = 13;
    upstreamStatus = 400;
    correctedAttribution = true;
    const corrections = [];
    const recovered = await replica.live.sync((correction) =>
      corrections.push(correction),
    );
    assert.deepEqual(
      recovered.map((ball) => ball.seq),
      [8, 9, 10, 11, 12, 13],
    );
    assert.equal(corrections.length, 1);
    assert.equal(corrections[0].seq, 3);
    assert.equal((await replica.live.ball(3)).batRuns, 0);
    assert.equal((await replica.live.ball(3)).bowler, "Corrected Bowler");
    assert.equal((await replica.live.ball(3)).scoreAfter.runs, 5);
    assert.equal((await readiness()).state, "live");
    assert.equal((await replica.live.sync()).length, 0);
    const mine = (
      await replica.app.inject({
        url: "/api/matches/live/predictions/mine",
        headers: { authorization: "Bearer " + auth.token },
      })
    ).json();
    assert.equal(mine.predictions[0].points, 10);
    correctedHistoricalRun = true;
    const reviewed = [];
    assert.equal(
      (await replica.live.sync((event) => reviewed.push(event))).length,
      0,
    );
    assert.deepEqual(
      reviewed.map((event) => event.seq),
      [8, 9, 10, 11, 12, 13],
    );
    assert.equal((await replica.live.ball(13)).scoreAfter.runs, 11);
    const regraded = await replica.live.mine(auth.user.id);
    assert.equal(regraded[0].actualRuns, 6);
    assert.equal(regraded[0].points, 3);
    correctedHistoricalRun = false;
    assert.equal((await replica.live.sync()).length, 0);
    assert.equal(
      (
        await replica.app.inject({ url: "/api/matches/live/balls?since=7" })
      ).json().balls.length,
      6,
    );
    count = 19;
    upstreamStatus = 503;
    fallbackAvailable = false;
    await assert.rejects(replica.live.sync());
    assert.equal((await readiness()).state, "provider_unavailable");
    assert.equal((await replica.live.head()).seq, 13);
    upstreamStatus = 200;
    replica.live.retryAfter = 0;
    assert.deepEqual(
      (await replica.live.sync()).map((ball) => ball.seq),
      [14, 15, 16, 17, 18, 19],
    );
    assert.equal((await readiness()).state, "live");
    count = 20;
    assert.equal((await replica.live.sync()).length, 1);
    assert.equal((await replica.live.ball(20)).scoreAfter.runs, 5);
    const alerts = "/api/matches/live/wicket-alerts";
    const endpoint = "https://fcm.googleapis.com/fcm/send/sportmonks-test";
    const subscription = {
      endpoint,
      keys: { p256dh: "a".repeat(87), auth: "b".repeat(22) },
      spoilerFree: false,
    };
    const headers = { authorization: "Bearer " + auth.token };
    for (const route of [alerts, "/api/matches/demo/wicket-alerts"])
      assert.equal(
        (
          await replica.app.inject({
            method: "POST",
            url: route,
            headers,
            payload: subscription,
          })
        ).statusCode,
        200,
      );
    const delivered = t.mock.method(
      webPush,
      "sendNotification",
      async () => {},
    );
    count = 21;
    correctedLastRun = true;
    finished = true;
    const poller = await buildApp(
      {
        ...settings,
        sportmonksToken: "fixture-token",
        sportmonksFixture: "42",
      },
      { simulate: false, worker: false },
    );
    try {
      const deadline = Date.now() + 5000;
      while (!delivered.mock.callCount() && Date.now() < deadline)
        await delay(30);
      assert.equal(delivered.mock.callCount(), 1);
      const [destination, payload] = delivered.mock.calls[0].arguments;
      assert.equal(destination.endpoint, endpoint);
      assert.deepEqual(JSON.parse(payload), {
        title: "A big moment just happened",
        body: "Open the scorecard to see it when you're ready.",
        url: "/?match=live&at=20",
        tag: "wicket-live-21",
      });
      assert.equal((await replica.live.ball(20)).scoreAfter.runs, 6);
      assert.equal((await replica.live.snapshot()).status, "finished");
    } finally {
      await poller.app.close();
      for (const route of [alerts, "/api/matches/demo/wicket-alerts"])
        await replica.app.inject({
          method: "POST",
          url: route + "/stop",
          headers,
          payload: { endpoint },
        });
    }
    assert.equal(
      (
        await replica.app.inject({
          method: "POST",
          url: "/api/matches/live/simulate",
          headers: { authorization: "Bearer " + auth.token },
        })
      ).statusCode,
      403,
    );
    await replica.live.db
      .collection("matches")
      .updateOne({ _id: "live" }, { $set: { sourceStatus: "finished" } });
    replica.live.configuredFixtureId = null;
    fixtureId = 43;
    count = 7;
    finished = false;
    assert.equal((await replica.live.sync()).length, 7);
    const rotated = await replica.live.snapshot();
    assert.equal(rotated.seq, 28);
    assert.equal(rotated.roundId, 2);
    chaseWon = true;
    assert.equal((await replica.live.sync()).length, 1);
    assert.equal((await replica.live.snapshot()).status, "finished");
    await replica.live.db
      .collection("matches")
      .updateOne({ _id: "live" }, { $set: { sourceStatus: "stale" } });
    upstreamStatus = 400;
    fallbackAvailable = false;
    assert.equal((await replica.live.sync()).length, 0);
    assert.equal((await replica.live.snapshot()).status, "finished");
    assert.equal((await replica.live.head()).seq, 29);
  } finally {
    await replica.app.close();
  }
});

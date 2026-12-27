import test from "node:test";
import assert from "node:assert/strict";
import { aiService } from "../src/ai.js";
import { firebaseCredential } from "../src/auth.js";
import { generateKeyPairSync } from "node:crypto";
import { roundThrough, initialSeq } from "../../frontend/src/match.js";
const rows = roundThrough(initialSeq).filter((b) => b.innings === 2);
test("Firebase credentials reject invalid JSON and mismatched projects", () => {
  assert.throws(
    () => firebaseCredential({ projectId: "test", firebaseAdminJson: "{" }),
    /FIREBASE_ADMIN_JSON/,
  );
  assert.throws(
    () =>
      firebaseCredential({
        projectId: "test",
        firebaseAdminJson: JSON.stringify({
          type: "service_account",
          project_id: "other",
          client_email: "service@example.test",
          private_key: "invalid",
        }),
      }),
    /FIREBASE_ADMIN_JSON/,
  );
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  const credential = firebaseCredential({
    projectId: "test",
    firebaseAdminJson: JSON.stringify({
      type: "service_account",
      project_id: "test",
      client_email: "service@example.test",
      private_key: privateKey,
    }),
  });
  assert.equal(typeof credential.getAccessToken, "function");
});
test("Gemini requests constrain outputs to permitted facts and fail closed", async (t) => {
  const ai = aiService({ geminiKey: "fixture", model: "test-model" });
  let selected = "scorer";
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const body = JSON.parse(options.body);
    requests.push(body);
    const value =
      selected === "first-option"
        ? body.generationConfig.responseSchema.enum[0]
        : selected;
    return Response.json({
      candidates: [{ content: { parts: [{ text: JSON.stringify(value) }] } }],
    });
  });
  assert.match(
    await ai.ask("Which batter leads the scoring?", rows),
    /runs this innings/,
  );
  selected = "block";
  assert.equal(await ai.moderate("a fixture message"), false);
  selected = "first-option";
  assert.equal(await ai.commentary(rows.at(-1)), rows.at(-1).commentary);
  const summary = await ai.summary(rows);
  assert.equal(summary.highlights.length, 3);
  assert.equal(summary.source, "gemini");
  selected = "invented claim";
  await assert.rejects(ai.commentary(rows.at(-1)), { statusCode: 503 });
  assert.match(
    await ai.ask("What is the current score?", rows),
    /Innings 2 is at \d+\/\d+/,
  );
  assert.match(await ai.ask("What is the wind speed?", rows), /cannot answer/);
  await assert.rejects(ai.moderate("a fixture message"), { statusCode: 503 });
  assert.match(
    await ai.ask("Who has scored the most?", rows),
    /runs this innings/,
  );
  assert.equal(
    await ai.ask("How many extras?", rows),
    "This innings has " +
      (rows.at(-1).scoreAfter.runs -
        rows.reduce((sum, ball) => sum + ball.batRuns, 0)) +
      " extras.",
  );
  assert.equal(
    await ai.ask("Who is bowling?", rows),
    rows.at(-1).bowler + " bowled the last recorded delivery.",
  );
  assert.ok(
    requests.every((r) => r.generationConfig.responseSchema.type === "STRING"),
  );
});

test("Gemini rate limits pause provider calls while the score still answers", async (t) => {
  const ai = aiService({ geminiKey: "fixture", model: "test-model" });
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const fetchMock = t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response(null, { status: 429, headers: { "retry-after": "90" } }),
  );
  await assert.rejects(ai.commentary(rows.at(-1)), { statusCode: 503 });
  assert.equal(ai.canRequest(), false);
  await assert.rejects(ai.moderate("a fixture message"), { statusCode: 503 });
  assert.match(
    await ai.ask("Who has scored the most?", rows),
    /runs this innings/,
  );
  assert.equal(fetchMock.mock.callCount(), 1);
  now += 90001;
  assert.equal(ai.canRequest(), true);
  assert.equal(ai.canBackgroundRequest(), false);
  now += 15000;
  assert.equal(ai.canBackgroundRequest(), true);
});

test("Gemini uses a single request to generate bounded commentary for a delivery batch", async (t) => {
  const ai = aiService({ geminiKey: "fixture", model: "test-model" });
  let invalid = false;
  const fetchMock = t.mock.method(
    globalThis,
    "fetch",
    async (_url, options) => {
      const { required, properties } = JSON.parse(options.body).generationConfig
        .responseSchema;
      const output = Object.fromEntries(
        required.map((key) => [key, properties[key].enum[0]]),
      );
      if (invalid) output.delivery1 = "A claim outside the supplied score.";
      return Response.json({
        candidates: [
          { content: { parts: [{ text: JSON.stringify(output) }] } },
        ],
      });
    },
  );
  const deliveries = rows.slice(-4);
  assert.deepEqual(
    await ai.commentaryBatch(deliveries),
    deliveries.map(({ commentary }) => commentary),
  );
  assert.equal(fetchMock.mock.callCount(), 1);
  invalid = true;
  await assert.rejects(ai.commentaryBatch(deliveries), { statusCode: 503 });
});

test("Gemini falls back to another configured model only during rate limiting", async (t) => {
  const ai = aiService({
    geminiKey: "fixture",
    model: "primary-model",
    geminiFallbackModel: "backup-model",
  });
  const called = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const model = /\/models\/([^:]+):/.exec(url)[1];
    called.push(model);
    if (model === "primary-model") return new Response(null, { status: 429 });
    const schema = JSON.parse(options.body).generationConfig.responseSchema;
    return Response.json({
      candidates: [
        { content: { parts: [{ text: JSON.stringify(schema.enum[0]) }] } },
      ],
    });
  });
  assert.equal(await ai.commentary(rows.at(-1)), rows.at(-1).commentary);
  assert.equal(ai.canRequest(), true);
  assert.equal(await ai.moderate("A routine cricket discussion"), true);
  assert.deepEqual(called, ["primary-model", "backup-model", "backup-model"]);
});

test("Dedicated Gemini moderation keeps working when commentary is rate limited", async (t) => {
  const ai = aiService({
    geminiKey: "fixture",
    model: "commentary-model",
    geminiModerationModel: "moderation-model",
  });
  const called = [];
  let classification = "allow";
  t.mock.method(globalThis, "fetch", async (url) => {
    const model = /\/models\/([^:]+):/.exec(url)[1];
    called.push(model);
    if (model === "commentary-model")
      return new Response(null, { status: 429 });
    if (!classification) return new Response(null, { status: 503 });
    return Response.json({
      candidates: [
        { content: { parts: [{ text: JSON.stringify(classification) }] } },
      ],
    });
  });

  await assert.rejects(ai.commentary(rows.at(-1)), { statusCode: 503 });
  assert.equal(ai.canBackgroundRequest(), false);
  const message = "A message requiring review";
  assert.equal(await ai.moderate(message), true);
  classification = "block";
  assert.equal(await ai.moderate(message), false);
  classification = null;
  await assert.rejects(ai.moderate(message), { statusCode: 503 });
  await assert.rejects(ai.moderate(message), { statusCode: 503 });
  assert.deepEqual(called, [
    "commentary-model",
    "moderation-model",
    "moderation-model",
    "moderation-model",
  ]);
});

test("Chat tries the remaining moderators after invalid output and an upstream outage", async (t) => {
  const ai = aiService({
    geminiKey: "fixture",
    geminiModerationModel: "dedicated",
    model: "shared",
    geminiFallbackModel: "backup",
  });
  const called = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    const model = url.split("/").at(-1).split(":")[0];
    called.push(model);
    if (model === "shared") return new Response(null, { status: 503 });
    return Response.json({
      candidates: [{ content: { parts: [
        { text: JSON.stringify(model === "dedicated" ? "unknown" : "allow") },
      ] } }],
    });
  });
  assert.equal(await ai.moderate("That was a great boundary."), true);
  assert.deepEqual(called, ["dedicated", "shared", "backup"]);
});

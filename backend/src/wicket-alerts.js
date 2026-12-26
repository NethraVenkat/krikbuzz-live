import webPush from "web-push";
import { createHash } from "node:crypto";
import { fail } from "./store.js";

const pushHosts = new Set([
  "fcm.googleapis.com",
  "updates.push.services.mozilla.com",
  "web.push.apple.com",
]);
const str = (max) => ({ type: "string", minLength: 1, maxLength: max });
const shape = (properties) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const endpointSchema = str(2048);

export function validPushEndpoint(input) {
  try {
    const url = new URL(input);
    return (
      url.protocol === "https:" &&
      !url.port &&
      !url.username &&
      !url.password &&
      !url.hash &&
      url.pathname !== "/" &&
      (pushHosts.has(url.hostname) ||
        /^[a-z\d-]+\.notify\.windows\.com$/.test(url.hostname))
    );
  } catch {
    return false;
  }
}

export function wicketNotification(ball, privateAlert) {
  const query = new URLSearchParams({ match: ball.matchId });
  if (privateAlert) query.set("at", String(Math.max(1, ball.seq - 1)));
  return {
    title: privateAlert ? "A big moment just happened" : "Wicket!",
    body: privateAlert
      ? "Open the scorecard to see it when you're ready."
      : `${ball.teamName || ball.team} ${ball.scoreAfter.runs}/${ball.scoreAfter.wickets} · ${ball.label}`,
    url: "/?" + query.toString(),
    tag: "wicket-" + ball.matchId + "-" + ball.seq,
  };
}

export async function registerWicketAlerts(
  app,
  { store, live, fan, settings },
) {
  const subs = store.db.collection("wicketSubscriptions");
  await Promise.all([
    subs.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    subs.createIndex({ match: 1, round: 1, afterSeq: 1 }),
  ]);
  const credentials = store.db.collection("serviceSecrets");
  let keys = await credentials.findOne({ _id: "web-push" });
  if (!keys) {
    try {
      keys = await credentials.findOneAndUpdate(
        { _id: "web-push" },
        { $setOnInsert: webPush.generateVAPIDKeys() },
        { upsert: true, returnDocument: "after" },
      );
    } catch (error) {
      if (error.code !== 11000) throw error;
      keys = await credentials.findOne({ _id: "web-push" });
    }
  }
  const subject =
    settings.origins.find((origin) => origin.startsWith("https://")) ||
    "https://localhost";
  const subscriptionId = (req) =>
    createHash("sha256")
      .update(JSON.stringify([req.fan.id, req.params.id, req.body.endpoint]))
      .digest("hex");
  const verifyEndpoint = (endpoint) => {
    if (!validPushEndpoint(endpoint))
      throw fail(400, "This browser’s push service is unsupported.");
  };
  const alerts = "/api/matches/:id/wicket-alerts";
  app.get("/api/wicket-alerts/key", async () => ({
    publicKey: keys.publicKey,
  }));
  app.post(
    alerts,
    {
      preHandler: fan,
      config: { rateLimit: { max: 25, timeWindow: "1 minute" } },
      schema: {
        body: shape({
          endpoint: endpointSchema,
          keys: shape({
            p256dh: { type: "string", pattern: "^[A-Za-z0-9_-]{87}$" },
            auth: { type: "string", pattern: "^[A-Za-z0-9_-]{22}$" },
          }),
          spoilerFree: { type: "boolean" },
        }),
      },
    },
    async (req) => {
      const { endpoint, keys: pushKeys, spoilerFree } = req.body;
      verifyEndpoint(endpoint);
      const target = req.params.id === "demo" ? store : live;
      const snapshot = await target?.snapshot();
      if (!snapshot || snapshot.status === "finished")
        throw fail(409, "Choose an active match for wicket alerts.");
      await subs.updateOne(
        { _id: subscriptionId(req) },
        {
          $set: {
            endpoint,
            keys: pushKeys,
            spoilerFree,
            match: req.params.id,
            round: snapshot.roundId,
            afterSeq: snapshot.seq,
            expiresAt: new Date(Date.now() + 12 * 3600000),
          },
        },
        { upsert: true },
      );
      return { subscribed: true, round: snapshot.roundId };
    },
  );
  app.post(
    alerts + "/stop",
    {
      preHandler: fan,
      schema: { body: shape({ endpoint: endpointSchema }) },
    },
    async (req) => {
      verifyEndpoint(req.body.endpoint);
      await subs.deleteOne({ _id: subscriptionId(req) });
      return { subscribed: false };
    },
  );

  return async (ball) => {
    if (!ball.wicket) return;
    let accepted = 0;
    let expired = 0;
    let failed = 0;
    const cursor = subs
      .find({
        match: ball.matchId,
        round: ball.roundId,
        afterSeq: { $lt: ball.seq },
        expiresAt: { $gt: new Date() },
      })
      .batchSize(25);
    const send = async (row) => {
      try {
        await webPush.sendNotification(
          { endpoint: row.endpoint, keys: row.keys },
          JSON.stringify(wicketNotification(ball, row.spoilerFree)),
          {
            vapidDetails: {
              subject,
              publicKey: keys.publicKey,
              privateKey: keys.privateKey,
            },
            TTL: 120,
            timeout: 5000,
          },
        );
        accepted++;
      } catch (error) {
        if ([404, 410].includes(error.statusCode)) {
          expired++;
          await subs.deleteOne({ _id: row._id, endpoint: row.endpoint });
        } else {
          failed++;
          app.log.warn(
            {
              match: ball.matchId,
              seq: ball.seq,
              upstreamStatus: error.statusCode,
            },
            "Web Push delivery failed",
          );
        }
      }
    };
    let batch = [];
    for await (const row of cursor) {
      if (!validPushEndpoint(row.endpoint)) continue;
      batch.push(send(row));
      if (batch.length === 12) {
        await Promise.allSettled(batch);
        batch = [];
      }
    }
    await Promise.allSettled(batch);
    if (ball.matchId === "live" || accepted || expired || failed)
      app.log.info(
        { match: ball.matchId, seq: ball.seq, accepted, expired, failed },
        "Wicket Web Push delivery result",
      );
  };
}

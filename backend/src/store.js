import { MongoClient } from "mongodb";
import { randomUUID } from "node:crypto";
import {
  award,
  ballAt,
  bucket,
  cycleLength,
  initialSeq,
} from "../../frontend/src/match.js";

export function fail(statusCode, message) {
  return Object.assign(new Error(message), { statusCode });
}
const publicFields = { _id: 0 };
const staleProducer = Symbol("Stale simulator cursor");
export const DEMO_INTERVAL_MS = 2200;

export class MatchStore {
  constructor(uri, database, generateCommentary = true) {
    this.matchId = "demo";
    this.generateCommentary = generateCommentary;
    this.client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
    this.db = this.client.db(database);
    this.demoCommentary = new Map();
  }
  async init(seed = initialSeq) {
    await this.client.connect();
    await this.detectDeliveryBatchSupport();
    const db = this.db;
    await Promise.all([
      db
        .collection("balls")
        .createIndex({ matchId: 1, seq: 1 }, { unique: true }),
      db
        .collection("balls")
        .createIndex({ matchId: 1, roundId: 1, innings: 1, seq: 1 }),
      db
        .collection("predictions")
        .createIndex(
          { matchId: 1, roundId: 1, innings: 1, over: 1, userId: 1 },
          { unique: true },
        ),
      db.collection("messages").createIndex({ matchId: 1, time: -1 }),
      db.collection("jobs").createIndex({ availableAt: 1, seq: 1 }),
      db.collection("profiles").createIndex({ email: 1 }, { unique: true }),
      db
        .collection("sessions")
        .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      db
        .collection("limits")
        .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    ]);
    this.producerHead = await this.head();
    if (this.producerHead) return;
    const now = Date.now();
    const balls = Array.from({ length: seed }, (_, i) =>
      this.delivery(i + 1, now - (seed - 1 - i) * 2500),
    );
    try {
      await this.transaction(async (session) => {
        if (await this.head(session)) return;
        await db
          .collection("matches")
          .insertOne(
            { _id: this.matchId, seq: seed, nextDue: now + 2500, revision: 0 },
            { session },
          );
        await db.collection("balls").insertMany(balls, { session });
        const jobs = balls.flatMap((b) => [
          ...(this.generateCommentary ? [this.job(b)] : []),
          ...(ballAt(b.seq + 1).innings !== b.innings
            ? [this.summaryJob(b)]
            : []),
        ]);
        if (jobs.length)
          await db.collection("jobs").insertMany(jobs, { session });
      });
    } catch (e) {
      if (e.code !== 11000 || !(await this.head())) throw e;
    }
    this.producerHead = await this.head();
  }
  delivery(seq, now) {
    const commentary = this.demoCommentary.get((seq - 1) % cycleLength);
    return {
      ...ballAt(seq),
      matchId: this.matchId,
      type: "ball",
      recordedAt: new Date(now).toISOString(),
      ...(commentary ? { commentary } : {}),
      commentarySource: commentary ? "gemini" : "score-engine",
    };
  }
  job(ball) {
    return {
      _id: this.matchId === "demo" ? ball.seq : this.matchId + ":" + ball.seq,
      matchId: this.matchId,
      seq: ball.seq,
      availableAt: new Date(0),
      attempts: 0,
    };
  }
  summaryJob(ball) {
    return {
      ...this.job(ball),
      _id: "summary:" + this.matchId + ":" + ball.seq,
      kind: "summary",
    };
  }
  head(session) {
    return this.db
      .collection("matches")
      .findOne({ _id: this.matchId }, { session });
  }
  transaction(fn) {
    return this.client.withSession((session) =>
      session.withTransaction(() => fn(session), {
        readConcern: { level: "snapshot" },
        writeConcern: { w: "majority" },
        readPreference: "primary",
      }),
    );
  }
  range(since, until = Number.MAX_SAFE_INTEGER) {
    return this.db
      .collection("balls")
      .find(
        { matchId: this.matchId, seq: { $gt: since, $lte: until } },
        { projection: publicFields },
      )
      .sort({ seq: 1 });
  }
  ball(seq) {
    return this.db
      .collection("balls")
      .findOne({ matchId: this.matchId, seq }, { projection: publicFields });
  }
  async snapshot() {
    const { seq } = await this.head();
    const b = await this.ball(seq);
    return {
      id: this.matchId,
      name: "Mumbai Mavericks vs Bengaluru Blaze",
      status: "live",
      seq,
      roundId: b.roundId,
      innings: b.innings,
      over: b.over,
      score: b.scoreAfter,
      runRate: b.scoreAfter.legalBalls
        ? (6 * b.scoreAfter.runs) / b.scoreAfter.legalBalls
        : 0,
      openTarget: this.target(b),
    };
  }
  target(b) {
    const next = ballAt(b.seq + 1);
    if (next.innings !== b.innings || next.roundId !== b.roundId)
      return { roundId: next.roundId, innings: next.innings, over: 1 };
    return b.over < 20
      ? { roundId: b.roundId, innings: b.innings, over: b.over + 1 }
      : null;
  }
  async detectDeliveryBatchSupport() {
    const hello = await this.db.command({ hello: 1 }).catch(() => null);
    this.bulkDeliveryWrites = (hello?.maxWireVersion ?? 0) >= 25;
  }
  async persistDeliveries(
    balls,
    jobs,
    session,
    predictionUpdates = [],
    matchWrite,
  ) {
    if (
      this.bulkDeliveryWrites &&
      balls.length &&
      (matchWrite || jobs.length || predictionUpdates.length)
    ) {
      try {
        const namespace = this.db.databaseName + ".";
        const result = await this.client.bulkWrite(
          [
            ...(matchWrite
              ? [
                  {
                    namespace: namespace + "matches",
                    name: "updateOne",
                    ...matchWrite,
                  },
                ]
              : []),
            ...balls.map((document) => ({
              namespace: namespace + "balls",
              name: "insertOne",
              document,
            })),
            ...jobs.map((document) => ({
              namespace: namespace + "jobs",
              name: "insertOne",
              document,
            })),
            ...predictionUpdates.map(({ filter, update }) => ({
              namespace: namespace + "predictions",
              name: "updateMany",
              filter,
              update,
            })),
          ],
          { session, verboseResults: !!matchWrite },
        );
        return !matchWrite || result.updateResults?.get(0)?.matchedCount === 1;
      } catch (error) {
        const cause = error.cause || error;
        if (
          [59, 303].includes(cause.code) ||
          (cause.code === 8000 &&
            /bulkWrite.*(not allowed|not supported|unsupported)/i.test(
              cause.message,
            ))
        )
          this.bulkDeliveryWrites = false;
        if (cause.hasErrorLabel?.("TransientTransactionError")) throw cause;
        // Let the active transaction abort before a retry uses the compatibility path.
        throw error;
      }
    }
    if (balls.length)
      await this.db.collection("balls").insertMany(balls, { session });
    if (jobs.length)
      await this.db.collection("jobs").insertMany(jobs, { session });
    for (const { filter, update } of predictionUpdates)
      await this.db
        .collection("predictions")
        .updateMany(filter, update, { session });
  }
  overSettlement(where, totalRuns, regrade = false) {
    const actual = bucket(totalRuns);
    const buckets = ["0-5", "6-10", "11+"];
    return {
      filter: {
        ...where,
        bucket: { $in: buckets },
        status: regrade ? { $in: ["pending", "scored"] } : "pending",
      },
      update: [
        {
          $set: {
            status: "scored",
            actualRuns: totalRuns,
            points: {
              $switch: {
                branches: buckets.map((guess) => ({
                  case: { $eq: ["$bucket", guess] },
                  then: award(guess, actual),
                })),
                default: 0,
              },
            },
          },
        },
      ],
    };
  }
  prepareDelivery(seq, now) {
    const ball = this.delivery(seq, now);
    const overDone = ball.legal && ball.scoreAfter.legalBalls % 6 === 0;
    const inningsDone = ballAt(ball.seq + 1).innings !== ball.innings;
    const jobs = [
      ...(this.generateCommentary && ball.commentarySource !== "gemini"
        ? [this.job(ball)]
        : []),
      ...(inningsDone ? [this.summaryJob(ball)] : []),
    ];
    const base = {
      matchId: this.matchId,
      roundId: ball.roundId,
      innings: ball.innings,
    };
    const predictionUpdates = [];
    if (overDone) {
      let runs = ball.totalRuns;
      for (let seq = ball.seq - 1; seq > 0; seq--) {
        const previous = ballAt(seq);
        if (
          previous.roundId !== ball.roundId ||
          previous.innings !== ball.innings ||
          previous.over !== ball.over
        )
          break;
        runs += previous.totalRuns;
      }
      predictionUpdates.push(
        this.overSettlement({ ...base, over: ball.over }, runs),
      );
    }
    if (inningsDone)
      predictionUpdates.push({
        filter: { ...base, status: "pending" },
        update: { $set: { status: "void", points: 0 } },
      });
    return { ball, jobs, predictionUpdates, settled: overDone || inningsDone };
  }
  async advance(force = false) {
    const now = Date.now();
    const head = this.producerHead;
    if (!force && head?.nextDue > now) return null;
    const filter = {
      _id: this.matchId,
      ...(force ? {} : { nextDue: { $lte: now } }),
    };
    const update = {
      $inc: { seq: 1, revision: 1 },
      $set: { nextDue: now + DEMO_INTERVAL_MS },
    };
    let result;
    if (head && this.bulkDeliveryWrites) {
      try {
        result = await this.transaction(async (session) => {
          const delivery = this.prepareDelivery(head.seq + 1, now);
          const saved = await this.persistDeliveries(
            [{ ...delivery.ball }],
            delivery.jobs,
            session,
            delivery.predictionUpdates,
            { filter: { ...filter, seq: head.seq }, update },
          );
          if (!saved) throw staleProducer;
          return delivery;
        });
      } catch (error) {
        const duplicateBall =
          error.code === 11000 || error.writeErrors?.get?.(1)?.code === 11000;
        if (
          this.bulkDeliveryWrites &&
          !duplicateBall &&
          error !== staleProducer
        )
          throw error;
        this.producerHead = await this.head();
        if (!force && this.producerHead?.nextDue > now) return null;
      }
    }
    result ??= await this.transaction(async (session) => {
      const previous = await this.db
        .collection("matches")
        .findOneAndUpdate(filter, update, {
          session,
          returnDocument: "before",
        });
      if (!previous) return null;
      const delivery = this.prepareDelivery(previous.seq + 1, now);
      await this.persistDeliveries(
        [{ ...delivery.ball }],
        delivery.jobs,
        session,
        delivery.predictionUpdates,
      );
      return delivery;
    });
    if (!result) return null;
    if (result.ball.seq > (this.producerHead?.seq || 0))
      this.producerHead = {
        seq: result.ball.seq,
        nextDue: now + DEMO_INTERVAL_MS,
      };
    return { ball: result.ball, settled: result.settled };
  }
  async predict(user, input) {
    try {
      return await this.transaction(async (session) => {
        const head = await this.db
          .collection("matches")
          .findOneAndUpdate(
            { _id: this.matchId },
            { $inc: { revision: 1 } },
            { session, returnDocument: "after" },
          );
        if (
          this.matchId !== "demo" &&
          (head.sourceStatus !== "live" ||
            !head.checkedAt ||
            Date.now() - new Date(head.checkedAt).getTime() > 15000)
        )
          throw fail(409, "The provider feed is not currently live.");
        const target = this.target(await this.ball(head.seq));
        if (
          !target ||
          target.innings !== input.innings ||
          target.over !== input.over ||
          (input.roundId !== undefined && input.roundId !== target.roundId)
        )
          throw fail(409, "This over is locked or unavailable.");
        const row = {
          matchId: this.matchId,
          ...target,
          userId: user.id,
          name: user.name,
          bucket: input.bucket,
          status: "pending",
          points: 0,
        };
        await this.db
          .collection("predictions")
          .insertOne({ ...row }, { session });
        return row;
      });
    } catch (e) {
      if (e.code === 11000) throw fail(409, "Already predicted this over.");
      throw e;
    }
  }
  async mine(userId) {
    const h = await this.head();
    return this.db
      .collection("predictions")
      .find(
        {
          matchId: this.matchId,
          userId,
          roundId: (await this.ball(h.seq)).roundId,
        },
        { projection: publicFields },
      )
      .toArray();
  }
  async standings() {
    const h = await this.head();
    return this.db
      .collection("predictions")
      .aggregate([
        {
          $match: {
            matchId: this.matchId,
            roundId: (await this.ball(h.seq)).roundId,
            status: "scored",
          },
        },
        {
          $group: {
            _id: "$userId",
            name: { $first: "$name" },
            points: { $sum: "$points" },
          },
        },
        { $sort: { points: -1, name: 1, _id: 1 } },
        { $project: { _id: 0, userId: "$_id", name: 1, points: 1 } },
      ])
      .toArray();
  }
  async reserveChat(uid) {
    const now = Date.now(),
      id = "chat:" + uid;
    const timestamps = {
      $filter: {
        input: { $ifNull: ["$times", []] },
        as: "t",
        cond: { $gt: ["$$t", now - 10000] },
      },
    };
    try {
      const r = await this.db.collection("limits").findOneAndUpdate(
        { _id: id, $expr: { $lt: [{ $size: timestamps }, 5] } },
        [
          {
            $set: {
              times: { $concatArrays: [timestamps, [now]] },
              expiresAt: new Date(now + 60000),
            },
          },
        ],
        { returnDocument: "after" },
      );
      if (r) return;
      await this.db
        .collection("limits")
        .insertOne({ _id: id, times: [now], expiresAt: new Date(now + 60000) });
    } catch (e) {
      if (e.code !== 11000) throw e;
      // Another writer may have created the first reservation concurrently.
      const won = await this.db
        .collection("limits")
        .updateOne({ _id: id, $expr: { $lt: [{ $size: timestamps }, 5] } }, [
          {
            $set: {
              times: { $concatArrays: [timestamps, [now]] },
              expiresAt: new Date(now + 60000),
            },
          },
        ]);
      if (!won.modifiedCount)
        throw fail(429, "Five messages per ten seconds. Try again shortly.");
    }
  }
  async addMessage(user, text) {
    const message = {
      id: randomUUID(),
      matchId: this.matchId,
      userId: user.id,
      name: user.name,
      text,
      time: Date.now(),
    };
    await this.db.collection("messages").insertOne({ ...message });
    return message;
  }
  async messages() {
    return (
      await this.db
        .collection("messages")
        .find({ matchId: this.matchId }, { projection: publicFields })
        .sort({ time: -1, _id: -1 })
        .limit(100)
        .toArray()
    ).reverse();
  }
  async inningsAt(seq) {
    const ball = await this.ball(seq);
    if (!ball) throw fail(400, "Unknown viewing position.");
    return this.db
      .collection("balls")
      .find(
        {
          matchId: this.matchId,
          roundId: ball.roundId,
          innings: ball.innings,
          seq: { $lte: seq },
        },
        { projection: publicFields },
      )
      .sort({ seq: 1 })
      .toArray();
  }
  close() {
    return this.client.close();
  }
}

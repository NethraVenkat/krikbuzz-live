import { MongoClient } from "mongodb";
import { randomUUID } from "node:crypto";
import { award, ballAt, bucket, initialSeq } from "../../frontend/src/match.js";

export function fail(statusCode, message) {
  return Object.assign(new Error(message), { statusCode });
}
const publicFields = { _id: 0 };
const matchId = "demo";

export class MatchStore {
  constructor(uri, database, generateCommentary = true) {
    this.generateCommentary = generateCommentary;
    this.client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
    this.db = this.client.db(database);
  }
  async init(seed = initialSeq) {
    await this.client.connect();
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
    if (await this.head()) return;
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
            { _id: matchId, seq: seed, nextDue: now + 2500, revision: 0 },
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
  }
  delivery(seq, now) {
    return {
      ...ballAt(seq),
      matchId,
      type: "ball",
      recordedAt: new Date(now).toISOString(),
      commentarySource: "score-engine",
    };
  }
  job(ball) {
    return {
      _id: ball.seq,
      seq: ball.seq,
      availableAt: new Date(0),
      attempts: 0,
    };
  }
  summaryJob(ball) {
    return { ...this.job(ball), _id: "summary:" + ball.seq, kind: "summary" };
  }
  head(session) {
    return this.db.collection("matches").findOne({ _id: matchId }, { session });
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
        { matchId, seq: { $gt: since, $lte: until } },
        { projection: publicFields },
      )
      .sort({ seq: 1 });
  }
  ball(seq) {
    return this.db
      .collection("balls")
      .findOne({ matchId, seq }, { projection: publicFields });
  }
  async snapshot() {
    const { seq } = await this.head();
    const b = await this.ball(seq);
    return {
      id: matchId,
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
  async advance(force = false) {
    return this.transaction(async (session) => {
      const now = Date.now();
      const previous = await this.db
        .collection("matches")
        .findOneAndUpdate(
          { _id: matchId, ...(force ? {} : { nextDue: { $lte: now } }) },
          { $inc: { seq: 1, revision: 1 }, $set: { nextDue: now + 2200 } },
          { session, returnDocument: "before" },
        );
      if (!previous) return null;
      const ball = this.delivery(previous.seq + 1, now);
      await this.db.collection("balls").insertOne({ ...ball }, { session });
      if (this.generateCommentary)
        await this.db.collection("jobs").insertOne(this.job(ball), { session });
      const overDone = ball.legal && ball.scoreAfter.legalBalls % 6 === 0;
      const inningsDone = ballAt(ball.seq + 1).innings !== ball.innings;
      const base = { matchId, roundId: ball.roundId, innings: ball.innings };
      if (overDone) {
        const [total] = await this.db
          .collection("balls")
          .aggregate(
            [
              { $match: { ...base, over: ball.over } },
              { $group: { _id: null, runs: { $sum: "$totalRuns" } } },
            ],
            { session },
          )
          .toArray();
        const actual = bucket(total.runs);
        for (const pick of ["0-5", "6-10", "11+"])
          await this.db
            .collection("predictions")
            .updateMany(
              { ...base, over: ball.over, bucket: pick, status: "pending" },
              {
                $set: {
                  status: "scored",
                  actualRuns: total.runs,
                  points: award(pick, actual),
                },
              },
              { session },
            );
      }
      if (inningsDone)
        await this.db
          .collection("jobs")
          .insertOne(this.summaryJob(ball), { session });
      if (inningsDone)
        await this.db
          .collection("predictions")
          .updateMany(
            { ...base, status: "pending" },
            { $set: { status: "void", points: 0 } },
            { session },
          );
      return { ball, settled: overDone || inningsDone };
    });
  }
  async predict(user, input) {
    try {
      return await this.transaction(async (session) => {
        const head = await this.db
          .collection("matches")
          .findOneAndUpdate(
            { _id: matchId },
            { $inc: { revision: 1 } },
            { session, returnDocument: "after" },
          );
        const target = this.target(ballAt(head.seq));
        if (
          !target ||
          target.innings !== input.innings ||
          target.over !== input.over ||
          (input.roundId !== undefined && input.roundId !== target.roundId)
        )
          throw fail(409, "This over is locked or unavailable.");
        const row = {
          matchId,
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
        { matchId, userId, roundId: ballAt(h.seq).roundId },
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
          $match: { matchId, roundId: ballAt(h.seq).roundId, status: "scored" },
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
      const r = await this.db
        .collection("limits")
        .findOneAndUpdate(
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
      matchId,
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
        .find({ matchId }, { projection: publicFields })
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
          matchId,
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

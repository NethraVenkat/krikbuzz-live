import { MatchStore } from "./store.js";

const integer = (n) => Number.isSafeInteger(n) && n >= 0;
const deliveryIncludes =
  "localteam,visitorteam,balls.score,balls.batsman,balls.bowler,balls.team,runs";
const providerError = (status) =>
  Object.assign(Error("Sportmonks request failed."), {
    upstreamStatus: status,
    retryable: status === undefined || status === 408 || status >= 500,
    feedReason:
      status === 401
        ? "invalid_token"
        : status === 403
          ? "plan_access"
          : status === 429
            ? "rate_limited"
            : "provider_unavailable",
  });
const name = (p) =>
  p?.fullname || [p?.firstname, p?.lastname].filter(Boolean).join(" ");

function completedChase(ball) {
  if (ball?.innings !== 2 || !ball.target) return false;
  const { runs, wickets, legalBalls } = ball.scoreAfter;
  return (
    runs >= ball.target ||
    (runs < ball.target - 1 && (wickets >= 10 || legalBalls >= 120))
  );
}

// Sportmonks v2 fixture balls use an over.ball number, which can repeat for extras.
export function normalizeFixture(fixture) {
  if (!fixture || !Array.isArray(fixture.balls) || !Array.isArray(fixture.runs))
    throw Error("Fixture is missing ball or innings includes.");
  if (!/^T20I?$/i.test(fixture.type || ""))
    throw Error("Only T20 fixtures are supported.");
  if (fixture.super_over || fixture.rpc_overs || fixture.rpc_target)
    throw Error(
      "Revised targets and super overs require separate scoring support.",
    );
  const players = new Map();
  for (const b of fixture.balls) {
    if (b.batsman_id && name(b.batsman))
      players.set(b.batsman_id, name(b.batsman));
    if (b.bowler_id && name(b.bowler)) players.set(b.bowler_id, name(b.bowler));
  }
  const innings = [...fixture.balls].sort(
    (a, b) =>
      Number(String(a.scoreboard).slice(1)) -
        Number(String(b.scoreboard).slice(1)) ||
      Number(a.ball) - Number(b.ball) ||
      a.id - b.id,
  );
  const result = [],
    totals = new Map(),
    seen = new Set();
  for (const b of innings) {
    const n = Number(/^S([12])$/.exec(b.scoreboard)?.[1]);
    const s = b.score;
    if (
      !n ||
      !integer(b.id) ||
      seen.has(b.id) ||
      !s ||
      !integer(s.runs) ||
      !integer(s.bye || 0) ||
      !integer(s.leg_bye || 0) ||
      !Number.isFinite(Number(b.ball)) ||
      !name(b.batsman) ||
      !name(b.bowler) ||
      typeof s.ball !== "boolean"
    )
      throw Error("Incomplete or unsupported delivery.");
    seen.add(b.id);
    const state = totals.get(n) || { runs: 0, wickets: 0, legalBalls: 0 };
    const legal = s.ball && !s.noball;
    const over = Math.floor(state.legalBalls / 6) + 1;
    if (Math.floor(Number(b.ball)) !== over - 1)
      throw Error("Delivery gap or unsupported over ordering.");
    const totalRuns = s.runs + (s.bye || 0) + (s.leg_bye || 0);
    const batRuns = s.ball ? Math.max(0, s.runs - (s.noball || 0)) : 0;
    const wicket = !!s.is_wicket;
    const striker = name(b.batsman),
      bowler = name(b.bowler);
    const nonStriker = players.get(b.batsman_two_on_creeze_id) || null;
    const label = over - 1 + "." + ((state.legalBalls % 6) + 1);
    state.runs += totalRuns;
    state.wickets += Number(wicket);
    state.legalBalls += Number(legal);
    totals.set(n, state);
    const team = b.team?.code || String(b.team_id);
    const opponent =
      fixture.localteam?.id === b.team_id
        ? fixture.visitorteam
        : fixture.localteam;
    const token = wicket
      ? "W"
      : !s.ball
        ? "Wd"
        : s.noball
          ? "Nb"
          : s.bye || s.leg_bye
            ? "Ex"
            : String(batRuns);
    result.push({
      providerId: b.id,
      type: "ball",
      matchId: "live",
      roundId: 1,
      seq: result.length + 1,
      innings: n,
      over,
      label,
      team,
      teamName: b.team?.name || team,
      opponentName: opponent?.name || "",
      matchName: [fixture.localteam?.name, fixture.visitorteam?.name]
        .filter(Boolean)
        .join(" vs "),
      source: "sportmonks",
      target: n === 2 ? (totals.get(1)?.runs || 0) + 1 : 0,
      striker,
      nonStriker,
      bowler,
      legal,
      batRuns,
      totalRuns,
      wicket,
      outName: wicket ? players.get(b.batsmanout_id) || striker : null,
      token,
      scoreAfter: { ...state },
      atCrease: wicket
        ? [nonStriker === striker ? null : nonStriker]
        : [striker, nonStriker],
      commentary: bowler + " to " + striker + ". " + (s.name || token) + ".",
      commentarySource: "provider",
    });
  }
  // Wait for the provider's innings totals to catch up before publishing.
  for (const run of fixture.runs) {
    const state = totals.get(Number(run.inning));
    if (state && (state.runs !== run.score || state.wickets !== run.wickets))
      throw Error("Provider innings totals are still reconciling.");
  }
  for (const n of totals.keys())
    if (!fixture.runs.some((r) => Number(r.inning) === n))
      throw Error("Provider innings totals are unavailable.");
  return result;
}

function sameDelivery(previous, current) {
  return (
    previous.providerId === current.providerId &&
    previous.innings === current.innings &&
    previous.over === current.over &&
    previous.legal === current.legal &&
    previous.wicket === current.wicket &&
    previous.scoreAfter.wickets === current.scoreAfter.wickets &&
    previous.scoreAfter.legalBalls === current.scoreAfter.legalBalls
  );
}

function resultByOver(rows) {
  const overs = new Map();
  for (const ball of rows) {
    const key = ball.innings + ":" + ball.over;
    const result = overs.get(key) || {
      innings: ball.innings,
      over: ball.over,
      runs: 0,
      completed: false,
    };
    result.runs += ball.totalRuns;
    result.completed ||= ball.legal && ball.scoreAfter.legalBalls % 6 === 0;
    overs.set(key, result);
  }
  return overs;
}

export class SportmonksStore extends MatchStore {
  constructor(uri, database, token, fixtureId, commentary) {
    super(uri, database, commentary);
    this.matchId = "live";
    this.token = token;
    this.fixtureId = fixtureId;
    this.configuredFixtureId = fixtureId || null;
  }
  async initLive() {
    await this.client.connect();
    await this.detectDeliveryBatchSupport();
    await this.db.collection("matches").updateOne(
      { _id: this.matchId },
      {
        $setOnInsert: {
          seq: 0,
          revision: 0,
          fixtureId: this.fixtureId || null,
        },
      },
      { upsert: true },
    );
    const head = await this.head();
    if (this.fixtureId && head.fixtureId && head.fixtureId !== this.fixtureId)
      throw Error(
        "The live fixture ID changed. Use a new database or archive the existing live match first.",
      );
    if (this.fixtureId && !head.fixtureId)
      await this.db
        .collection("matches")
        .updateOne(
          { _id: this.matchId, fixtureId: null },
          { $set: { fixtureId: this.fixtureId } },
        );
    this.fixtureId ||= head.fixtureId;
  }
  async snapshot() {
    const h = await this.head(),
      b = h?.seq && (await this.ball(h.seq));
    if (!b) return null;
    return {
      id: this.matchId,
      name: b.matchName,
      status: h.sourceStatus || "live",
      source: "sportmonks",
      seq: h.seq,
      roundId: b.roundId,
      innings: b.innings,
      checkedAt: h.checkedAt,
      over: b.over,
      score: b.scoreAfter,
      runRate: b.scoreAfter.legalBalls
        ? (b.scoreAfter.runs * 6) / b.scoreAfter.legalBalls
        : 0,
      openTarget: h.sourceStatus === "live" ? this.target(b) : null,
    };
  }
  async readiness(telecasts, scheduleBroadcaster, telecastEmbeds) {
    const h = await this.head();
    const checkedAt = h.feedCheckedAt || h.checkedAt || null;
    const state = h.feedReason || (h.seq ? h.sourceStatus || "waiting" : "waiting");
    const fixtureId = String(h.fixtureId);
    const scheduled = h.seq && h.fixtureId && await scheduleBroadcaster?.(fixtureId);
    const override = telecasts?.get(fixtureId);
    const broadcaster = override
      ? { url: override, label: "Official broadcaster" }
      : scheduled;
    const live = state === "live" && checkedAt && !scheduled?.finished &&
      Date.now() - Number(new Date(checkedAt)) <= 60_000;
    const embedUrl = telecastEmbeds?.get(fixtureId);
    return {
      provider: "sportmonks",
      configured: true,
      state,
      checkedAt,
      ...(broadcaster?.url && live && { telecast: { url: broadcaster.url, roundId: h.liveRound || 1 } }),
      ...(embedUrl && live && { player: { url: embedUrl, roundId: h.liveRound || 1 } }),
      ...(broadcaster?.url && scheduleBroadcaster && {
        broadcaster: {
          url: broadcaster.url,
          label: broadcaster.label,
          roundId: h.liveRound || 1,
          ...(broadcaster.alternate && { alternate: broadcaster.alternate }),
        },
      }),
      ...(scheduled?.scoreSummary?.innings.length && {
        scoreSummary: { ...scheduled.scoreSummary, roundId: h.liveRound || 1 },
      }),
    };
  }
  target(b) {
    if (
      !b ||
      b.scoreAfter.wickets >= 10 ||
      b.scoreAfter.legalBalls >= 120 ||
      (b.target && b.scoreAfter.runs >= b.target)
    )
      return null;
    return b.over < 20
      ? { roundId: b.roundId, innings: b.innings, over: b.over + 1 }
      : null;
  }
  async sync(onCorrection, onDeliveries, confirmedFinished) {
    if (Date.now() < (this.retryAfter || 0)) return [];
    const now = new Date();
    const lease = await this.db.collection("matches").findOneAndUpdate(
      {
        _id: this.matchId,
        $or: [{ pollUntil: { $exists: false } }, { pollUntil: { $lte: now } }],
      },
      { $set: { pollUntil: new Date(Date.now() + 35000) } },
      { returnDocument: "after" },
    );
    if (!lease) return [];
    try {
      const balls = await this.fetchAndSync(lease, onCorrection);
      if (balls.length) onDeliveries?.(balls);
      return balls;
    } catch (e) {
      // A provider can close a fixture with incomplete ball history. Keep the
      // verified prefix, void unsettled picks and allow discovery to continue.
      if (
        !this.configuredFixtureId &&
        this.fixtureId &&
        !e.feedReason &&
        await confirmedFinished?.(this.fixtureId)
      ) {
        const current = await this.head();
        if (current.fixtureId === this.fixtureId && current.seq === lease.seq) {
          await this.finishFixture(current, {
            sourceStatus: "stale",
            fixtureClosed: true,
            feedCheckedAt: new Date(),
          });
          return [];
        }
      }
      await this.db
        .collection("matches")
        .updateOne({ _id: this.matchId, pollUntil: lease.pollUntil }, [
          {
            $set: {
              sourceStatus: {
                $cond: [
                  { $eq: ["$sourceStatus", "finished"] },
                  "finished",
                  "stale",
                ],
              },
              feedReason: e.feedReason || "reconciliation_or_network",
              feedCheckedAt: new Date(),
            },
          },
        ]);
      this.retryAfter =
        Date.now() + (e.feedReason === "rate_limited" ? 60000 : 10000);
      throw e;
    } finally {
      await this.db
        .collection("matches")
        .updateOne(
          { _id: this.matchId, pollUntil: lease.pollUntil },
          { $unset: { pollUntil: "" } },
        );
    }
  }
  async providerData(path, include) {
    const url = new URL("https://cricket.sportmonks.com/api/v2.0/" + path);
    url.searchParams.set("api_token", this.token);
    if (include) url.searchParams.set("include", include);
    const response = await fetch(url, {
      signal: AbortSignal.timeout(10000),
    }).catch(() => {
      throw providerError();
    });
    if (!response.ok) throw providerError(response.status);
    const body = await response.json().catch(() => {
      throw providerError();
    });
    return body?.data;
  }
  async fetchFixture(fixtureId) {
    try {
      const fixture = await this.providerData(
        "fixtures/" + fixtureId,
        deliveryIncludes,
      );
      if (String(fixture?.id) !== fixtureId) throw Error("Unexpected fixture.");
      return fixture;
    } catch (error) {
      // The fixture endpoint can return 400 for a match still available in livescores.
      if (!error.retryable && error.upstreamStatus !== 400) throw error;
      const fixtures = await this.providerData("livescores", deliveryIncludes);
      const fixture =
        Array.isArray(fixtures) &&
        fixtures.find((row) => String(row.id) === fixtureId);
      if (!fixture) throw error;
      return fixture;
    }
  }
  async finishFixture(head, fresh, last) {
    await this.transaction(async (session) => {
      const changed = await this.db
        .collection("matches")
        .updateOne(
          { _id: this.matchId, seq: head.seq, fixtureId: head.fixtureId },
          { $set: fresh, $unset: { feedReason: "" } },
          { session },
        );
      if (!changed.matchedCount) return;
      if (this.generateCommentary && last) {
        const summary = this.summaryJob(last);
        await this.db
          .collection("jobs")
          .updateOne(
            { _id: summary._id },
            { $setOnInsert: summary },
            { upsert: true, session },
          );
      }
      await this.db.collection("predictions").updateMany(
        {
          matchId: this.matchId,
          roundId: head.liveRound || 1,
          status: "pending",
        },
        { $set: { status: "void", points: 0 } },
        { session },
      );
    });
  }
  async fetchAndSync(head, onCorrection) {
    this.fixtureId = head.fixtureId;
    if (
      !this.fixtureId ||
      (!this.configuredFixtureId && (head.sourceStatus === "finished" || head.fixtureClosed))
    ) {
      if (Date.now() < (this.nextDiscovery || 0)) return [];
      this.nextDiscovery = Date.now() + 30000;
      const fixtures = await this.providerData("livescores");
      if (!Array.isArray(fixtures))
        throw Error("Sportmonks did not return a fixture list.");
      const candidate =
        Array.isArray(fixtures) &&
        fixtures
          .filter(
            (f) =>
              String(f.id) !== this.fixtureId &&
              f.live &&
              f.status !== "Finished" &&
              /^T20I?$/i.test(f.type || ""),
          )
          .sort((a, b) => Number(a.id) - Number(b.id))[0];
      if (!candidate || !integer(candidate.id)) {
        await this.db.collection("matches").updateOne(
          { _id: this.matchId },
          {
            $set: {
              feedReason: "waiting_for_covered_t20",
              feedCheckedAt: new Date(),
            },
          },
        );
        return [];
      }
      this.fixtureId = String(candidate.id);
      head = await this.db.collection("matches").findOneAndUpdate(
        { _id: this.matchId },
        {
          $set: {
            fixtureId: this.fixtureId,
            fixtureOffset: head.seq,
            liveRound: (head.liveRound || (head.seq ? 1 : 0)) + 1,
            sourceStatus: "stale",
            fixtureClosed: false,
          },
        },
        { returnDocument: "after" },
      );
    }
    let fixture;
    try {
      fixture = await this.fetchFixture(this.fixtureId);
    } catch (error) {
      if (!error.retryable && error.upstreamStatus !== 400) throw error;
      const last =
        head.seq > (head.fixtureOffset || 0) && (await this.ball(head.seq));
      if (!completedChase(last)) throw error;
      await this.finishFixture(
        head,
        { sourceStatus: "finished", feedCheckedAt: new Date() },
        last,
      );
      return [];
    }
    const offset = head.fixtureOffset || 0;
    const roundId = head.liveRound || 1;
    const rows = normalizeFixture(fixture).map((b, i) => ({
      ...b,
      seq: offset + i + 1,
      roundId,
    }));
    const storedCount = head.seq - offset;
    if (!rows.length && !storedCount) {
      await this.db.collection("matches").updateOne(
        { _id: this.matchId },
        {
          $set: {
            sourceStatus: fixture.status === "Finished" ? "finished" : "stale",
            feedReason: "waiting_for_deliveries",
            feedCheckedAt: new Date(),
          },
        },
      );
      return [];
    }
    const status =
      fixture.status === "Finished" || completedChase(rows.at(-1))
        ? "finished"
        : fixture.live
          ? "live"
          : "stale";
    const fresh = {
      sourceStatus: status,
      checkedAt: new Date(),
      feedCheckedAt: new Date(),
    };
    if (rows.length < storedCount)
      throw Error("Provider history is incomplete.");
    const stored = await this.range(offset, head.seq).toArray();
    const corrections = [],
      correctedOvers = new Set(),
      correctedInnings = new Set();
    for (let i = 0; i < stored.length; i++) {
      const previous = stored[i],
        current = rows[i];
      if (!sameDelivery(previous, current))
        throw Error("Provider changed delivery order or structure.");
      const ballChanged =
        previous.striker !== current.striker ||
        previous.nonStriker !== current.nonStriker ||
        previous.bowler !== current.bowler ||
        previous.outName !== current.outName ||
        previous.batRuns !== current.batRuns ||
        previous.token !== current.token ||
        previous.totalRuns !== current.totalRuns;
      const changes = {};
      if (previous.totalRuns !== current.totalRuns)
        correctedOvers.add(current.innings + ":" + current.over);
      if (previous.scoreAfter.runs !== current.scoreAfter.runs)
        changes.scoreAfter = current.scoreAfter;
      if (previous.target !== current.target) changes.target = current.target;
      if (ballChanged) {
        for (const field of [
          "striker",
          "nonStriker",
          "bowler",
          "outName",
          "atCrease",
          "batRuns",
          "token",
          "totalRuns",
          "commentary",
          "commentarySource",
        ])
          changes[field] = current[field];
        correctedInnings.add(current.innings);
      }
      if (Object.keys(changes).length) {
        changes.providerRevision = head.revision + 1;
        corrections.push({ seq: current.seq, changes, ballChanged });
      }
    }
    if (rows.length === storedCount && !corrections.length) {
      if (status === "finished" && head.sourceStatus !== "finished") {
        await this.finishFixture(head, fresh, rows.at(-1));
        return [];
      }
      await this.db
        .collection("matches")
        .updateOne(
          { _id: this.matchId },
          { $set: fresh, $unset: { feedReason: "" } },
        );
      return [];
    }
    const added = rows
      .slice(storedCount)
      .map((b) => ({ ...b, recordedAt: new Date().toISOString() }));
    const overResults = resultByOver(rows);
    const finishedOvers = new Set(
      added
        .filter((b) => b.legal && b.scoreAfter.legalBalls % 6 === 0)
        .map((b) => b.innings + ":" + b.over),
    );
    const predictionUpdates = [];
    for (const key of new Set([...finishedOvers, ...correctedOvers])) {
      const { innings, over, runs, completed } = overResults.get(key);
      if (completed)
        predictionUpdates.push(
          this.overSettlement(
            { matchId: this.matchId, roundId, innings, over },
            runs,
            correctedOvers.has(key),
          ),
        );
    }
    const second = rows.findIndex((b) => b.innings === 2);
    if (status === "finished" || (second >= storedCount && second > 0))
      predictionUpdates.push({
        filter: {
          matchId: this.matchId,
          roundId,
          ...(status !== "finished" ? { innings: 1 } : {}),
          status: "pending",
        },
        update: { $set: { status: "void", points: 0 } },
      });
    await this.transaction(async (session) => {
      const won = await this.db.collection("matches").updateOne(
        { _id: this.matchId, seq: head.seq },
        {
          $set: {
            seq: offset + rows.length,
            ...fresh,
          },
          $unset: { feedReason: "" },
          $inc: { revision: 1 },
        },
        { session },
      );
      if (!won.modifiedCount)
        throw Error("Another poller advanced the fixture.");
      const collection = this.db.collection("balls");
      if (corrections.length)
        await collection.bulkWrite(
          corrections.map(({ seq, changes }) => ({
            updateOne: {
              filter: { matchId: this.matchId, seq },
              update: { $set: changes },
            },
          })),
          { session },
        );
      await this.persistDeliveries(
        added,
        this.generateCommentary ? added.map((ball) => this.job(ball)) : [],
        session,
        predictionUpdates,
      );
      if (this.generateCommentary) {
        const reset = [];
        for (const change of corrections)
          if (change.ballChanged) reset.push(this.job(change));
        const summaries = [];
        if (second > 0 && (second >= storedCount || correctedInnings.has(1)))
          summaries.push(rows[second - 1]);
        if (status === "finished") summaries.push(rows.at(-1));
        const jobs = this.db.collection("jobs");
        for (const b of summaries) {
          const job = this.summaryJob(b);
          if (correctedInnings.has(b.innings)) {
            reset.push(job);
            await this.db
              .collection("summaries")
              .deleteOne({ _id: this.matchId + ":" + b.seq }, { session });
          } else {
            await jobs.updateOne(
              { _id: job._id },
              { $setOnInsert: job },
              { upsert: true, session },
            );
          }
        }
        if (reset.length)
          await jobs.bulkWrite(
            reset.map((job) => ({
              replaceOne: {
                filter: { _id: job._id },
                replacement: job,
                upsert: true,
              },
            })),
            { session },
          );
      }
    });
    for (const { seq, changes } of corrections)
      onCorrection?.({ seq, changes });
    return added;
  }
}

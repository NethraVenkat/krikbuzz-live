import test from "node:test";
import assert from "node:assert/strict";
import { normalizeFixture, SportmonksStore } from "../src/sportmonks.js";
import { config } from "../src/config.js";
import { broadcasterForFixture, createMatchCalendar } from "../src/match-calendar.js";
import { wicketNotification } from "../src/wicket-alerts.js";

test("only returns the configured broadcaster for the current verified live fixture", async () => {
  const env = { KRIKBUZZ_LOCAL: "1", MONGODB_URI: "mongodb://localhost" };
  const url = "https://broadcaster.example/match/101";
  const { telecasts } = config({
    ...env,
    LIVE_TELECAST_URLS: JSON.stringify({ 101: url }),
  });
  const head = {
    seq: 16,
    fixtureId: "101",
    sourceStatus: "live",
    liveRound: 2,
    feedCheckedAt: new Date(),
  };
  const store = { head: async () => head };
  const readiness = () => SportmonksStore.prototype.readiness.call(store, telecasts);
  assert.deepEqual((await readiness()).telecast, { url, roundId: 2 });

  head.sourceStatus = "finished";
  assert.equal((await readiness()).telecast, undefined);
  head.sourceStatus = "live";
  head.fixtureId = "102";
  assert.equal((await readiness()).telecast, undefined);
  head.fixtureId = "101";
  head.feedCheckedAt = new Date(Date.now() - 61_000);
  assert.equal((await readiness()).telecast, undefined);
  assert.throws(
    () => config({ ...env, LIVE_TELECAST_URLS: '{"101":"javascript:alert(1)"}' }),
    /LIVE_TELECAST_URLS/,
  );
});

test("a confirmed completed fixture with broken history keeps its verified prefix and releases the feed", async () => {
  const head = { seq: 42, fixtureId: "70810", liveRound: 3 };
  const store = {
    matchId: "live",
    fixtureId: head.fixtureId,
    db: { collection: () => ({
      findOneAndUpdate: async () => head,
      updateOne: async () => {},
    }) },
    head: async () => head,
    fetchAndSync: async () => { throw Error("Provider history is incomplete."); },
    finishFixture: async (current, changes) => Object.assign(current, changes),
  };
  const sync = SportmonksStore.prototype.sync.bind(store);
  assert.deepEqual(await sync(undefined, undefined, async (id) => id === "70810"), []);
  assert.equal(head.fixtureClosed, true);
  assert.equal(head.sourceStatus, "stale");
  assert.equal(head.seq, 42);
  store.providerData = async () => [];
  await SportmonksStore.prototype.fetchAndSync.call(store, head);
  assert.ok(store.nextDiscovery > Date.now());
});

test("returns the official watch links and score summary separately from a stale ball feed", async () => {
  const match = broadcasterForFixture({ id: "71112" });
  const scoreSummary = {
    updatedAt: new Date().toISOString(),
    innings: [{ team: "Sri Lanka", number: 2, runs: 156, wickets: 5, overs: 13.3 }],
  };
  const store = {
    head: async () => ({
      fixtureId: "71112",
      liveRound: 6,
      seq: 733,
      sourceStatus: "stale",
      feedCheckedAt: new Date(),
    }),
  };
  const status = await SportmonksStore.prototype.readiness.call(
    store, new Map(), async () => ({ ...match, scoreSummary }),
  );
  assert.equal(status.state, "stale");
  assert.equal(status.player, undefined);
  assert.equal(status.telecast, undefined);
  assert.equal(status.broadcaster.url, "https://www.hotstar.com/in/sports");
  assert.equal(status.broadcaster.alternate.url, "https://www.willow.tv/live-cricket-stream/151668");
  assert.deepEqual(status.scoreSummary, { ...scoreSummary, roundId: 6 });
});

test("BBL broadcaster links are available before play and completed matches have no live badge", async () => {
  const fixture = { id: "70811", startsAt: "2026-12-28T08:15:00Z", league: "Big Bash League" };
  const broadcaster = broadcasterForFixture(fixture);
  assert.match(broadcaster.url, /brisbane-heat-vs-adelaide-strikers/);
  assert.match(broadcasterForFixture({ ...fixture, id: "70812" }).url, /\/matches$/);
  assert.equal(broadcasterForFixture({ ...fixture, startsAt: "2027-12-28T08:15:00Z" }), undefined);
  const store = { head: async () => ({
    seq: 12, sourceStatus: "live", checkedAt: new Date(), fixtureId: fixture.id,
  }) };
  const readiness = (finished) => SportmonksStore.prototype.readiness.call(
    store, new Map(), async () => ({ ...broadcaster, finished }),
  );
  assert.equal((await readiness(false)).telecast.url, broadcaster.url);
  assert.equal((await readiness(true)).telecast, undefined);
  assert.equal((await readiness(true)).broadcaster.url, broadcaster.url);
  const embedUrl = "https://broadcaster.example/embed/70811";
  const embeds = new Map([[fixture.id, embedUrl]]);
  const playerReadiness = (finished) => SportmonksStore.prototype.readiness.call(
    store, new Map(), async () => ({ ...broadcaster, finished }), embeds,
  );
  assert.deepEqual((await playerReadiness(false)).player, { url: embedUrl, roundId: 1 });
  assert.equal((await playerReadiness(true)).player, undefined);
});

export function fixture(count = 7) {
  const home = { id: 1, name: "Home", code: "HOM" };
  const away = { id: 2, name: "Away", code: "AWY" };
  const balls = Array.from({ length: count }, (_, i) => {
    const legalIndex = i === 0 ? 0 : i - 1;
    return {
      id: i + 1,
      scoreboard: "S1",
      ball: Math.floor(legalIndex / 6) + ((legalIndex % 6) + 1) / 10,
      team_id: 1,
      team: home,
      batsman_id: 11,
      bowler_id: 21,
      batsman_two_on_creeze_id: 12,
      batsman: { fullname: "Home Batter" },
      bowler: { fullname: "Away Bowler" },
      score: {
        runs: i === 0 ? 1 : i === 2 ? 4 : 0,
        ball: i !== 0,
        is_wicket: false,
      },
    };
  });
  return {
    id: 42,
    type: "T20",
    status: "Live",
    localteam: home,
    visitorteam: away,
    balls,
    runs: [{ inning: 1, score: count >= 3 ? 5 : 1, wickets: 0 }],
  };
}
test("normalizes repeated delivery labels, extras and legal balls", () => {
  const rows = normalizeFixture(fixture());
  assert.equal(rows.length, 7);
  assert.equal(rows[0].label, "0.1");
  assert.equal(rows[1].label, "0.1");
  assert.equal(rows[0].token, "Wd");
  assert.deepEqual(rows.at(-1).scoreAfter, {
    runs: 5,
    wickets: 0,
    legalBalls: 6,
  });
  assert.equal(rows.at(-1).source, "sportmonks");
});
test("rejects incomplete, inconsistent and unsupported provider data", () => {
  const bad = fixture();
  bad.runs[0].score = 99;
  assert.throws(() => normalizeFixture(bad), /reconciling/);
  assert.throws(() => normalizeFixture({ ...fixture(), type: "Test" }), /T20/);
  const gap = fixture();
  gap.balls.splice(2, 1);
  assert.throws(() => normalizeFixture(gap), /gap|reconciling/);
});

test("calendar reuses provider results and only opens known completed fixtures", async (t) => {
  const completed = {
    ...fixture(),
    status: "Finished",
    starting_at: new Date().toISOString(),
    runs: [{ team_id: 1, score: 95, wickets: 2, overs: 10, inning: 1 }],
  };
  const requests = t.mock.method(globalThis, "fetch", async (url) =>
    Response.json({
      data: url.pathname.endsWith("/fixtures")
        ? [completed]
        : {
            ...completed,
            batting: [
              {
                batsman: { fullname: "Opening batter" },
                score: 55,
                ball: 30,
                scoreboard: "S1",
              },
            ],
          },
    }),
  );
  const calendar = createMatchCalendar("test-secret", { warn() {} });
  const schedule = await calendar.load();
  assert.equal(schedule.fixtures[0].innings[0].runs, 95);
  assert.equal(schedule.fixtures[0].home, "Home");
  await assert.rejects(calendar.scorecard("999"), { statusCode: 404 });
  assert.equal((await calendar.scorecard("42")).batting[0].runs, 55);
  await calendar.load();
  assert.equal(requests.mock.callCount(), 2);
  assert.doesNotMatch(JSON.stringify(schedule), /test-secret/);
});

test("spoiler-free push omits the score and opens just before the dismissal", () => {
  const ball = {
    matchId: "demo",
    team: "MUM",
    seq: 18,
    label: "2.5",
    scoreAfter: { runs: 21, wickets: 2 },
  };
  assert.doesNotMatch(wicketNotification(ball, true).body, /21\/2|MUM/);
  assert.match(wicketNotification(ball, true).url, /at=17/);
  assert.match(wicketNotification(ball, false).body, /21\/2/);
});

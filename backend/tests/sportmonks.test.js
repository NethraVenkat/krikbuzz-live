import test from "node:test";
import assert from "node:assert/strict";
import { normalizeFixture } from "../src/sportmonks.js";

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

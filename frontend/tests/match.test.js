import test from "node:test";
import assert from "node:assert/strict";
import {
  ballAt,
  roundThrough,
  initialSeq,
  cycleLength,
  askAt,
  bucket,
  award,
  batters,
} from "../src/match.js";
import {
  deliveryMarks,
  explainDelivery,
  recapInnings,
} from "../src/delivery-insights.js";
test("a viewer at 14.2 gets an answer from before the wicket at 14.3", () => {
  const before = roundThrough(initialSeq),
    after = roundThrough(initialSeq + 1);
  assert.equal(before.at(-1).label, "14.2");
  assert.equal(after.at(-1).label, "14.3");
  assert.equal(after.at(-1).wicket, true);
  assert.match(askAt("Who is at the crease?", before), /Arjun Rao/);
  assert.doesNotMatch(askAt("Who is at the crease?", after), /Arjun Rao/);
});
test("recap reports the missed score change and the explanation explains a wide", () => {
  const rows = roundThrough(initialSeq + 1);
  const actual = rows.slice(-1);
  const recap = recapInnings(actual, rows.at(-2));
  assert.deepEqual(recap[0].before, rows.at(-2).scoreAfter);
  assert.deepEqual(recap[0].after, rows.at(-1).scoreAfter);
  assert.deepEqual(deliveryMarks(actual)[0].tags, ["Wicket"]);
  const wide = rows.find((ball) => ball.token === "Wd");
  assert.match(explainDelivery(wide).join(" "), /wide adds 1.*does not count/i);
});
test("team and batter totals reconcile for every delivery", () => {
  const balls = roundThrough(cycleLength);
  for (const innings of [1, 2]) {
    const rows = balls.filter((x) => x.innings === innings);
    let runs = 0,
      w = 0,
      legal = 0;
    for (const b of rows) {
      runs += b.totalRuns;
      w += Number(b.wicket);
      legal += Number(b.legal);
      assert.deepEqual(b.scoreAfter, { runs, wickets: w, legalBalls: legal });
    }
    assert.equal(
      batters(rows).reduce((n, p) => n + p.runs, 0),
      runs - rows.filter((b) => !b.legal).length,
    );
  }
});
test("cursor increases across round rollover and replay is ordered", () => {
  assert.equal(ballAt(cycleLength + 1).roundId, 2);
  assert.equal(ballAt(cycleLength + 1).seq, cycleLength + 1);
  assert.deepEqual(
    roundThrough(initialSeq + 3)
      .slice(-3)
      .map((x) => x.seq),
    [initialSeq + 1, initialSeq + 2, initialSeq + 3],
  );
});
test("prediction boundaries and all nine point awards", () => {
  assert.deepEqual([5, 6, 10, 11].map(bucket), ["0-5", "6-10", "6-10", "11+"]);
  const x = ["0-5", "6-10", "11+"];
  assert.deepEqual(
    x.map((a) => x.map((b) => award(a, b))),
    [
      [10, 3, 0],
      [3, 10, 3],
      [0, 3, 10],
    ],
  );
});
test("unsupported questions receive an explicit refusal", () => {
  assert.match(
    askAt("What is the wind speed?", roundThrough(initialSeq)),
    /outside those records/,
  );
});

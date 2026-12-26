import { overs } from "./match.js";

export const scoreText = ({ runs, wickets, legalBalls }) =>
  `${runs}/${wickets} · ${overs(legalBalls)} ov`;

export function deliveryMarks(rows) {
  return rows.flatMap((ball, i) => {
    const tags = [];
    const previous = rows[i - 1];
    if (
      previous &&
      (ball.innings !== previous.innings || ball.roundId !== previous.roundId)
    )
      tags.push("Innings begins");
    if (ball.wicket) tags.push("Wicket");
    if (ball.batRuns === 4) tags.push("Four");
    if (ball.batRuns === 6) tags.push("Six");
    return tags.length ? [{ ball, tags }] : [];
  });
}

export function recapInnings(rows, before) {
  const groups = [];
  for (const ball of rows) {
    const key = `${ball.roundId}:${ball.innings}`;
    if (groups.at(-1)?.key !== key) {
      const earlier =
        before?.roundId === ball.roundId && before.innings === ball.innings
          ? before.scoreAfter
          : {
              runs: ball.scoreAfter.runs - ball.totalRuns,
              wickets: ball.scoreAfter.wickets - Number(ball.wicket),
              legalBalls: ball.scoreAfter.legalBalls - Number(ball.legal),
            };
      groups.push({
        key,
        team: ball.teamName || ball.team,
        innings: ball.innings,
        before: earlier,
        after: ball.scoreAfter,
      });
    }
    groups.at(-1).after = ball.scoreAfter;
  }
  return groups;
}

export function explainDelivery(ball, previous) {
  const description = [];
  if (ball.wicket)
    description.push(
      ball.outName
        ? `${ball.outName} was dismissed. The wicket counts against the batting side.`
        : "The batting side lost a wicket.",
    );
  if (ball.token === "Wd" || ball.token === "Nb") {
    description.push(
      `${ball.token === "Wd" ? "A wide" : "A no-ball"} adds ${ball.totalRuns} to the team total. The delivery does not count toward the over.`,
    );
  } else if (!ball.legal) {
    description.push("This delivery did not count toward the over.");
  } else {
    if (ball.totalRuns === 0 && !ball.wicket)
      description.push("A dot ball adds no runs and uses one legal delivery.");
    else if (ball.batRuns === 4 || ball.batRuns === 6)
      description.push(
        `${ball.batRuns === 4 ? "Four" : "Six"} runs were credited to the batter.`,
      );
    else if (ball.totalRuns)
      description.push(
        `${ball.totalRuns} ${ball.totalRuns === 1 ? "run was" : "runs were"} added to the team total.`,
      );
    if (ball.token === "Ex")
      description.push(
        "Byes and leg byes count toward the team total. The batter receives no credit for those extras.",
      );
    if (ball.scoreAfter.legalBalls % 6 === 0)
      description.push("This was the sixth legal ball of the over.");
  }
  if (ball.target > 0) {
    const afterRuns = Math.max(0, ball.target - ball.scoreAfter.runs);
    const afterBalls = Math.max(0, 120 - ball.scoreAfter.legalBalls);
    if (!afterRuns) description.push("The batting side reached its target.");
    else if (!afterBalls || ball.scoreAfter.wickets >= 10)
      description.push(
        `The innings ended ${afterRuns} ${afterRuns === 1 ? "run" : "runs"} short of the target.`,
      );
    else {
      const rate = (afterRuns * 6) / afterBalls;
      const before =
        previous?.roundId === ball.roundId && previous.innings === ball.innings
          ? previous.scoreAfter
          : null;
      const beforeRate =
        before && before.legalBalls < 120
          ? ((ball.target - before.runs) * 6) / (120 - before.legalBalls)
          : null;
      description.push(
        `The chase needs ${afterRuns} runs from ${afterBalls} balls. Required run rate ${
          beforeRate === null
            ? rate.toFixed(2)
            : beforeRate.toFixed(2) + " → " + rate.toFixed(2)
        }.`,
      );
    }
  }
  return description;
}

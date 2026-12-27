export const TICK = 2500;
export const clubs = {
  MUM: {
    city: "Mumbai",
    name: "Mavericks",
    players: [
      "Kabir Shah",
      "Dev Malhotra",
      "Arjun Rao",
      "Aryan Das",
      "Rohan Sen",
      "Vikram Joshi",
      "Samar Mehta",
      "Aman Iyer",
      "Jai Desai",
      "Neel Sethi",
      "Om Patel",
    ],
  },
  BLR: {
    city: "Bengaluru",
    name: "Blaze",
    players: [
      "Vivek Shah",
      "Anil Nair",
      "Kiran Sood",
      "Rahul Dev",
      "Neil Ray",
      "Yash Pal",
      "Avi Dhar",
      "Nikhil Roy",
      "Ravi Kumar",
      "Adil Khan",
      "Rishi Shah",
    ],
  },
};
export const overs = (n) => Math.floor(n / 6) + "." + (n % 6);
export const short = (name) => (name ? name.split(" ").at(-1) : "—");
export const bucket = (runs) =>
  runs <= 5 ? "0-5" : runs <= 10 ? "6-10" : "11+";
export const buckets = ["0-5", "6-10", "11+"];
export const award = (pick, actual) =>
  [10, 3, 0][Math.abs(buckets.indexOf(pick) - buckets.indexOf(actual))];
const scripted = [
  1, 0, 4, 1, 0, 2, 1, 1, 0, 4, 1, 0, 2, 1, 1, 0, 6, 1, 0, 1, 2, 0, 1, 4,
];

function makeInnings(innings, target) {
  const team = innings === 1 ? "BLR" : "MUM";
  const rival = team === "MUM" ? "BLR" : "MUM";
  let legal = 0,
    runs = 0,
    wickets = 0,
    strike = 0,
    other = 1,
    next = 2;
  const balls = [];
  while (legal < 120 && wickets < 10 && (!target || runs < target)) {
    const index = balls.length;
    const wide = index === 33 || index === 72;
    const w =
      !wide &&
      (innings === 1 ? [18, 51, 71, 102, 116] : [29, 58, 86, 111]).includes(
        legal,
      );
    let r = wide
      ? 1
      : w
        ? 0
        : scripted[(legal + innings * 3) % scripted.length];
    if (innings === 2 && legal === 84) r = 1;
    if (innings === 2 && legal === 85) r = 4;
    const over = Math.floor(legal / 6) + 1;
    const label = Math.floor(legal / 6) + "." + ((legal % 6) + 1);
    const striker = clubs[team].players[strike],
      nonStriker = clubs[team].players[other];
    const bowler = clubs[rival].players[6 + ((over - 1) % 5)];
    const token = wide ? "Wd" : w ? "W" : String(r);
    if (!wide) legal++;
    runs += r;
    if (w) {
      wickets++;
      strike = next++;
    }
    if (!wide && r % 2) [strike, other] = [other, strike];
    if (!wide && legal % 6 === 0) [strike, other] = [other, strike];
    const commentary = wide
      ? "Wide delivery. An extra for " + clubs[team].city + "."
      : w
        ? short(bowler) +
          " bowls " +
          short(striker) +
          ". A wicket for " +
          clubs[rival].city +
          "."
        : r === 4
          ? "Four for " + short(striker) + "! The ball reaches the boundary."
          : r === 6
            ? short(striker) + " clears the boundary for six."
            : r === 0
              ? short(bowler) + " keeps " + short(striker) + " scoreless."
              : short(striker) +
                (r === 1 ? " takes a single." : " collects two runs.");
    balls.push({
      innings,
      team,
      over,
      label,
      token,
      target,
      striker,
      nonStriker,
      bowler,
      legal: !wide,
      batRuns: wide ? 0 : r,
      totalRuns: r,
      wicket: w,
      commentary,
      scoreAfter: { runs, wickets, legalBalls: legal },
      atCrease: [clubs[team].players[strike], clubs[team].players[other]],
    });
  }
  return balls;
}
const first = makeInnings(1, 0);
const cycle = [...first, ...makeInnings(2, first.at(-1).scoreAfter.runs + 1)];
export const cycleLength = cycle.length;
export const initialSeq =
  cycle.findIndex((b) => b.innings === 2 && b.label === "14.2") + 1;
export function ballAt(seq) {
  if (!Number.isSafeInteger(seq) || seq < 1) return null;
  return {
    ...cycle[(seq - 1) % cycle.length],
    seq,
    roundId: Math.floor((seq - 1) / cycle.length) + 1,
  };
}
export function roundThrough(seq) {
  const start = seq - ((seq - 1) % cycle.length);
  return Array.from({ length: seq - start + 1 }, (_, i) => ballAt(start + i));
}
export function batters(balls) {
  const result = new Map();
  for (const b of balls) {
    for (const name of [b.striker, b.nonStriker])
      if (name && !result.has(name))
        result.set(name, {
          name,
          runs: 0,
          balls: 0,
          fours: 0,
          sixes: 0,
          out: false,
        });
    const p = result.get(b.striker);
    if (!p) continue;
    p.runs += b.batRuns;
    p.balls += Number(b.legal);
    p.fours += Number(b.batRuns === 4);
    p.sixes += Number(b.batRuns === 6);
    if (b.wicket) {
      const dismissed = result.get(b.outName || b.striker);
      if (dismissed) dismissed.out = true;
    }
  }
  return [...result.values()];
}
export function bowlingFigures(balls) {
  const bowlers = new Map();
  const oversByBowler = new Map();
  for (const ball of balls) {
    const stats = bowlers.get(ball.bowler) ?? {
      legal: 0,
      runs: 0,
      wickets: 0,
      maidens: 0,
    };
    const key = ball.bowler + ":" + ball.over;
    const over = oversByBowler.get(key) ?? { legal: 0, runs: 0 };
    const runs = ball.token === "Ex" ? 0 : ball.totalRuns;
    stats.legal += Number(ball.legal);
    stats.runs += runs;
    stats.wickets += Number(ball.wicket);
    over.legal += Number(ball.legal);
    over.runs += runs;
    if (ball.legal && over.legal === 6 && over.runs === 0) stats.maidens++;
    bowlers.set(ball.bowler, stats);
    oversByBowler.set(key, over);
  }
  return bowlers;
}
export function askAt(question, balls) {
  const b = balls.at(-1);
  if (!b) return "No deliveries are available yet.";
  const rows = balls.filter(
    (x) => x.innings === b.innings && x.roundId === b.roundId,
  );
  const q = question.toLowerCase();
  if (/top scorer|most runs|leading scorer/.test(q)) {
    const stats = batters(rows),
      top = Math.max(...stats.map((x) => x.runs));
    return (
      stats
        .filter((x) => x.runs === top)
        .map((x) => x.name)
        .join(" and ") +
      " — " +
      top +
      " runs this innings."
    );
  }
  if (/batting|crease|strike/.test(q)) {
    const battersAtCrease = b.atCrease.filter(Boolean);
    if (!battersAtCrease.length)
      return "The saved delivery does not identify the batters at the crease.";
    return battersAtCrease.join(" and ") +
      (battersAtCrease.length === 1 ? " is" : " are") + " at the crease.";
  }
  if (/extras/.test(q)) {
    const extras = rows.reduce((sum, ball) => sum + ball.totalRuns - ball.batRuns, 0);
    return extras + (extras === 1 ? " extra run" : " extra runs") + " this innings.";
  }
  if (/need|chase|target/.test(q))
    return b.target
      ? (b.teamName || clubs[b.team]?.city || b.team) +
          " need " +
          Math.max(0, b.target - b.scoreAfter.runs) +
          " from " +
          (120 - b.scoreAfter.legalBalls) +
          " balls."
      : "The target will be set at the end of the first innings.";
  if (/last over/.test(q)) {
    const n = Math.floor(b.scoreAfter.legalBalls / 6);
    return n
      ? "Over " +
          n +
          " produced " +
          rows
            .filter((x) => x.over === n)
            .reduce((s, x) => s + x.totalRuns, 0) +
          " runs."
      : "No over has been completed yet.";
  }
  if (/last ball|this ball|last delivery/.test(q)) return b.commentary;
  return "The recorded deliveries can answer questions about batters, the chase, the top scorer and the last over. This question is outside those records.";
}
export function read(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}
export function save(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* Storage may be disabled. */
  }
}

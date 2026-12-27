import { fail } from "./store.js";

const DAY = 86400000;
const CALENDAR_TTL = 180000;
const INCLUDES = "localteam,visitorteam,league,venue,runs";
const date = (ms) => new Date(ms).toISOString().slice(0, 10);
const name = (person) => person?.fullname || person?.name;

const bblWatch = "https://www.fancode.com/cricket/tour/big-bash-league-2026-27-20064295";
const bblMatches = {
  "70810": "sydney-thunder-vs-melbourne-renegades-4251280",
  "70811": "brisbane-heat-vs-adelaide-strikers-4251281",
};

export function broadcasterForFixture(fixture, overrides) {
  const url = overrides?.get(fixture.id);
  if (url) return { url, label: "Official broadcaster" };
  if (fixture.id === "71112")
    return {
      url: "https://www.hotstar.com/in/sports",
      label: "JioHotstar (India)",
      alternate: {
        url: "https://www.willow.tv/live-cricket-stream/151668",
        label: "Willow TV (US & Canada)",
      },
    };
  if (fixture.league !== "Big Bash League" ||
      fixture.startsAt < "2026-12-12" || fixture.startsAt >= "2027-01-27")
    return undefined;
  const match = bblMatches[fixture.id];
  return {
    url: match ? `${bblWatch}/matches/${match}/live-match-info` : `${bblWatch}/matches`,
    label: "FanCode (India)",
  };
}

function summarize(fixture) {
  return {
    id: String(fixture.id),
    home: fixture.localteam?.name || "Home team",
    away: fixture.visitorteam?.name || "Away team",
    league: fixture.league?.name || "Cricket",
    venue: fixture.venue?.name || "",
    startsAt: fixture.starting_at,
    format: fixture.type,
    status: fixture.status,
    summary: fixture.note || "",
    innings: Array.isArray(fixture.runs)
      ? fixture.runs.map((run) => ({
          team:
            (run.team_id === fixture.localteam?.id
              ? fixture.localteam?.name
              : run.team_id === fixture.visitorteam?.id
                ? fixture.visitorteam?.name
                : null) || "Batting team",
          number: run.inning,
          runs: run.score,
          wickets: run.wickets,
          overs: run.overs,
        }))
      : [],
  };
}

export function createMatchCalendar(token, log) {
  let cached,
    pending,
    refreshAt = 0;
  const scorecards = new Map();

  async function request(path, params) {
    const url = new URL(path, "https://cricket.sportmonks.com/api/v2.0/");
    for (const [key, value] of Object.entries(params))
      url.searchParams.set(key, value);
    url.searchParams.set("api_token", token);
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(8000),
        redirect: "error",
      });
      if (!response.ok)
        throw fail(503, "The provider calendar is temporarily unavailable.");
      return await response.json();
    } catch (error) {
      log.warn(
        { status: error.statusCode || "network" },
        "Sportmonks calendar request failed",
      );
      throw fail(503, "The provider calendar is temporarily unavailable.");
    }
  }

  async function load() {
    const now = Date.now();
    if (!token) return { status: "unconfigured", fixtures: [] };
    if (pending) return pending;
    if (now < refreshAt) return cached;
    pending = (async () => {
      const rows = [];
      const params = {
        include: INCLUDES,
        "filter[starts_between]":
          date(now - 7 * DAY) + "," + date(now + 14 * DAY),
        sort: "starting_at",
      };
      for (let page = 1; page <= 3; page++) {
        const result = await request("fixtures", { ...params, page });
        if (!Array.isArray(result.data))
          throw fail(503, "The provider calendar is temporarily unavailable.");
        rows.push(...result.data);
        if (
          !result.meta?.pagination?.links?.next &&
          !(result.meta?.pagination?.total_pages > page)
        )
          break;
      }
      const fixtures = [
        ...new Map(
          rows
            .filter(
              (f) =>
                /^T20I?$/i.test(f.type || "") &&
                Number.isSafeInteger(f.id) &&
                Number.isFinite(Date.parse(f.starting_at)),
            )
            .map((f) => [f.id, summarize(f)]),
        ).values(),
      ];
      refreshAt = Date.now() + CALENDAR_TTL;
      cached = {
        status: "available",
        updatedAt: new Date().toISOString(),
        fixtures,
      };
      return cached;
    })()
      .catch(() => {
        refreshAt = Date.now() + 30000;
        cached = cached
          ? { ...cached, status: "stale" }
          : { status: "unavailable", fixtures: [] };
        return cached;
      })
      .finally(() => {
        pending = null;
      });
    return pending;
  }

  async function scorecard(id) {
    const calendar = await load();
    const fixture = calendar.fixtures.find(
      (item) => item.id === id && item.status === "Finished",
    );
    if (!fixture) throw fail(404, "This completed scorecard is unavailable.");
    if (!scorecards.has(id)) {
      if (scorecards.size >= 50)
        scorecards.delete(scorecards.keys().next().value);
      const result = request("fixtures/" + id, {
        include: INCLUDES + ",batting.batsman,bowling.bowler",
      })
        .then(({ data }) => {
          if (String(data?.id) !== id || data.status !== "Finished")
            throw fail(503, "This completed scorecard is unavailable.");
          return {
            ...summarize(data),
            batting: (data.batting || [])
              .map((b) => ({
                name: name(b.batsman),
                inning: b.scoreboard,
                runs: b.score,
                balls: b.ball,
              }))
              .filter((b) => b.name && Number.isFinite(b.runs)),
            bowling: (data.bowling || [])
              .map((b) => ({
                name: name(b.bowler),
                inning: b.scoreboard,
                overs: b.overs,
                runs: b.runs,
                wickets: b.wickets,
              }))
              .filter((b) => b.name && Number.isFinite(b.wickets)),
          };
        })
        .catch((error) => {
          scorecards.delete(id);
          throw error;
        });
      scorecards.set(id, result);
    }
    return scorecards.get(id);
  }

  return { load, scorecard };
}

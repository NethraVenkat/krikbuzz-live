import React, { useEffect, useState } from "react";
import {
  Bookmark,
  CalendarDays,
  ChevronRight,
  Clock,
  Search,
  Target,
  Trophy,
  Zap,
} from "lucide-react";
import { ArchiveScorecard, calendarFile } from "./FanFeatures.jsx";
import { buckets, read, save } from "./match.js";
import { api, apiMode } from "./transport.js";

const mumbai = "Mumbai Mavericks";
const bengaluru = "Bengaluru Blaze";
const chennai = "Chennai Super Kings";
const delhi = "Delhi Capitals";
const kolkata = "Kolkata Knight Riders";
const rajasthan = "Rajasthan Royals";
const royal = "Royal Challengers Bengaluru";
const schedule = [
  ["01-28", "19:30", mumbai, bengaluru],
  ["01-31", "19:30", mumbai, chennai],
  ["02-02", "15:30", delhi, bengaluru],
  [
    "01-26",
    "19:30",
    mumbai,
    bengaluru,
    [175, 6, "20.0"],
    [159, 7, "20.0"],
    "Mumbai Mavericks won by 16 runs",
  ],
  [
    "01-23",
    "19:30",
    bengaluru,
    kolkata,
    [168, 8, "20.0"],
    [162, 9, "20.0"],
    "Bengaluru Blaze won by 6 runs",
  ],
  [
    "01-20",
    "19:30",
    mumbai,
    rajasthan,
    [184, 5, "20.0"],
    [180, 7, "20.0"],
    "Mumbai Mavericks won by 4 runs",
  ],
  [
    "01-18",
    "15:30",
    royal,
    bengaluru,
    [170, 6, "20.0"],
    [171, 4, "19.2"],
    "Bengaluru Blaze won by 6 wickets",
  ],
  [
    "01-15",
    "19:30",
    chennai,
    mumbai,
    [162, 8, "20.0"],
    [166, 5, "19.4"],
    "Mumbai Mavericks won by 5 wickets",
  ],
].map(([date, time, home, away, homeScore, awayScore, summary]) => ({
  id: "sim-" + date,
  simulation: true,
  startsAt: "2025-" + date + "T" + time + ":00+05:30",
  home,
  away,
  league: "League Stage",
  format: "T20",
  status: summary ? "Finished" : "Upcoming",
  summary,
  innings: summary
    ? [
        [home, homeScore],
        [away, awayScore],
      ].map(([team, [runs, wickets, overs]]) => ({
        team,
        runs,
        wickets,
        overs,
      }))
    : [],
}));
// Crop the team artwork from the supplied 1586 × 992 reference.
const crests = {
  [mumbai]: [240, 290, 48],
  [bengaluru]: [547, 290, 48],
  [chennai]: [545, 359, 48],
  [delhi]: [245, 429, 48],
  [kolkata]: [239, 663, 32],
  [rajasthan]: [240, 748, 36],
  [royal]: [239, 793, 35],
};
const india = { timeZone: "Asia/Kolkata" };
const weekdayFormat = new Intl.DateTimeFormat("en-GB", {
  ...india,
  weekday: "short",
});
const dateFormat = new Intl.DateTimeFormat("en-GB", {
  ...india,
  day: "numeric",
  month: "short",
});
const timeFormat = new Intl.DateTimeFormat("en-US", {
  ...india,
  hour: "numeric",
  minute: "2-digit",
});
const dateLabel = (fixture) => {
  const date = new Date(fixture.startsAt);
  return weekdayFormat.format(date) + ", " + dateFormat.format(date);
};
const timeLabel = (fixture) =>
  timeFormat.format(new Date(fixture.startsAt)) + " IST";
const done = (fixture) => fixture.status === "Finished";
const inPlay = (fixture) =>
  ["1st Innings", "Innings Break", "2nd Innings"].includes(fixture.status);
const competitionLabel = (fixture) =>
  [fixture.format, fixture.league].filter(Boolean).join(" • ");
const savedKey = "krikbuzz.saved-fixtures";

function Badge({ children, simulation = false }) {
  return (
    <span className="fixture-badge">
      {simulation && <Zap size={14} aria-hidden="true" />}
      {children}
    </span>
  );
}

function Team({ name, score }) {
  const crest = crests[name];
  const initials = name.split(/\s+/).slice(0, 3).map((part) => part[0]).join("");
  return (
    <div className="fixture-team">
      {crest ? (
        <span
          className="fixture-crest reference-crest"
          aria-hidden="true"
          style={{
            "--crest-x": crest[0],
            "--crest-y": crest[1],
            "--crest-size": crest[2],
          }}
        />
      ) : (
        <span className="fixture-crest fallback-crest" aria-hidden="true">
          {initials}
        </span>
      )}
      <strong>{name}</strong>
      {score && (
        <span className="fixture-score">
          <b>
            {score.runs}/{score.wickets}
          </b>
          {score.overs != null && <> ({Number(score.overs).toFixed(1)} ov)</>}
        </span>
      )}
    </div>
  );
}

function MatchRow({
  fixture,
  expanded,
  toggle,
  details,
  error,
  saved,
  toggleSave,
}) {
  const complete = done(fixture);
  const match = fixture.home + " vs " + fixture.away;
  return (
    <article className="schedule-match">
      <div className={"schedule-row " + (complete ? "completed" : "upcoming")}>
        <time className="fixture-date" dateTime={fixture.startsAt}>
          <b>{dateLabel(fixture)}</b>
          <span>{timeLabel(fixture)}</span>
        </time>
        <div className="fixture-teams">
          <Team
            name={fixture.home}
            score={
              complete &&
              fixture.innings.find((item) => item.team === fixture.home)
            }
          />
          {!complete && <span className="fixture-versus">vs</span>}
          <Team
            name={fixture.away}
            score={
              complete &&
              fixture.innings.find((item) => item.team === fixture.away)
            }
          />
        </div>
        <div className="fixture-result">
          {complete ? (
            <>
              <Badge>Completed</Badge>
              {fixture.summary && <span>{fixture.summary}</span>}
            </>
          ) : (
            <>
              {inPlay(fixture) ? (
                <Badge>In progress</Badge>
              ) : fixture.id === schedule[0].id && (
                <Badge simulation>Simulation</Badge>
              )}
              <span>{competitionLabel(fixture)}</span>
            </>
          )}
        </div>
        <button
          type="button"
          className="fixture-expand"
          aria-label={(complete ? "Scorecard for " : "Details for ") + match}
          aria-expanded={expanded}
          onClick={toggle}
        >
          <ChevronRight size={20} aria-hidden="true" />
        </button>
      </div>
      {expanded && (
        <div className="fixture-details">
          {complete || inPlay(fixture) ? (
            <ArchiveScorecard fixture={details || fixture} />
          ) : (
            <p>
              {[
                fixture.venue,
                competitionLabel(fixture),
                dateLabel(fixture),
                timeLabel(fixture),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
          {error && <p role="status">{error}</p>}
          <div className="fan-buttons">
            {fixture.broadcaster && <FixtureBroadcaster broadcaster={fixture.broadcaster} />}
            <button
              type="button"
              className="fan-action"
              aria-pressed={saved}
              onClick={toggleSave}
            >
              <Bookmark size={15} />{" "}
              {saved ? "Remove saved match" : "Save match"}
            </button>
            {!complete && !inPlay(fixture) && (
              <a
                className="fan-action"
                href={calendarFile(fixture)}
                download="krikbuzz-fixture.ics"
              >
                <CalendarDays size={15} /> Add to calendar
              </a>
            )}
            {fixture.id === schedule[0].id && (
              <a className="fan-action" href="/?match=demo">
                Open simulated match centre
              </a>
            )}
          </div>
        </div>
      )}
    </article>
  );
}

function FixtureBroadcaster({ broadcaster }) {
  return (
    <a className="telecast-link" href={broadcaster.url} target="_blank" rel="noopener noreferrer">
      Open {broadcaster.label}
    </a>
  );
}

function FixturePreview({ fixture }) {
  const pickKey = "krikbuzz.fixture-pick." + fixture.id;
  const [choice, setChoice] = useState(() =>
    read(pickKey, fixture.simulation ? "11+" : ""),
  );
  return (
    <>
      <section className={"fixture-feature" + (fixture.simulation ? " fixture-feature-simulation" : "")}>
        <div className="fixture-feature-body">
          <div className="fixture-feature-label">
            {fixture.simulation && <Badge simulation>Simulation</Badge>}
            <b>Next match</b>
          </div>
          <h2>
            {fixture.home} <small>vs</small> {fixture.away}
          </h2>
          <div className="fixture-feature-meta">
            <span>
              <CalendarDays size={17} /> {dateLabel(fixture)}
            </span>
            <span>
              <Clock size={17} /> {timeLabel(fixture)}
            </span>
            <span>
              <Trophy size={17} /> {competitionLabel(fixture)}
            </span>
          </div>
          {fixture.broadcaster && (
            <div className="broadcast-telecast"><FixtureBroadcaster broadcaster={fixture.broadcaster} /></div>
          )}
        </div>
      </section>
      <section className="card fixture-prediction">
        <h2>
          <Target size={25} /> Match prediction
        </h2>
        <p>
          How many runs will <strong>{fixture.home}</strong> score?
        </p>
        <div
          className="fixture-picks"
          role="group"
          aria-label="First-over prediction"
        >
          {buckets.map((bucket) => (
            <button
              key={bucket}
              type="button"
              aria-pressed={choice === bucket}
              onClick={() => {
                setChoice(bucket);
                save(pickKey, bucket);
              }}
            >
              {bucket.replace("-", "–")}
            </button>
          ))}
        </div>
      </section>
    </>
  );
}

export default function FixturesPage({ liveMatch }) {
  const [source, setSource] = useState(() =>
    apiMode && new URLSearchParams(location.search).get("schedule") === "real"
      ? "real"
      : "simulation",
  );
  const simulation = source === "simulation";
  const [calendar, setCalendar] = useState(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [filter, setFilter] = useState("All matches");
  const [competition, setCompetition] = useState("");
  const [query, setQuery] = useState("");
  const [opened, setOpened] = useState("");
  const [detail, setDetail] = useState(null);
  const [detailError, setDetailError] = useState("");
  const [saved, setSaved] = useState(() => {
    const existing = read(savedKey, []);
    return read("krikbuzz.sim-fixtures-initialized", false)
      ? existing
      : [...new Set([...existing, schedule[0].id, schedule[4].id])];
  });
  useEffect(() => {
    save(savedKey, saved);
    save("krikbuzz.sim-fixtures-initialized", true);
  }, [saved]);
  useEffect(() => {
    if (simulation) return;
    const request = new AbortController();
    api("match-calendar", { signal: request.signal })
      .then((result) => {
        if (request.signal.aborted) return;
        setCalendar(result);
        setError("");
      })
      .catch((e) => {
        if (!request.signal.aborted) setError(e.message);
      });
    return () => request.abort();
  }, [simulation, retry]);
  const fixtures = (simulation ? schedule : calendar?.fixtures || []).filter(
    (fixture) => Number.isFinite(Date.parse(fixture.startsAt)),
  );
  const upcoming = fixtures
    .filter(
      (fixture) =>
        !done(fixture) &&
        !inPlay(fixture) &&
        (simulation || Date.parse(fixture.startsAt) > Date.now()),
    )
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  const completed = fixtures
    .filter(done)
    .sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt));
  const savedFixtures = fixtures.filter((fixture) =>
    saved.includes(fixture.id),
  );
  const openedFixture = completed.find((fixture) => fixture.id === opened);
  useEffect(() => {
    if (simulation || !openedFixture) return;
    const request = new AbortController();
    api("match-calendar/" + encodeURIComponent(opened) + "/scorecard", {
      signal: request.signal,
    })
      .then((result) => {
        if (!request.signal.aborted) setDetail(result);
      })
      .catch((e) => {
        if (!request.signal.aborted) setDetailError(e.message);
      });
    return () => request.abort();
  }, [simulation, openedFixture?.id]);
  const filters = [
    "All matches",
    ...(simulation ? [mumbai, bengaluru] : []),
    "Completed",
    "Upcoming",
  ];
  const competitions = [...new Set(fixtures.map((fixture) => fixture.league))]
    .filter(Boolean)
    .sort();
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  function matches(fixture) {
    const text = [
      fixture.home,
      fixture.away,
      fixture.league,
      fixture.venue,
      fixture.format,
    ]
      .join(" ")
      .toLowerCase();
    return (
      (!competition || fixture.league === competition) &&
      terms.every((term) => text.includes(term)) &&
      (filter === "All matches" ||
        (filter === "Saved matches" && saved.includes(fixture.id)) ||
        (filter === "Upcoming" && !done(fixture) && !inPlay(fixture)) ||
        (filter === "Completed" && done(fixture)) ||
        filter === fixture.home ||
        filter === fixture.away)
    );
  }
  const groups = [
    ["In progress", fixtures.filter((fixture) => inPlay(fixture) && matches(fixture))],
    ["Upcoming", upcoming.filter(matches)],
    ["Completed", completed.filter(matches)],
  ];
  const exportFile = calendarFile(upcoming.filter(matches));
  const next = upcoming[0];
  function switchSource(value) {
    setSource(value);
    setFilter("All matches");
    setCompetition("");
    setOpened("");
    setDetail(null);
    setDetailError("");
    const url = new URL(location.href);
    if (value === "real") url.searchParams.set("schedule", "real");
    else url.searchParams.delete("schedule");
    history.replaceState(null, "", url);
  }
  function toggleSave(id) {
    setSaved((current) =>
      current.includes(id)
        ? current.filter((savedId) => savedId !== id)
        : [...current, id],
    );
  }
  const selectSaved = () =>
    setFilter((current) =>
      current === "Saved matches" ? "All matches" : "Saved matches",
    );
  const calendarUnavailable =
    !simulation &&
    (error || ["unavailable", "unconfigured"].includes(calendar?.status));
  return (
    <section className="fixtures-dashboard" aria-labelledby="fixtures-title">
      <div className="fixtures-titlebar">
        <div className="pagetitle">
          <h1 id="fixtures-title">Fixtures</h1>
          <label className="fixture-source">
            <Zap size={17} aria-hidden="true" />
            {apiMode ? (
              <select
                aria-label="Fixture source"
                value={source}
                onChange={(e) => switchSource(e.target.value)}
              >
                <option value="simulation">Simulation</option>
                <option value="real">Real fixtures</option>
              </select>
            ) : (
              <b>Simulation</b>
            )}
          </label>
        </div>
        <div className="fixtures-actions">
          <label className="fixture-search">
            <Search size={20} aria-hidden="true" />
            <input
              type="search"
              aria-label="Search fixtures"
              placeholder="Search teams, matches or competitions"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="fixture-command"
            aria-pressed={filter === "Saved matches"}
            onClick={selectSaved}
          >
            <Bookmark size={20} /> Saved matches
          </button>
          {exportFile ? (
            <a
              className="fixture-command"
              href={exportFile}
              download="krikbuzz-calendar.ics"
            >
              <CalendarDays size={20} /> Export calendar
            </a>
          ) : (
            <button className="fixture-command" disabled>
              <CalendarDays size={20} /> Export calendar
            </button>
          )}
        </div>
      </div>
      {!simulation && liveMatch?.seq > 0 && (
        <div className="notice">
          <a href="/?match=live">Open {liveMatch.status === "live" ? "live" : "real"} scorecard for {liveMatch.name}</a>
        </div>
      )}
      <div className="fixtures-grid">
        <div className="fixture-list-column">
          <div className="card schedule-filter">
            <div
              className="schedule-tabs"
              role="group"
              aria-label="Filter fixtures"
            >
              {filters.map((item) => (
                <button
                  key={item}
                  type="button"
                  aria-pressed={filter === item}
                  onClick={() => setFilter(item)}
                >
                  {item}
                </button>
              ))}
            </div>
            <label className="fixture-competition">
              <Trophy size={17} aria-hidden="true" />
              <select
                aria-label="Competition"
                value={competition}
                onChange={(e) => setCompetition(e.target.value)}
              >
                <option value="">All competitions</option>
                {competitions.map((item) => (
                  <option key={item}>{item}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="card schedule-card">
            {calendarUnavailable ? (
              <div className="fixture-feedback" role="status">
                <p>
                  {error ||
                    (calendar.status === "unconfigured"
                      ? "The Sportmonks calendar is awaiting setup."
                      : "Sportmonks fixtures are temporarily unavailable.")}
                </p>
                <button
                  className="fan-action"
                  onClick={() => setRetry((current) => current + 1)}
                >
                  Retry calendar
                </button>
              </div>
            ) : !simulation && !calendar ? (
              <p className="fixture-feedback" role="status">
                Loading fixtures…
              </p>
            ) : (
              <>
                {!simulation && calendar.status === "stale" && (
                  <p className="fixture-feedback">
                    Showing the last available fixture list.
                  </p>
                )}
                {groups
                  .filter(([, items]) => items.length)
                  .map(([label, items]) => (
                    <section className="schedule-group" key={label}>
                      <h2>{label}</h2>
                      {items.map((fixture) => (
                        <MatchRow
                          key={fixture.id}
                          fixture={fixture}
                          expanded={opened === fixture.id}
                          details={detail?.id === fixture.id ? detail : null}
                          error={detailError}
                          saved={saved.includes(fixture.id)}
                          toggleSave={() => toggleSave(fixture.id)}
                          toggle={() => {
                            setDetail(null);
                            setDetailError("");
                            setOpened(opened === fixture.id ? "" : fixture.id);
                          }}
                        />
                      ))}
                    </section>
                  ))}
                {!groups.some(([, items]) => items.length) && (
                  <p className="fixture-feedback" role="status">
                    No fixtures match this view.
                  </p>
                )}
              </>
            )}
          </div>
        </div>
        <aside className="fixture-side">
          {next && <FixturePreview key={next.id} fixture={next} />}
          <section className="card fixture-saved">
            <div className="fixture-saved-title">
              <h2>
                <Bookmark size={24} /> Saved matches
              </h2>
              {savedFixtures.length > 0 && (
                <button onClick={selectSaved}>
                  View all ({savedFixtures.length}) <ChevronRight size={17} />
                </button>
              )}
            </div>
            {savedFixtures.slice(0, 2).map((fixture) => (
              <div className="fixture-save-row" key={fixture.id}>
                <div>
                  {fixture.simulation && <Badge simulation>Simulation</Badge>}
                  <strong>
                    {fixture.home} <small>vs</small> {fixture.away}
                  </strong>
                  <span>
                    {dateLabel(fixture)} &nbsp;•&nbsp;{" "}
                    {done(fixture) ? "Completed" : timeLabel(fixture)}
                  </span>
                </div>
                <button
                  type="button"
                  aria-label={
                    "Remove " +
                    fixture.home +
                    " vs " +
                    fixture.away +
                    " from saved matches"
                  }
                  onClick={() => toggleSave(fixture.id)}
                >
                  <Bookmark size={21} fill="currentColor" />
                </button>
              </div>
            ))}
            {!savedFixtures.length && (
              <p className="fixture-feedback">
                Open a fixture to save it here.
              </p>
            )}
          </section>
        </aside>
      </div>
    </section>
  );
}

import React, { useEffect, useMemo, useState, useRef } from "react";
import {
  Activity,
  ArrowRight,
  AudioLines,
  Bell,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Flag,
  Layers3,
  ListFilter,
  MessageCircle,
  Pause,
  Play,
  Radio,
  RadioTower,
  SkipForward,
  Sparkles,
  Target,
  Trophy,
  UserRound,
  Users,
  WifiOff,
  Zap,
  CircleHelp,
  History,
  TvMinimalPlay,
} from "lucide-react";
import {
  batters,
  bowlingFigures,
  clubs,
  overs,
  short,
  read,
  save,
  TICK,
} from "./match.js";
import {
  useFeed,
  viewedHistory,
  lookup,
  prefix,
  apiMode,
  api,
  refreshSession,
  setToken,
  selectMatch,
} from "./transport.js";
import {
  Ask,
  Auth,
  Chat,
  Dialog,
  Gate,
  Predict,
  Scorecard,
  Sync,
} from "./Panels.jsx";
import styles from "./Brand.module.css";
import { ChaseTrend, InningsHighlights } from "./MatchInsights.jsx";
import { deliveryMarks } from "./delivery-insights.js";
import {
  CatchUp,
  DeliveryExplanation,
  MatchCalendar,
  ReplayTimeline,
  WatchRoomPanel,
  WicketAlerts,
} from "./FanFeatures.jsx";
import { useWatchRoom } from "./useWatchRoom.js";
import { notifyLiveWicket } from "./wicket-alerts.js";
import SignInGate, { StartupScreen } from "./SignInGate.jsx";
import FixturesPage from "./FixturesPage.jsx";

const nav = [
  ["Match centre", Activity, "", "Match"],
  ["Fixtures", CalendarDays, "fixtures"],
  ["Replay", History, "replay"],
  ["Predictions", Target, "predictions", "Picks"],
  ["Fan chat", MessageCircle, "chat", "Chat"],
];
const pageFromLocation = () => {
  const route = new URLSearchParams(location.search).get("page") || "";
  return nav.find(([, , slug]) => slug === route)?.[0] ?? nav[0][0];
};
function pageUrl(slug) {
  const url = new URL(location.href);
  if (slug) url.searchParams.set("page", slug);
  else url.searchParams.delete("page");
  return url.pathname + url.search + url.hash;
}
const tabs = ["Commentary", "Scorecard", "Key moments"];
function matchUrl(id) {
  const url = new URL(location.href);
  url.searchParams.set("match", id);
  url.searchParams.delete("at");
  url.hash = "";
  return url.pathname + url.search;
}

function Chip({ b }) {
  return (
    <span
      className={"chip c" + b.token}
      aria-label={
        b.token === "W"
          ? "Wicket"
          : b.token === "Wd"
            ? "Wide"
            : b.token + " runs"
      }
    >
      {b.token === "0" ? "•" : b.token}
    </span>
  );
}
function OverOverview({ group, ball, explain }) {
  const deliveries = group.filter((row) => row.over === ball.over);
  const runs = deliveries.reduce((total, row) => total + row.totalRuns, 0);
  return (
    <section className="card over-overview">
      <div className="cardtitle">
        <Activity size={19} />
        <h2>Over {ball.over}</h2>
        <b>
          {runs} {runs === 1 ? "run" : "runs"}
        </b>
      </div>
      <div className="over-deliveries">
        {deliveries.map((row) => (
          <button
            key={row.seq}
            onClick={() => explain(row.seq)}
            aria-label={"Explain ball " + row.label}
          >
            <Chip b={row} />
            <small>{row.label}</small>
          </button>
        ))}
      </div>
      <p>{ball.commentary || "Commentary pending."}</p>
    </section>
  );
}

function Broadcast({
  view,
  sync,
  live,
  toggle,
  step,
  head,
  room,
  tools,
  replay,
  watchPage,
  telecast,
  broadcaster,
}) {
  return (
    <section className="broadcast">
      {!watchPage && <div className="wave" aria-hidden="true">
        {Array.from({ length: 33 }, (_, i) => (
          <i
            key={i}
            style={{ height: 8 + Math.abs(Math.sin(i * 1.13)) * 44 + "px" }}
          />
        ))}
      </div>}
      {watchPage ? (
        <div className="watch-heading">
          <TvMinimalPlay size={23} aria-hidden="true" />
          <h2>Watch room</h2>
          {telecast && <span className="pill"><i /> Live</span>}
        </div>
      ) : (
        <>
          <span className="radioTile"><Radio size={24} /></span>
          <h2>My Broadcast</h2>
        </>
      )}
      {watchPage ? (
        <div className="watch-preview">
          <img src="/cricket-replay.jpg" alt="" />
          <div className="watch-preview-caption">
            {telecast ? <TelecastLink url={telecast} /> :
              broadcaster ? <TelecastLink url={broadcaster.url} label={broadcaster.label} /> :
                "Telecast unavailable"}
          </div>
        </div>
      ) : <p>
        {view
          ? "Your score follows your viewing position."
          : "Sync the score to your stream. See each ball when you see it on screen."}
      </p>}
      {!watchPage && (telecast || broadcaster) && (
        <div className="broadcast-telecast">
          <TelecastLink url={telecast || broadcaster.url} label={telecast ? undefined : broadcaster.label} />
        </div>
      )}
      {room ? (
        <div className="bcontrols">
          {room.host && !replay && (
            <button disabled={view.seq >= head} onClick={step}>
              <SkipForward size={15} /> Next ball
            </button>
          )}
          <button onClick={tools.room}>
            <Users size={16} /> Room chat
          </button>
        </div>
      ) : view && replay ? (
        <button className="syncBtn" onClick={sync}>
          <RadioTower size={16} /> Re-sync broadcast <ArrowRight size={16} />
        </button>
      ) : view ? (
        <>
          <div className="bcontrols">
            <button onClick={toggle}>
              {view.paused ? <Play size={15} /> : <Pause size={15} />}{" "}
              {view.paused ? "Resume" : "Pause here"}
            </button>
            <button disabled={view.seq >= head} onClick={step}>
              <SkipForward size={15} /> Next ball
            </button>
          </div>
          <div className="bcontrols secondary">
            <button onClick={sync}>Re-sync</button>
            <button onClick={live}>
              Go live <ArrowRight size={13} />
            </button>
          </div>
        </>
      ) : (
        <button className="syncBtn" onClick={sync}>
          <RadioTower size={16} /> Sync my broadcast <ArrowRight size={16} />
        </button>
      )}
      <div className="broadcast-tools">
        {!replay && (
          <button onClick={tools.timeline}>
            <History size={15} /> Replay timeline
          </button>
        )}
        {apiMode && !room && (
          <button onClick={tools.room}>
            <Users size={15} /> Watch room
          </button>
        )}
        <button onClick={tools.alerts}>
          <Bell size={15} /> Wicket alerts
        </button>
      </div>
    </section>
  );
}

function TelecastLink({ url, label }) {
  return (
    <a className="telecast-link" href={url} target="_blank" rel="noopener noreferrer">
      <TvMinimalPlay size={16} aria-hidden="true" />
      {label ? "Open " + label : "Watch live telecast"}
    </a>
  );
}

function Hero({ b, view, group, firstInnings, providerStatus, scoreSummary, page }) {
  const team = clubs[b.team],
    s = b.scoreAfter;
  const recent = group.filter((x) => x.over === b.over);
  const batting = batters(group);
  const bowling = bowlingFigures(group).get(b.bowler);
  const done =
    s.legalBalls >= 120 ||
    s.wickets === 10 ||
    (b.target > 0 && s.runs >= b.target);
  const final =
    !view && providerStatus === "finished" && b.source === "sportmonks";
  const targetReached = b.target > 0 && s.runs >= b.target;
  return (
    <section
      className={`hero${page === "Replay" ? " replay-hero" : page === "Fan chat" ? " chat-hero" : page === "Predictions" ? " prediction-hero" : ""}`}
      aria-label="Match scoreboard"
    >
      <div className="heroshade">
        <div className="herotop">
          <span className="pill">
            <i />
            {view
              ? "MY BROADCAST"
              : b.source !== "sportmonks"
                ? "SIMULATION"
                : providerStatus === "finished"
                  ? "FINAL SCORE"
                  : providerStatus === "live"
                    ? "LIVE MATCH"
                    : "LAST VERIFIED SCORE"}
          </span>
          <span>T20 · Innings {b.innings}</span>
          {scoreSummary && (
            <span className="provider-score-summary">
              Match summary · {scoreSummary.innings.map((innings) =>
                `${innings.team} ${innings.runs}/${innings.wickets} (${innings.overs} ov)`,
              ).join(" · ")}
            </span>
          )}
        </div>
        <div className="scorestage">
          <div>
            <div className="heroteam">
              <span className={"shield " + b.team} aria-hidden="true">
                {b.team === "MUM" ? <Zap size={26} /> : <Flag size={25} />}
              </span>
              <h2>
                {b.teamName ||
                  [team?.city, team?.name].filter(Boolean).join(" ")}
              </h2>
              {page === "Fan chat" && (
                <span className="chat-opponent">
                  <span>vs</span> {b.opponentName || (b.team === "MUM" ? "Bengaluru Blaze" : "Mumbai Mavericks")}
                </span>
              )}
            </div>
            <div className="score">
              <strong>
                {s.runs}
                <em>/</em>
                {s.wickets}
              </strong>
              <span>({overs(s.legalBalls)} ov)</span>
            </div>
            <div className="chase">
              <span className="chaseBar" />
              {done || final
                ? b.target
                  ? targetReached
                    ? "Target reached"
                    : s.runs === b.target - 1
                      ? "Scores level"
                      : b.target -
                        1 -
                        s.runs +
                        " runs short of the first innings"
                  : "Innings complete"
                : b.target
                  ? "Need " +
                    (b.target - s.runs) +
                    " runs from " +
                    (120 - s.legalBalls) +
                    " balls"
                  : "First innings"}
            </div>
          </div>
          <div className="opponent">
            <small>{firstInnings ? "First innings" : "Fielding"}</small>
            <strong>
              {b.opponentName ||
                (b.team === "MUM" ? "Bengaluru Blaze" : "Mumbai Mavericks")}
            </strong>
            {firstInnings && (
              <b>
                {firstInnings.runs}/{firstInnings.wickets}
                <span>{overs(firstInnings.legalBalls)} ov</span>
              </b>
            )}
          </div>
        </div>
      </div>
      <div className="herobottom">
        <div className="overline">
          <small>Over {b.over}</small>
          <div className="ballstrip">
            {recent.map((x) => (
              <Chip key={x.seq} b={x} />
            ))}
            {Array.from(
              { length: Math.max(0, 6 - recent.filter((x) => x.legal).length) },
              (_, i) => (
                <span key={"e" + i} className="vacant" />
              ),
            )}
          </div>
        </div>
        <div className="rr">
          <small>Run rate</small>
          <b>{s.legalBalls ? ((s.runs * 6) / s.legalBalls).toFixed(2) : "—"}</b>
        </div>
      </div>
      {!(done || final) && (
        <div className="players">
          <div>
            <b>At the crease</b>
            {b.atCrease.filter(Boolean).map((name) => {
              const player = batting.find((p) => p.name === name);
              return (
                <span key={name}>
                  {name}{" "}
                  {player && (
                    <strong>
                      {player.runs} ({player.balls})
                    </strong>
                  )}
                </span>
              );
            })}
            {!b.atCrease.some(Boolean) && <span>Awaiting batter</span>}
          </div>
          <div>
            <b>Bowler</b> {b.bowler}
            {bowling && (
              <strong>
                {overs(bowling.legal)}-{bowling.maidens}-{bowling.runs}-
                {bowling.wickets}
              </strong>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
function Feed({ rows, explain, paused, toggle }) {
  const [filter, setFilter] = useState("All balls"),
    [count, setCount] = useState(6);
  const filtered = rows
    .filter(
      (b) =>
        filter === "All balls" ||
        (filter === "Wickets" ? b.wicket : b.batRuns === 4 || b.batRuns === 6),
    )
    .slice()
    .reverse();
  return (
    <section className="card feed">
      <div className="feedhead">
        <div>
          <span className="liveDot" />
          <h2>Ball by ball</h2>
        </div>
        <div className="filter">
          <ListFilter size={14} />
          <select
            aria-label="Filter deliveries"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setCount(6);
            }}
          >
            {["All balls", "Boundaries", "Wickets"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </div>
        <button
          className="icon"
          title={paused ? "Resume feed" : "Pause feed"}
          aria-label={paused ? "Resume feed" : "Pause feed"}
          onClick={toggle}
        >
          {paused ? <Play size={15} /> : <Pause size={15} />}
        </button>
      </div>
      <div
        className="delivery-list"
        tabIndex={0}
        aria-label="Ball commentary"
        role="region"
      >
        {filtered.slice(0, count).map((b) => (
          <article
            className={"delivery" + (b.wicket ? " wicket-delivery" : "")}
            key={b.seq}
          >
            <span className="ballnumber">{b.label}</span>
            <Chip b={b} />
            <div>
              <strong>
                {short(b.bowler)} to {short(b.striker)}
              </strong>
              {b.commentarySource === "gemini" && (
                <span
                  className="commentary-mark"
                  title="Gemini commentary"
                  aria-label="Gemini commentary"
                >
                  <Sparkles size={12} aria-hidden="true" />
                </span>
              )}
              <p>{b.commentary || "Commentary pending."}</p>
            </div>
            <button
              className="ballask"
              aria-label={"Explain delivery " + b.label}
              title="Explain this ball"
              onClick={() => explain(b.seq)}
            >
              <CircleHelp size={16} />
            </button>
          </article>
        ))}
        {!filtered.length && (
          <p className="empty">No matching deliveries in this innings.</p>
        )}
        {filtered.length > count && (
          <button className="more" onClick={() => setCount(count + 6)}>
            Earlier deliveries <ChevronDown size={16} />
          </button>
        )}
      </div>
    </section>
  );
}
export default function App() {
  if (!apiMode) return <MatchApp />;
  return (
    <SignInGate>
      {(webSession) => <MatchApp webSession={webSession} />}
    </SignInGate>
  );
}

function MatchApp({ webSession }) {
  const [matches, setMatches] = useState(apiMode ? null : []);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!apiMode) return;
    let active = true;
    function openMatch(rows) {
      const requested = new URLSearchParams(location.search).get("match");
      selectMatch((rows.find((m) => m.id === requested) || rows[0])?.id);
      setMatches(rows);
    }
    api("matches")
      .then((rows) => {
        if (!active) return;
        save("krikbuzz.api.matches", rows);
        openMatch(rows);
        setError("");
      })
      .catch((e) => {
        if (!active) return;
        const saved = read("krikbuzz.api.matches", []);
        if (saved.length) openMatch(saved);
        else setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [attempt]);
  if (matches === null && !error)
    return <StartupScreen>Loading matches…</StartupScreen>;
  if (matches === null)
    return (
      <main className="card empty" role="alert">
        {error}
        <button onClick={() => setAttempt((n) => n + 1)}>Retry</button>
      </main>
    );
  return <MatchCentre matches={matches} webSession={webSession} />;
}

const feedMessages = {
  missing_token: "The real match feed is awaiting setup.",
  invalid_token: "The live cricket provider rejected its credentials.",
  plan_access:
    "Ball-by-ball access is unavailable on the current provider plan.",
  waiting: "Checking for a covered T20 match.",
  waiting_for_covered_t20: "Waiting for a T20 match covered by the provider.",
  waiting_for_deliveries: "Waiting for verified deliveries from the provider.",
  rate_limited:
    "The live cricket provider is temporarily rate-limiting requests.",
  provider_unavailable: "The live cricket provider is temporarily unavailable.",
  reconciliation_or_network:
    "The real match feed is waiting for verified data.",
};

function useLiveFeedStatus() {
  const [feed, setFeed] = useState(null);
  useEffect(() => {
    if (!apiMode) return;
    let active = true;
    let controller;
    const refresh = async () => {
      if (controller || !navigator.onLine || document.hidden) return;
      controller = new AbortController();
      try {
        const next = await api("feed-status", { signal: controller.signal });
        if (active) setFeed(next);
      } catch {
        if (active) setFeed(null);
      } finally {
        controller = undefined;
      }
    };
    const offline = () => setFeed(null);
    refresh();
    const timer = setInterval(refresh, 10000);
    window.addEventListener("online", refresh);
    window.addEventListener("offline", offline);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      controller?.abort();
      clearInterval(timer);
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", offline);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  return feed;
}

function LiveFeedNotice({ feed }) {
  if (!feed) return null;
  if (feed.state === "live" || feed.state === "finished")
    return (
      <div className="notice" role="status">
        <Radio size={16} />{" "}
        <a href="?match=live">Open the real match scorecard</a>
        {feed.telecast && <TelecastLink url={feed.telecast.url} />}
      </div>
    );
  if (
    ["missing_token", "waiting", "waiting_for_covered_t20"].includes(feed.state)
  )
    return null;
  const label = feedMessages[feed.state];
  return label ? (
    <div className="notice" role="status">
      <Radio size={16} /> {label}
    </div>
  ) : null;
}

function MatchCentre({ matches, webSession }) {
  const [ownView, setView] = useState(() => {
      const at = Number(new URLSearchParams(location.search).get("at"));
      return Number.isSafeInteger(at) && at > 0
        ? { seq: at, paused: true }
        : read(prefix + "view", null);
    }),
    [page, setPage] = useState(pageFromLocation),
    [tab, setTab] = useState(tabs[0]),
    [modal, setModal] = useState(""),
    [anchor, setAnchor] = useState(null),
    [feedPause, setFeedPause] = useState(null),
    [wicketAlert, setWicketAlert] = useState(null);
  const [localUser, setUser] = useState(() =>
      apiMode ? (!navigator.onLine ? read("krikbuzz.local-profile", null) : null) : read(prefix + "user", null),
    ),
    [syncRows, setSyncRows] = useState([]),
    [authError, setAuthError] = useState(""),
    [restoredReplay, setRestoredReplay] = useState(() =>
      apiMode ? read(prefix + "restored-replay", []) : [],
    ),
    [replayError, setReplayError] = useState("");
  const user = webSession?.user ?? localUser;
  const matchId = prefix === "krikbuzz.api.live." ? "live" : "demo";
  const watch = useWatchRoom(user, matchId);
  const view = watch.code
    ? { seq: watch.room?.seq ?? 0, paused: true }
    : ownView?.replayOnly && page !== "Replay" ? null : ownView;
  const {
    history: currentHistory,
    status,
    event,
    sourceStatus,
    reconnect,
  } = useFeed(
    matches.find((match) => match.id === matchId)?.seq ?? 0,
    (delivery) => {
      if (watch.code) return;
      notifyLiveWicket(delivery, user?.id, !!view, (notification) => {
        setWicketAlert({ ...notification, userId: user.id });
      }).catch(() => {});
    },
  );
  const head = currentHistory.at(-1)?.seq ?? 0;
  const history = useMemo(
    () =>
      [
        ...new Map(
          [...restoredReplay, ...currentHistory].map((ball) => [
            ball.seq,
            ball,
          ]),
        ).values(),
      ].sort((a, b) => a.seq - b.seq),
    [restoredReplay, currentHistory],
  );
  const hasConnected = useRef(false);
  const lastOnline = useRef(apiMode ? head || null : null),
    [missed, setMissed] = useState(null);
  useEffect(() => {
    if (status === "Connected") hasConnected.current = true;
    if (
      (hasConnected.current || status === "Offline") &&
      status !== "Connected" &&
      head &&
      lastOnline.current === null
    )
      lastOnline.current = head;
    if (status === "Connected" && lastOnline.current !== null) {
      if (!view && head > lastOnline.current)
        setMissed({ from: lastOnline.current, to: head });
      lastOnline.current = null;
    }
  }, [head, status, !!view]);
  const seq = view?.seq ?? head;
  const liveMetadata = matches.find((m) => m.id === "live");
  const providerStatus = sourceStatus || liveMetadata?.status;
  const feed = useLiveFeedStatus();
  const balls = useMemo(() => viewedHistory(history, seq), [seq, history]),
    b = balls.at(-1),
    group = b ? balls.filter((x) => x.innings === b.innings) : [];
  const telecast =
    b?.source === "sportmonks" &&
    providerStatus === "live" &&
    feed?.telecast &&
    feed.telecast.roundId === b.roundId
      ? feed.telecast.url
      : undefined;
  const broadcaster =
    b?.source === "sportmonks" && feed?.broadcaster?.roundId === b.roundId
      ? feed.broadcaster
      : undefined;
  const scoreSummary =
    !view && matchId === "live" && b?.source === "sportmonks" &&
    providerStatus === "stale" && feed?.scoreSummary?.roundId === b.roundId
      ? feed.scoreSummary
      : undefined;
  const latestBall = currentHistory.at(-1);
  const videoSettings = {
    playerUrl:
      latestBall?.source === "sportmonks" && !watch.code &&
      (!view || view.replayOnly) && providerStatus === "live" && feed?.player &&
      feed.player.roundId === latestBall.roundId
        ? feed.player.url
        : undefined,
    videoKey: "krikbuzz.replay.youtube." + (matchId === "live" ? "real" : "simulation"),
  };
  useEffect(() => save(prefix + "view", ownView?.replayOnly ? null : ownView), [ownView]);
  useEffect(() => {
    if (ownView?.replayOnly && page !== "Replay")
      setView(null);
  }, [page, ownView?.replayOnly]);
  const needsReplay = apiMode && !!view?.seq && !b;
  useEffect(() => {
    if (!needsReplay) return;
    const request = new AbortController();
    setReplayError("");
    api("matches/demo/replay?at=" + seq, { signal: request.signal })
      .then((data) => {
        if (!request.signal.aborted) {
          setRestoredReplay(data.balls);
          save(prefix + "restored-replay", data.balls);
        }
      })
      .catch((e) => {
        if (!request.signal.aborted) setReplayError(e.message);
      });
    return () => request.abort();
  }, [needsReplay, seq]);
  useEffect(() => {
    if (!apiMode || webSession) return;
    let active = true;
    const sessionExpired = () => {
      save("krikbuzz.local-profile", null);
      setUser(null);
    };
    window.addEventListener("krikbuzz-session-expired", sessionExpired);
    const restore = () => {
      if (!navigator.onLine) return;
      refreshSession().then((d) => {
        if (active && d) {
          save("krikbuzz.local-profile", d.user);
          setUser(d.user);
        }
      }).catch(() => {});
    };
    window.addEventListener("online", restore);
    restore();
    return () => {
      active = false;
      window.removeEventListener("krikbuzz-session-expired", sessionExpired);
      window.removeEventListener("online", restore);
    };
  }, [!!webSession]);
  useEffect(() => {
    if (
      watch.code ||
      !view ||
      view.paused ||
      view.seq >= Math.min(head, view.end ?? head) ||
      (status !== "Connected" && !view.replayOnly)
    )
      return;
    const current = lookup(history, view.seq),
      next = lookup(history, view.seq + 1);
    const delta =
      Date.parse(next?.recordedAt) - Date.parse(current?.recordedAt);
    const timer = setTimeout(
      () => setView((v) =>
        v?.seq === view.seq && !v.paused ? { ...v, seq: v.seq + 1 } : v,
      ),
      Number.isFinite(delta) ? Math.max(100, delta) : TICK,
    );
    return () => clearTimeout(timer);
  }, [view?.seq, view?.paused, view?.end, head >= seq + 1, status, watch.code]);
  const live = () => {
    if (watch.code) watch.leave();
    const url = new URL(location.href);
    url.searchParams.delete("at");
    window.history.replaceState(null, "", url);
    setView(null);
    setMissed(null);
    setFeedPause(null);
  };
  const sync = () => {
    setSyncRows(balls);
    setModal("sync");
  };
  const ask = (n = seq) => {
    setAnchor(n);
    setModal("ask");
  };
  const explain = (n) => {
    setAnchor(n);
    setModal("explain");
  };
  const seek = (n, { play = false, replayOnly = false } = {}) => {
    if (watch.code) watch.seek(n);
    else setView({ seq: n, paused: !play, ...(replayOnly && { replayOnly, end: head }) });
    setFeedPause(null);
  };
  const startReplay = (n) => {
    seek(n);
    setModal("");
  };
  const timelineRows = watch.code && !watch.room?.host
    ? balls
    : b
      ? history.filter((ball) => ball.roundId === b.roundId &&
          (!view?.end || ball.seq <= view.end))
      : [];
  const lastInRound = timelineRows.at(-1)?.seq || head;
  const reviewThrough = !watch.code && view?.reviewThrough;
  const seekReplay = (n, options = {}) => {
    if (watch.code || options.replayOnly) return seek(n, options);
    setView({
      seq: n,
      paused: !options.play,
      ...(view?.replayOnly ? { replayOnly: true, end: view.end } : {}),
      ...((!view || reviewThrough) && {
        reviewThrough: Math.max(reviewThrough || seq, n),
      }),
    });
    setFeedPause(null);
  };
  const moments = tab === "Key moments" ? deliveryMarks(balls).slice(-12).reverse() : [];
  const openPage = (name) => {
    const slug = nav.find(([label]) => label === name)?.[2] || "";
    const url = pageUrl(slug);
    if (url !== location.pathname + location.search + location.hash)
      window.history.pushState(null, "", url);
    setPage(name);
    setModal("");
    if (name === "Match centre") setTab("Commentary");
  };
  useEffect(() => {
    const restorePage = () => {
      setPage(pageFromLocation());
      setModal("");
    };
    window.addEventListener("popstate", restorePage);
    return () => window.removeEventListener("popstate", restorePage);
  }, []);
  useEffect(() => {
    document.title =
      page === "Match centre" ? "Krikbuzz Live" : page + " | Krikbuzz Live";
  }, [page]);
  const fixturesPage = page === "Fixtures";
  function navLinks(mobile) {
    return nav.map(([name, Icon, slug, shortName]) => (
      <a
        key={name}
        href={pageUrl(slug)}
        className={page === name ? "active" : ""}
        aria-current={page === name ? "page" : undefined}
        aria-label={name}
        onClick={(e) => {
          if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
            return;
          e.preventDefault();
          openPage(name);
        }}
      >
        <Icon size={mobile ? 18 : 16} aria-hidden="true" />
        {mobile ? shortName || name : name}
      </a>
    ));
  }
  const askRows =
    modal === "ask" && anchor ? viewedHistory(history, anchor) : [];
  const predictor = {
    ball: b,
    balls,
    user,
    login: () => setModal("auth"),
    event,
    online: status === "Connected",
    available:
      !b?.source ||
      (providerStatus === "live" &&
        b.over < 20 &&
        b.scoreAfter.wickets < 10 &&
        (!b.target || b.scoreAfter.runs < b.target)),
  };
  const gate = watch.code ? (
    <section className="card empty">
      <p>Only room messages up to the host’s delivery are visible.</p>
      <button className="primary" onClick={() => setModal("room")}>Open room chat</button>
    </section>
  ) : <Gate live={live} />;
  const recovered =
    missed && !view
      ? apiMode
        ? history.filter((x) => x.seq > missed.from && x.seq <= missed.to)
        : Array.from(
            { length: Math.min(missed.to - missed.from, 100) },
            (_, i) =>
              lookup(history, Math.max(missed.from, missed.to - 100) + i + 1),
          )
      : [];
  return (
    <>
      <a className="skip" href="#main">
        Skip to match
      </a>
      <header className={fixturesPage ? "fixtures-header" : undefined}>
        <div className="headinner">
          <button
            className={styles.brand}
            aria-label="Krikbuzz Live home"
            onClick={() => openPage("Match centre")}
          >
            <img src="/mark.svg" alt="" />
            <span>
              Krikbuzz<span className={styles.live}>Live</span>
            </span>
          </button>
          <nav className="topnav" aria-label="Main navigation">
            {navLinks(false)}
          </nav>
          <div className="headtools">
            <button
              className="calendar-nav"
              aria-label="Match calendar"
              title="Match calendar"
              onClick={() => setModal("calendar")}
            >
              <CalendarDays size={18} />
            </button>
            <button className="asknav" disabled={!b} onClick={() => ask()}>
              <Sparkles size={16} /> Ask the match
            </button>
            <button
              className="profile"
              aria-label={user ? "Account for " + user.name : "Sign in"}
              onClick={() => setModal(user ? "account" : "auth")}
            >
              <UserRound size={22} aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>
      <main id="main" className={fixturesPage ? "fixtures-main" : undefined}>
        {!fixturesPage && (
          <div className="match-directory">
            <div className="pagetitle">
              <h1>{page}</h1>
              <span
                className={
                  "status " + (status !== "Connected" ? "warning" : "")
                }
                aria-label="Connection status"
              >
                <i />
                {status === "Connected"
                  ? view
                    ? "Broadcast synced"
                    : "Connected"
                  : status}
              </span>
            </div>
            {apiMode && !watch.code && (
              <div className="source-strip">
                <nav aria-label="Match source">
                  {liveMetadata ? (
                    <a
                      href={matchUrl("live")}
                      aria-current={matchId === "live" ? "true" : undefined}
                    >
                      <Trophy size={15} aria-hidden="true" /> Real match
                    </a>
                  ) : (
                    <a href="?page=fixtures&schedule=real">
                      <Trophy size={15} aria-hidden="true" /> Real fixtures
                    </a>
                  )}
                  <a
                    href={matchUrl("demo")}
                    aria-current={matchId === "demo" ? "true" : undefined}
                  >
                    <Activity size={15} aria-hidden="true" /> Simulation
                  </a>
                </nav>
                <span className="match-source" title={b?.matchName}>
                  {matchId === "live" ? "Sportmonks" : "Simulated score"}
                </span>
              </div>
            )}
          </div>
        )}
        {!fixturesPage && status !== "Connected" && (
          <div className="notice" role="status">
            <WifiOff size={16} />
            {status === "Offline" ? "Offline · showing saved score" : status}
            {apiMode && <button onClick={reconnect}>Retry</button>}
          </div>
        )}
        {(
            !fixturesPage &&
            apiMode &&
            !view &&
            status === "Connected" &&
            b?.matchId === "demo"
          ) && <LiveFeedNotice feed={feed} />}
        {fixturesPage && !watch.code && feed?.telecast && (
          <div className="notice"><TelecastLink url={feed.telecast.url} /></div>
        )}
        {watch.code && (
          <div className="notice watching-room" role="status">
            <Users size={16} />
            {watch.room?.host
              ? "You’re hosting a watch room"
              : watch.room
                ? "Following " + watch.room.hostName
                : "Watch room invitation"}
            <button onClick={() => setModal("room")}>Open room</button>
          </div>
        )}
        {fixturesPage && watch.code ? gate : fixturesPage ? (
          <FixturesPage liveMatch={liveMetadata} />
        ) : b ? (
          <>
            <Hero
              b={b}
              group={group}
              view={view}
              providerStatus={providerStatus}
              scoreSummary={scoreSummary}
              page={page}
              firstInnings={
                b.innings === 2
                  ? balls.findLast((ball) => ball.innings === 1)?.scoreAfter
                  : undefined
              }
            />
            <div className="match-actions" aria-label="Match tools">
              {!watch.code && (
                <button onClick={sync}>
                  <Radio size={16} aria-hidden="true" /> Sync
                </button>
              )}
              <button onClick={() => setModal("alerts")}>
                <Bell size={16} aria-hidden="true" /> Wicket alerts
              </button>
              <button onClick={() => ask()}>
                <Sparkles size={16} aria-hidden="true" /> Ask
              </button>
            </div>
            {missed && !view && (
              <div className="catchup" role="status">
                <Radio size={18} />
                <span>Caught up · {missed.to - missed.from} deliveries</span>
                <button onClick={() => setModal("recap")}>
                  60-second catch-up
                </button>
                <button
                  aria-label="Dismiss catch-up"
                  onClick={() => setMissed(null)}
                >
                  ×
                </button>
              </div>
            )}
            <div
              className={
                "layout" +
                (page === "Match centre" ? " centre-layout" : "") +
                (page === "Predictions" && !view ? " picks-layout" : "") +
                (page === "Replay" ? " replay-layout" : "") +
                (page === "Fan chat" ? " chat-layout" : "")
              }
            >
              <div className="leftcol">
                {page === "Match centre" ? (
                  <>
                    <div
                      className="matchtabs"
                      role="group"
                      aria-label="Match view"
                    >
                      {tabs.map((x, i) => {
                        const Icon = [AudioLines, Layers3, Zap][i];
                        return (
                          <button
                            key={x}
                            className={tab === x ? "selected" : ""}
                            aria-pressed={tab === x}
                            onClick={() => setTab(x)}
                          >
                            <Icon size={16} />
                            {x}
                          </button>
                        );
                      })}
                    </div>
                    {tab === "Commentary" ? (
                      <Feed
                        rows={
                          feedPause
                            ? viewedHistory(history, feedPause).filter(
                                (x) =>
                                  x.innings ===
                                  lookup(history, feedPause)?.innings,
                              )
                            : group
                        }
                        paused={!!feedPause}
                        toggle={() => setFeedPause(feedPause ? null : seq)}
                        explain={explain}
                      />
                    ) : tab === "Scorecard" ? (
                      <section className="card">
                        <div className="cardtitle">
                          <Layers3 size={20} />
                          <h2>Scorecard</h2>
                        </div>
                        <Scorecard balls={balls} />
                      </section>
                    ) : (
                      <div className="insights">
                        <ChaseTrend balls={group} inspect={ask} />
                        <InningsHighlights
                          roundId={b.roundId}
                          seq={seq}
                          revision={balls.reduce(
                            (latest, ball) =>
                              Math.max(latest, ball.providerRevision ?? 0),
                            0,
                          )}
                          event={event}
                          inspect={ask}
                        />
                        <section className="card">
                          <div className="cardtitle">
                            <Zap size={21} />
                            <h2>Key moments</h2>
                          </div>
                          {moments.map(({ ball: x, tags }) => (
                              <button
                                className="moment"
                                key={x.seq}
                                onClick={() => explain(x.seq)}
                              >
                                <Chip b={x} />
                                <span>
                                  <b>{tags.join(" · ")} · Ball {x.label}</b>
                                  <small>{x.commentary}</small>
                                </span>
                                <ChevronRight size={16} />
                              </button>
                            ))}
                          {!moments.length && (
                            <p className="muted">
                              Wickets and boundaries appear here as play unfolds.
                            </p>
                          )}
                        </section>
                      </div>
                    )}
                  </>
                ) : page === "Replay" ? (
                  <section
                    className="replay-page"
                    aria-label="Replay controls"
                  >
                    <ReplayTimeline
                      rows={timelineRows}
                      seq={seq}
                      canSeek={!watch.code || !!watch.room?.host}
                      onSeek={seekReplay}
                      showOverJump
                      {...videoSettings}
                      reviewThrough={reviewThrough}
                      broadcaster={watch.code ? undefined : broadcaster}
                      live={live}
                      paused={view?.paused}
                      toggle={
                        watch.code
                          ? undefined
                          : () => setView({ ...view, paused: !view.paused })
                      }
                      synced={!!view}
                    />
                  </section>
                ) : view ? (
                  gate
                ) : page === "Predictions" ? (
                  <Predict {...predictor} large />
                ) : (
                  <Chat
                    user={user}
                    login={() => setModal("auth")}
                    online={status === "Connected"}
                    event={event}
                  />
                )}
              </div>
              {page === "Predictions" && !view ? null : (
                <aside>
                  <Broadcast
                    replay={page === "Replay"}
                    watchPage={page === "Fan chat"}
                    telecast={watch.code ? undefined : telecast}
                    broadcaster={watch.code ? undefined : broadcaster}
                    view={view}
                    head={watch.code ? lastInRound : head}
                    room={watch.room}
                    sync={sync}
                    live={live}
                    tools={{
                      timeline: () => setModal("timeline"),
                      room: () => setModal("room"),
                      alerts: () => setModal("alerts"),
                    }}
                    toggle={() => setView((v) => ({ ...v, paused: !v.paused }))}
                    step={() =>
                      seek(Math.min(watch.code ? lastInRound : head, seq + 1))
                    }
                  />
                  {page !== "Predictions" &&
                    (view ? (
                      <section className="card compact">
                        <LockLabel />
                        <p>
                          Live picks and standings are hidden while you're
                          synced.
                        </p>
                      </section>
                    ) : (
                      <Predict {...predictor} watchPage={page === "Fan chat"} />
                    ))}
                  {page === "Replay" && (
                    <OverOverview group={group} ball={b} explain={explain} />
                  )}
                </aside>
              )}
            </div>
          </>
        ) : page === "Replay" && !watch.code && !view ? (
          <section className="replay-page" aria-label="Replay controls">
            <ReplayTimeline rows={[]} showOverJump {...videoSettings} />
          </section>
        ) : (
          <section className="card empty" role="status">
            <Activity />
            <h2>
              {watch.code
                ? "Joining watch room"
                : view
                  ? "Restoring your broadcast"
                  : "Loading match"}
            </h2>
            <p>
              {watch.code && !user
                ? "Sign in to see the host’s scorecard."
                : replayError ||
                  (status === "Service unavailable"
                    ? "Waiting for the match service."
                    : "Fetching the saved match position…")}
            </p>
            {watch.code ? (
              <button
                className="fan-action"
                onClick={() => setModal(user ? "room" : "auth")}
              >
                {user ? "Open room" : "Sign in"}
              </button>
            ) : (
              view && <button onClick={live}>Go live</button>
            )}
          </section>
        )}
      </main>
      <nav className="mobilenav" aria-label="Mobile navigation">
        {navLinks(true)}
      </nav>
        {!watch.code && wicketAlert && wicketAlert.userId === user?.id && (
        <aside className="wicket-notice">
          <Bell size={18} aria-hidden="true" />
          <div role="status" aria-label="Wicket notification">
            <strong>{wicketAlert.title}</strong>
            <div>{wicketAlert.body}</div>
          </div>
          <button type="button" onClick={() => setWicketAlert(null)}>
            Dismiss
          </button>
        </aside>
      )}
      {modal && (
        <Dialog
          title={
            {
              recap: "60-second catch-up",
              timeline: "Replay timeline",
              explain: "Explain this ball",
              calendar: "Match calendar",
              room: "Spoiler-free watch room",
              alerts: "Wicket alerts",
              sync: "Sync your broadcast",
              ask: "Ask the match",
              auth: apiMode ? "Fan account" : "Join the demo",
              account: "Your account",
            }[modal]
          }
          close={() => setModal("")}
        >
          {modal === "recap" ? (
            <CatchUp
              rows={recovered}
              previous={lookup(history, missed.from)}
              count={missed.to - missed.from}
              onReplay={startReplay}
            />
          ) : modal === "timeline" ? (
            <ReplayTimeline
              rows={timelineRows}
              seq={seq}
              canSeek={!watch.code || !!watch.room?.host}
              onSeek={seekReplay}
              reviewThrough={reviewThrough}
            />
          ) : modal === "explain" ? (
            <DeliveryExplanation
              ball={lookup(history, anchor)}
              previous={lookup(history, anchor - 1)}
              ask={ask}
            />
          ) : modal === "calendar" ? (
            <MatchCalendar liveMatch={liveMetadata} />
          ) : modal === "room" ? (
            <WatchRoomPanel
              room={watch.room}
              messages={watch.messages}
              code={watch.code}
              user={user}
              seq={seq}
              ready={!!b}
              matchId={matchId}
              error={watch.error}
              create={() => watch.create(seq)}
              sendMessage={(text) => watch.send(text, seq)}
              leave={() => {
                watch.leave();
                setModal("");
              }}
              signIn={() => setModal("auth")}
            />
          ) : modal === "alerts" ? (
            <WicketAlerts
              match={matchId}
              ball={b}
              user={user}
              archived={matchId === "live" && providerStatus === "finished"}
              locked={!!view}
              signIn={() => setModal("auth")}
            />
          ) : modal === "sync" ? (
            <Sync
              balls={syncRows}
              onSync={(n) => {
                setView({ seq: n, paused: false });
                setFeedPause(null);
                setModal("");
              }}
            />
          ) : modal === "ask" ? (
            <Ask balls={askRows} />
          ) : modal === "auth" ? (
            <Auth
              done={(u) => {
                setUser(u);
                save(apiMode ? "krikbuzz.local-profile" : prefix + "user", u);
                setModal(watch.code ? "room" : "");
              }}
            />
          ) : (
            <div className="stack">
              <p>
                Signed in as <b>{user?.name}</b>
              </p>
              <button
                className="primary"
                onClick={async () => {
                  try {
                    if (webSession) {
                      await webSession.logout();
                      return;
                    }
                    if (apiMode) await api("auth/logout", { body: {} });
                    setToken("");
                    setUser(null);
                    save("krikbuzz.local-profile", null);
                    save(prefix + "user", null);
                    setModal("");
                  } catch (e) {
                    setAuthError(e.message);
                  }
                }}
              >
                Sign out
              </button>
              {authError && <p role="alert">{authError}</p>}
            </div>
          )}
        </Dialog>
      )}
    </>
  );
}
function LockLabel() {
  return (
    <div className="cardtitle">
      <Target size={20} />
      <h2>Over predictor</h2>
    </div>
  );
}

import React, { useEffect, useRef, useState } from "react";
import {
  Bell,
  CalendarDays,
  ChevronRight,
  CircleHelp,
  History,
  Link2,
  Pause,
  Play,
  Radio,
  Users,
} from "lucide-react";
import { api, apiMode } from "./transport.js";
import { readWicketAlerts, saveWicketAlerts } from "./wicket-alerts.js";
import { read, save } from "./match.js";
import { youtubeEmbed } from "./youtube.js";
import {
  deliveryMarks,
  explainDelivery,
  recapInnings,
  scoreText,
} from "./delivery-insights.js";

function Action({ icon: Icon, children, ...props }) {
  return (
    <button className="fan-action" {...props}>
      <Icon size={16} /> {children}
    </button>
  );
}

const archivedBroadcast = "uhxpoob6-h4";

function MatchVideo({ playerUrl, videoKey, liveVideoStatus, onScoreReplay }) {
  const [saved, setSaved] = useState(() => read(videoKey, ""));
  const [input, setInput] = useState(saved || "");
  const [error, setError] = useState("");
  const videoOptions = useRef(null);
  const customPlayer = youtubeEmbed(saved || "");
  const officialPlayer = youtubeEmbed(playerUrl) || playerUrl;
  const archive = !officialPlayer && !customPlayer && saved !== false;
  const source = officialPlayer || customPlayer || (archive ? youtubeEmbed(archivedBroadcast) : null);
  function setVideo(event) {
    event.preventDefault();
    if (!youtubeEmbed(input)) {
      setError("Enter a YouTube live, watch, or share link.");
      return;
    }
    save(videoKey, input.trim());
    setSaved(input.trim());
    setError("");
    videoOptions.current.open = false;
  }
  return (
    <>
      {archive && (
        <p className="replay-video-note" role="status">
          No live video yet. Replay: Surrey vs Somerset.
        </p>
      )}
      {customPlayer && !officialPlayer && (
        <p className="replay-video-note">
          YouTube broadcast · Plays independently of the score timeline.
        </p>
      )}
      {source ? (
        <iframe
          className="replay-live-player"
          src={source}
          title={
            officialPlayer
              ? "Official live cricket telecast"
              : "YouTube cricket player"
          }
          allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
        />
      ) : (
        <>
          <p className="replay-video-note" role="status">
            {liveVideoStatus}
          </p>
          <video
            className="replay-live-player"
            aria-label="Simulated cricket replay"
            src="/simulation-replay.mp4"
            controls
            autoPlay
            muted
            loop
            playsInline
          />
        </>
      )}
      {!officialPlayer && (
        <details className="replay-video-options" ref={videoOptions}>
          <summary>
            {customPlayer
              ? "Change YouTube video"
              : "Play a YouTube live stream or replay"}
          </summary>
          <form onSubmit={setVideo}>
            <label>
              YouTube link
              <input
                value={input}
                onChange={(event) => setInput(event.target.value)}
                required
              />
            </label>
            <button className="fan-action" type="submit">
              Play in Replay
            </button>
            {source && (
              <button
                className="fan-action"
                type="button"
                onClick={() => {
                  save(videoKey, false);
                  setSaved(false);
                  setInput("");
                  setError("");
                  videoOptions.current.open = false;
                }}
              >
                Use demo video
              </button>
            )}
            {saved === false && (
              <button
                className="fan-action"
                type="button"
                onClick={() => {
                  save(videoKey, "");
                  setSaved("");
                  setError("");
                  videoOptions.current.open = false;
                }}
              >
                Use cricket replay
              </button>
            )}
            {error && <p role="alert">{error}</p>}
          </form>
        </details>
      )}
      {onScoreReplay && (
        <div className="replay-broadcaster">
          <button type="button" className="fan-action" onClick={onScoreReplay}>
            <Play size={15} aria-hidden="true" /> Replay score from the start
          </button>
        </div>
      )}
    </>
  );
}

export function ReplayTimeline({
  rows,
  seq,
  onSeek,
  canSeek,
  showOverJump,
  live,
  paused,
  toggle,
  synced,
  playerUrl,
  videoKey,
  reviewThrough,
  liveVideoStatus,
  watchUrl,
  watchLabel,
}) {
  if (!rows.length)
    return (
      <div className="stack replay-controls">
        {showOverJump && !synced && (
          <MatchVideo
            key={videoKey}
            playerUrl={playerUrl}
            videoKey={videoKey}
            liveVideoStatus={liveVideoStatus}
          />
        )}
        <p className="muted">Deliveries will appear here when play starts.</p>
      </div>
    );
  const selected = Math.max(
    0,
    rows.findIndex((ball) => ball.seq === seq),
  );
  const current = rows[selected];
  const marks = deliveryMarks(
    reviewThrough
      ? rows.filter((ball) => ball.seq <= reviewThrough)
      : rows.slice(0, selected + 1),
  ).reverse();
  const overStarts = showOverJump
    ? rows.filter(
        (ball, i) =>
          i === 0 ||
          rows[i - 1].innings !== ball.innings ||
          rows[i - 1].over !== ball.over,
      )
    : [];
  const playing = synced && !paused && selected < rows.length - 1;
  function toggleReplay() {
    if (selected === rows.length - 1) {
      const start = overStarts.at(-1);
      onSeek(start.seq === current.seq ? rows[selected - 1].seq : start.seq, {
        play: true,
      });
    } else {
      toggle();
    }
  }
  return (
    <div className={showOverJump ? "stack replay-controls" : "stack"}>
      {showOverJump && !synced && (
        <MatchVideo
          key={videoKey}
          playerUrl={playerUrl}
          videoKey={videoKey}
          liveVideoStatus={liveVideoStatus}
          onScoreReplay={
            canSeek && rows.length > 1
              ? () => onSeek(rows[0].seq, { play: true, replayOnly: true })
              : undefined
          }
        />
      )}
      {showOverJump && synced && (
        <div className="replay-availability">
          <strong>Ball-by-ball replay</strong>
          <button
            className="fan-action"
            onClick={() =>
              onSeek(rows[0].seq, { play: true, replayOnly: true })
            }
            disabled={!canSeek}
          >
            Replay score from the start
          </button>
        </div>
      )}
      {(!showOverJump || synced) && (
        <div
          className={"replay-score" + (showOverJump ? " replay-preview" : "")}
        >
          <span>
            Innings {current.innings} · Ball {current.label}
          </span>
          <strong>{scoreText(current.scoreAfter)}</strong>
          {showOverJump && (
            <div className="replay-event">
              <h3>
                {current.bowler} to {current.striker}
              </h3>
              <p>{current.commentary || "Commentary pending."}</p>
            </div>
          )}
          {showOverJump && toggle && (
            <button
              className="replay-toggle"
              disabled={!canSeek || rows.length < 2}
              onClick={toggleReplay}
              aria-label={playing ? "Pause score replay" : "Play score replay"}
            >
              {playing ? <Pause size={26} /> : <Play size={26} />}
            </button>
          )}
        </div>
      )}
      {watchUrl && (
        <div className="replay-broadcaster">
          <a
            className="telecast-link"
            href={watchUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            {watchLabel || "Open broadcaster"}
          </a>
        </div>
      )}
      <label>
        Replay position
        <input
          type="range"
          value={selected}
          min={0}
          max={rows.length - 1}
          disabled={!canSeek || rows.length === 1}
          aria-valuetext={
            "Innings " + current.innings + ", ball " + current.label
          }
          onChange={(e) => onSeek(rows[Number(e.target.value)].seq)}
        />
      </label>
      {showOverJump && (
        <label>
          Jump to over
          <select
            value={current.innings + ":" + current.over}
            disabled={!canSeek}
            onChange={(e) => {
              const first = overStarts.find(
                (ball) => ball.innings + ":" + ball.over === e.target.value,
              );
              if (first) onSeek(first.seq);
            }}
          >
            {overStarts.map((ball) => (
              <option key={ball.seq} value={ball.innings + ":" + ball.over}>
                Innings {ball.innings} · Over {ball.over}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="fan-buttons">
        <button
          className="fan-action"
          disabled={!canSeek || selected === 0}
          onClick={() => onSeek(rows[selected - 1].seq)}
        >
          Previous ball
        </button>
        <button
          className="fan-action"
          disabled={!canSeek || selected >= rows.length - 1}
          onClick={() => onSeek(rows[selected + 1].seq)}
        >
          Next ball
        </button>
        {showOverJump && synced && toggle && (
          <button className="fan-action" onClick={live}>
            <Radio size={16} /> Back to video
          </button>
        )}
      </div>
      {!canSeek && (
        <p className="muted">Your room host controls the scorecard.</p>
      )}
      {showOverJump && (
        <section className="card replay-deliveries">
          <div className="cardtitle">
            <History size={20} aria-hidden="true" />
            <h2>Replay timeline</h2>
          </div>
          {rows
            .slice(Math.max(0, selected - 3), selected + 1)
            .reverse()
            .map((ball) => (
              <button
                key={ball.seq}
                className="replay-delivery"
                aria-current={ball.seq === current.seq ? "true" : undefined}
                disabled={!canSeek}
                onClick={() => onSeek(ball.seq)}
              >
                <strong>{ball.label}</strong>
                <span>
                  {ball.commentary || `${ball.bowler} to ${ball.striker}`}
                </span>
                <strong>
                  {ball.scoreAfter.runs}/{ball.scoreAfter.wickets}
                </strong>
              </button>
            ))}
        </section>
      )}
      <details
        className="card replay-markers"
        open={showOverJump ? undefined : true}
      >
        <summary>Key moments ({marks.length})</summary>
        <div className="fan-scroll" aria-label="Replay markers">
          {marks.length ? (
            marks.map(({ ball, tags }) => (
              <button
                key={ball.seq}
                type="button"
                className="moment"
                aria-current={ball.seq === current.seq ? "true" : undefined}
                disabled={!canSeek}
                onClick={() => onSeek(ball.seq)}
              >
                <Play size={14} />
                <span>
                  <strong>{tags.join(" · ")}</strong>
                  <small>
                    Innings {ball.innings} · Ball {ball.label}
                  </small>
                </span>
                {showOverJump && <b>{scoreText(ball.scoreAfter)}</b>}
              </button>
            ))
          ) : (
            <p className="muted">
              No wickets, boundaries, or innings changes in this view.
            </p>
          )}
        </div>
      </details>
    </div>
  );
}

export function CatchUp({ rows, previous, count, onReplay }) {
  const groups = recapInnings(rows, previous);
  const marks = deliveryMarks(rows);
  const chosen = marks.length
    ? marks.slice(-12)
    : rows.slice(-6).map((ball) => ({ ball, tags: [] }));
  return (
    <div className="stack">
      <div className="fan-stat-grid">
        <div>
          <strong>{count}</strong>
          <span>Missed deliveries</span>
        </div>
        <div>
          <strong>{rows.filter((b) => b.wicket).length}</strong>
          <span>Wickets in recap</span>
        </div>
        <div>
          <strong>
            {rows.filter((b) => [4, 6].includes(b.batRuns)).length}
          </strong>
          <span>Boundaries in recap</span>
        </div>
      </div>
      {rows.length < count && (
        <p className="muted">Showing the {rows.length} available deliveries.</p>
      )}
      {groups.map((entry) => (
        <div key={entry.key} className="receipt">
          <strong>
            {entry.team} · Innings {entry.innings}
          </strong>
          <p>
            {scoreText(entry.before)} → {scoreText(entry.after)}
          </p>
        </div>
      ))}
      <div className="fan-scroll">
        {chosen.map(({ ball, tags }) => (
          <button
            key={ball.seq}
            className="moment"
            onClick={() => onReplay(ball.seq)}
          >
            <Play size={14} />
            <span>
              <strong>
                {tags.join(" · ") || "Delivery"} · {ball.label}
              </strong>
              <small>{ball.commentary}</small>
            </span>
            <ChevronRight size={15} />
          </button>
        ))}
      </div>
      {rows.length > 0 && (
        <Action icon={Play} onClick={() => onReplay(rows[0].seq)}>
          Replay from the first missed ball
        </Action>
      )}
    </div>
  );
}

export function DeliveryExplanation({ ball, previous, ask }) {
  if (!ball) return <p className="muted">This delivery is unavailable.</p>;
  return (
    <div className="stack">
      <div className="replay-score">
        <span>
          {ball.bowler} to {ball.striker} · Ball {ball.label}
        </span>
        <strong>{scoreText(ball.scoreAfter)}</strong>
      </div>
      <ul className="delivery-facts">
        {explainDelivery(ball, previous).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <Action icon={CircleHelp} onClick={() => ask(ball.seq)}>
        Ask a follow-up
      </Action>
    </div>
  );
}

const kickoff = (value) =>
  new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));

export function ArchiveScorecard({ fixture }) {
  return (
    <div className="scorecard archive-score">
      {fixture.summary && <p className="muted">{fixture.summary}</p>}
      {fixture.innings.length ? (
        fixture.innings.map((inning, i) => (
          <div key={i} className="rank">
            <b>{inning.team}</b>
            <strong>
              {inning.runs}/{inning.wickets} · {inning.overs} ov
            </strong>
          </div>
        ))
      ) : (
        <p className="muted">The provider did not return innings totals.</p>
      )}
      {fixture.batting?.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Batter</th>
              <th>Innings</th>
              <th>Runs</th>
              <th>Balls</th>
            </tr>
          </thead>
          <tbody>
            {fixture.batting.map((r, i) => (
              <tr key={i}>
                <td>{r.name}</td>
                <td>{r.inning?.replace(/^S/, "") || "—"}</td>
                <td>{r.runs}</td>
                <td>{r.balls ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {fixture.bowling?.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Bowler</th>
              <th>Innings</th>
              <th>Overs</th>
              <th>Runs</th>
              <th>Wickets</th>
            </tr>
          </thead>
          <tbody>
            {fixture.bowling.map((r, i) => (
              <tr key={i}>
                <td>{r.name}</td>
                <td>{r.inning?.replace(/^S/, "") || "—"}</td>
                <td>{r.overs ?? "—"}</td>
                <td>{r.runs ?? "—"}</td>
                <td>{r.wickets}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export function calendarFile(fixtures) {
  const timestamp = (time) =>
    time
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(/\.\d{3}/, "");
  const escape = (value) =>
    value.replace(/[\\,;]/g, "\\$&").replace(/\r?\n/g, "\\n");
  const events = [fixtures].flat()
    .filter((fixture) => Number.isFinite(Date.parse(fixture.startsAt)))
    .flatMap((fixture) => [
      "BEGIN:VEVENT",
      "UID:fixture-" + escape(fixture.id) + "@krikbuzz-live",
      "DTSTAMP:" + timestamp(new Date()),
      "DTSTART:" + timestamp(new Date(fixture.startsAt)),
      "SUMMARY:" + escape(fixture.home + " vs " + fixture.away),
      "LOCATION:" + escape(fixture.venue || ""),
      "END:VEVENT",
    ]);
  if (!events.length) return null;
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Krikbuzz Live//Cricket fixtures//EN",
    ...events,
    "END:VCALENDAR",
  ];
  return (
    "data:text/calendar;charset=utf-8," +
    encodeURIComponent(lines.join("\r\n") + "\r\n")
  );
}

export function MatchCalendar({ liveMatch }) {
  const [calendar, setCalendar] = useState(null);
  const [filter, setFilter] = useState("Upcoming");
  const [opened, setOpened] = useState(null);
  const [details, setDetails] = useState(null);
  const [error, setError] = useState("");
  const [detailError, setDetailError] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!apiMode) return;
    const request = new AbortController();
    api("match-calendar", { signal: request.signal })
      .then((d) => {
        setCalendar(d);
        setError("");
      })
      .catch((e) => {
        if (!request.signal.aborted) setError(e.message);
      });
    return () => request.abort();
  }, [retry]);
  useEffect(() => {
    if (!opened) return;
    const request = new AbortController();
    api("match-calendar/" + opened + "/scorecard", { signal: request.signal })
      .then(setDetails)
      .catch((e) => {
        if (!request.signal.aborted) setDetailError(e.message);
      });
    return () => request.abort();
  }, [opened]);

  if (!apiMode)
    return (
      <p className="muted">
        <a href="?page=fixtures">Open the simulation fixture schedule</a>.
      </p>
    );
  if (!calendar && !error) return <p role="status">Loading fixtures…</p>;
  if (error || ["unavailable", "unconfigured"].includes(calendar?.status))
    return (
      <div className="stack">
        <p role="status">
          {error ||
            (calendar.status === "unconfigured"
              ? "The Sportmonks calendar is awaiting setup."
              : "Sportmonks fixtures are temporarily unavailable.")}
        </p>
        <Action icon={CalendarDays} onClick={() => setRetry((n) => n + 1)}>
          Retry calendar
        </Action>
      </div>
    );

  const complete = filter === "Results";
  const results = calendar.fixtures
    .filter((fixture) => complete
      ? fixture.status === "Finished"
      : fixture.status !== "Finished" && Date.parse(fixture.startsAt) > Date.now())
    .sort((a, b) => (Date.parse(a.startsAt) - Date.parse(b.startsAt)) * (complete ? -1 : 1));
  return (
    <div className="stack">
      {liveMatch?.status === "live" && (
        <a className="fan-action" href="?match=live">
          <Radio size={16} /> Watch {liveMatch.name}
        </a>
      )}
      {calendar.status === "stale" && (
        <p className="muted">Showing the last available fixture list.</p>
      )}
      <div className="seg" aria-label="Calendar view">
        {["Upcoming", "Results"].map((item) => (
          <button
            key={item}
            className={filter === item ? "chosen" : ""}
            aria-pressed={filter === item}
            onClick={() => {
              setFilter(item);
              setOpened(null);
            }}
          >
            {item}
          </button>
        ))}
      </div>
      <div className="fan-scroll calendar-results">
        {results.map((fixture) => (
          <article className="fixture-row" key={fixture.id}>
            <div className="fixture-info">
              <p className="muted">{fixture.league} · {kickoff(fixture.startsAt)}</p>
              <h3>{fixture.home} vs {fixture.away}</h3>
              {fixture.venue && <p className="muted">{fixture.venue}</p>}
            </div>
            {complete && (
              <>
                <button
                  className="fan-action"
                  aria-expanded={opened === fixture.id}
                  onClick={() => {
                    setDetails(null);
                    setDetailError("");
                    setOpened(opened === fixture.id ? null : fixture.id);
                  }}
                >
                  {opened === fixture.id ? "Close scorecard" : "Open scorecard"}
                </button>
                {opened === fixture.id && (
                  <>
                    <ArchiveScorecard fixture={details?.id === opened ? details : fixture} />
                    {detailError && <p role="status" className="muted">{detailError}</p>}
                  </>
                )}
              </>
            )}
          </article>
        ))}
        {!results.length && (
          <p className="muted">
            {complete
              ? "No recent results in the provider’s current coverage."
              : "No upcoming T20 fixtures in the provider’s current coverage."}
          </p>
        )}
      </div>
    </div>
  );
}
export function WatchRoomPanel({
  room,
  messages,
  code,
  user,
  seq,
  ready,
  matchId,
  error,
  create,
  sendMessage,
  leave,
  signIn,
}) {
  const [text, setText] = useState("");
  const [toast, setToast] = useState("");
  const [busy, setBusy] = useState(false);
  const invite =
    location.origin +
    "/?match=" +
    encodeURIComponent(matchId) +
    "#room=" +
    code;
  const run = async (action) => {
    setBusy(true);
    setToast("");
    try {
      await action();
    } catch (e) {
      setToast(e.message);
    } finally {
      setBusy(false);
    }
  };
  if (!apiMode)
    return (
      <p className="muted">Connect to the match service to start a room.</p>
    );
  if (!user)
    return (
      <div className="stack">
        <p>
          Sign in to {code ? "join this room" : "create an invite-only room"}.
        </p>
        <Action icon={Users} onClick={signIn}>
          Sign in
        </Action>
      </div>
    );
  if (!code)
    return (
      <div className="stack">
        <p>
          Invite friends to follow your scorecard. Room messages stay hidden
          until the host reaches their delivery.
        </p>
        <Action
          icon={Users}
          disabled={busy || !seq}
          onClick={() => run(create)}
        >
          Start watch room
        </Action>
        {toast && <p role="status">{toast}</p>}
      </div>
    );
  return (
    <div className="stack">
      {room && (
        <p>
          {room.host
            ? "You are hosting this room."
            : "Following " + room.hostName + "."}{" "}
          {room.host &&
            "Use the replay timeline or Next ball to move everyone together."}
        </p>
      )}
      {error ? (
        <p role="alert">{error}</p>
      ) : (
        !room && <p role="status">Joining watch room…</p>
      )}
      <label>
        Invite link
        <input value={invite} readOnly />
      </label>
      <div className="fan-buttons">
        <Action
          icon={Link2}
          onClick={() =>
            run(async () => {
              await navigator.clipboard.writeText(invite);
              setToast("Invite copied.");
            })
          }
        >
          Copy invite
        </Action>
        <button className="fan-action" onClick={leave}>
          Leave room
        </button>
      </div>
      {room && (
        <>
          <div className="chatlog" aria-label="Watch room messages">
            {messages.map((message) => (
              <div className="chatitem" key={message._id}>
                <div>
                  <b>{message.name}</b>
                  <p>{message.text}</p>
                </div>
              </div>
            ))}
            {!messages.length && (
              <p className="muted">No visible messages at this delivery.</p>
            )}
          </div>
          <form
            className="inlineform"
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                await sendMessage(text.trim());
                setText("");
              });
            }}
          >
            <input
              aria-label="Room message"
              maxLength={300}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <button
              className="primary"
              disabled={!text.trim() || busy || !ready}
            >
              Send
            </button>
          </form>
        </>
      )}
      {toast && <p role="status">{toast}</p>}
    </div>
  );
}

export function WicketAlerts({ match, ball, user, signIn, archived, locked }) {
  const [spoilerFree, setSpoilerFree] = useState(
    () => readWicketAlerts(match, user?.id)?.spoilerFree ?? true,
  );
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const alertsPath = "matches/" + encodeURIComponent(match) + "/wicket-alerts";
  const supported =
    typeof Notification !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    import.meta.env.PROD;
  async function testAlert() {
    setBusy(true);
    setFeedback("");
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      const subscription = await registration?.pushManager.getSubscription();
      if (!subscription || Notification.permission !== "granted")
        throw Error("Enable alerts on this device before testing.");
      const { delaySeconds } = await api(alertsPath + "/test", {
        body: { endpoint: subscription.endpoint },
      });
      setFeedback(`Close this tab now. A test alert will be sent in ${delaySeconds} seconds.`);
    } catch (error) {
      setFeedback(error.message);
    } finally {
      setBusy(false);
    }
  }
  async function update(subscribe) {
    setBusy(true);
    setFeedback("");
    try {
      if (subscribe && (await Notification.requestPermission()) !== "granted")
        throw Error(
          "Allow notifications in your browser to receive wicket alerts.",
        );
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg?.active)
        throw Error(
          "The notification service is still starting. Try again shortly.",
        );
      let sub = await reg.pushManager.getSubscription();
      if (!subscribe) {
        if (sub)
          await api(alertsPath + "/stop", {
            body: { endpoint: sub.endpoint },
          });
        saveWicketAlerts(match, user.id, null);
        setFeedback("Wicket alerts stopped for this match on this device.");
        return;
      }
      if (!sub) {
        const { publicKey } = await api("wicket-alerts/key");
        const raw = publicKey.replace(/-/g, "+").replace(/_/g, "/");
        const bytes = Uint8Array.from(atob(raw), (char) => char.charCodeAt(0));
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: bytes,
        });
      }
      const payload = sub.toJSON();
      const preference = await api(alertsPath, {
        body: { endpoint: payload.endpoint, keys: payload.keys, spoilerFree },
      });
      saveWicketAlerts(match, user.id, { ...preference, spoilerFree });
      setFeedback("Wicket alerts enabled for this match on this device.");
    } catch (e) {
      setFeedback(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="stack">
      <p>
        {match === "demo"
          ? "Follow wicket alerts for the simulated match."
          : "Get a browser notification when a wicket falls in this match."}
      </p>
      {!apiMode || !supported ? (
        <p className="muted">
          Use the deployed site in a browser with Web Push support.
        </p>
      ) : !user ? (
        <Action icon={Bell} onClick={signIn}>
          Sign in to manage alerts
        </Action>
      ) : (
        <>
          <label className="fan-check">
            <input
              type="checkbox"
              checked={spoilerFree}
              onChange={(e) => setSpoilerFree(e.target.checked)}
            />{" "}
            Hide wicket and score details
          </label>
          <div className="fan-buttons">
            <Action
              icon={Bell}
              disabled={busy || archived || !ball || (locked && !spoilerFree)}
              onClick={() => update(true)}
            >
              Enable or update alerts
            </Action>
            <button
              className="fan-action"
              disabled={busy}
              onClick={() => update(false)}
            >
              Stop alerts
            </button>
            <button className="fan-action" disabled={busy} onClick={testAlert}>
              Test closed-app alert
            </button>
          </div>
          {archived && (
            <p className="muted">
              This match has ended. You can still turn off its alerts.
            </p>
          )}
        </>
      )}
      {feedback && <p role="status">{feedback}</p>}
    </div>
  );
}

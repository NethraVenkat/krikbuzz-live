import React, { useEffect, useRef, useState } from "react";
import {
  X,
  ArrowRight,
  Send,
  Radio,
  ChevronRight,
  Trophy,
  Target,
  Sparkles,
  LockKeyhole,
  MessageCircle,
  Check,
  FastForward,
  Mic,
  ChartNoAxesColumn,
} from "lucide-react";
import {
  batters,
  bowlingFigures,
  ballAt,
  bucket,
  buckets,
  award,
  overs,
  read,
  save,
  clubs,
  askAt,
} from "./match.js";
import { api, apiMode, prefix, setToken, demoHead } from "./transport.js";

export function Dialog({ title, children, close }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current,
      previous = document.activeElement;
    el.showModal();
    return () => {
      el.close();
      previous?.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
      aria-label={title}
    >
      <div className="dialogbody">
        <div className="panelhead">
          <h2>{title}</h2>
          <button className="icon" aria-label="Close dialog" onClick={close}>
            <X size={19} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
export function Auth({ done }) {
  const [mode, setMode] = useState("login"),
    [error, err] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const signup = mode === "signup",
    reset = mode === "reset-password";
  const changeMode = (next) => {
    setMode(next);
    err("");
    setMessage("");
  };
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    err("");
    setMessage("");
    const data = Object.fromEntries(new FormData(e.currentTarget));
    try {
      if (apiMode) {
        const res = await api("auth/" + mode, {
          body: data,
        });
        if (reset) {
          setMessage(
            "If this email has an account, Firebase will send a password reset link.",
          );
          return;
        }
        setToken(res.token);
        done(res.user);
      } else {
        const name = data.name.trim();
        if (!name) throw Error("Enter a display name.");
        done({ name, id: name.toLowerCase() });
      }
    } catch (x) {
      err(x.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="stack">
      <p className="muted">
        {apiMode
          ? reset
            ? "Enter the email address you used for your fan account."
            : "Sign in to join the conversation and make a prediction."
          : "Choose a display name for this local demo. Your picks and messages are saved in this browser."}
      </p>
      {(!apiMode || signup) && (
        <label>
          Display name
          <input name="name" required maxLength="32" autoComplete="nickname" />
        </label>
      )}
      {apiMode && (
        <>
          <label>
            Email
            <input name="email" type="email" required autoComplete="email" />
          </label>
          {!reset && (
            <label>
              Password
              <input
                type="password"
                name="password"
                required
                minLength={signup ? 6 : undefined}
                maxLength={256}
                autoComplete={signup ? "new-password" : "current-password"}
              />
            </label>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      <button className="primary" disabled={busy}>
        {busy
          ? "Please wait…"
          : apiMode
            ? reset
              ? "Send reset link"
              : signup
                ? "Create account"
                : "Sign in"
            : "Join demo"}{" "}
        <ArrowRight size={16} />
      </button>
      {apiMode && (
        <>
          <button
            type="button"
            className="link"
            disabled={busy}
            onClick={() => changeMode(mode === "login" ? "signup" : "login")}
          >
            {mode === "login" ? "Create an account" : "Use an existing account"}
          </button>
          {mode === "login" && (
            <button
              type="button"
              className="link"
              disabled={busy}
              onClick={() => changeMode("reset-password")}
            >
              Forgot password?
            </button>
          )}
        </>
      )}
    </form>
  );
}
export function Sync({ balls, onSync }) {
  const [innings, setInnings] = useState(balls.at(-1)?.innings),
    [selected, set] = useState("");
  const group = balls.filter((b) => b.innings === Number(innings));
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        onSync(Number(selected));
      }}
    >
      <div className="syncillustration">
        <Radio size={50} />
      </div>
      <p>
        Choose the last delivery you saw on your screen. Scores and commentary
        will follow from that moment.
      </p>
      <label>
        Innings
        <select
          value={innings}
          onChange={(e) => {
            setInnings(+e.target.value);
            set("");
          }}
        >
          {[...new Set(balls.map((b) => b.innings))].map((i) => (
            <option key={i} value={i}>
              Innings {i}
            </option>
          ))}
        </select>
      </label>
      <label>
        Delivery on your screen
        <select required value={selected} onChange={(e) => set(e.target.value)}>
          <option value="">Choose a delivery</option>
          {group.map((b, i) => (
            <option key={b.seq} value={b.seq}>
              Over {b.label} · delivery {i + 1}
            </option>
          ))}
        </select>
      </label>
      <button className="primary" disabled={!selected}>
        I just saw this ball <Check size={16} />
      </button>
    </form>
  );
}
export function Ask({ balls, online = true }) {
  const [q, setQ] = useState(""),
    [answer, setAnswer] = useState(null),
    [busy, setBusy] = useState(false),
    [voice, setVoice] = useState(""),
    [preview, setPreview] = useState(""),
    [voiceError, setVoiceError] = useState(""),
    [askError, setAskError] = useState("");
  const recognition = useRef(null);
  const request = useRef(null);
  const listening = !!voice;
  const SpeechRecognition =
    window.SpeechRecognition || window.webkitSpeechRecognition;
  useEffect(
    () => () => {
      const active = recognition.current;
      recognition.current = null;
      active?.abort();
      request.current?.abort();
    },
    [],
  );
  const b = balls.at(-1);
  function dictate() {
    if (recognition.current) {
      try {
        recognition.current.stop();
        if (recognition.current) setVoice("finishing");
      } catch {
        cancelDictation();
        setVoiceError("Dictation stopped. You can type your question.");
      }
      return;
    }
    let session;
    try {
      session = new SpeechRecognition();
    } catch {
      setVoiceError("Speech recognition is unavailable. You can type your question.");
      return;
    }
    recognition.current = session;
    session.lang = navigator.language || "en";
    session.interimResults = true;
    let finalTranscript = "";
    session.onresult = (event) => {
      if (recognition.current !== session) return;
      const results = Array.from(event.results);
      const transcript = (items) =>
        items.map((item) => item[0]?.transcript?.trim()).filter(Boolean).join(" ").slice(0, 300);
      finalTranscript = transcript(results.filter((item) => item.isFinal));
      setPreview(transcript(results));
    };
    session.onerror = (event) => {
      if (recognition.current !== session) return;
      cancelDictation();
      if (["not-allowed", "service-not-allowed"].includes(event.error))
        setVoiceError(
          "Microphone access is disabled. You can type your question.",
        );
      else if (event.error === "network")
        setVoiceError("Voice input lost its connection. You can type your question.");
      else if (event.error !== "aborted")
        setVoiceError(
          "Speech recognition didn’t capture a question. Try again or type it.",
        );
    };
    session.onend = () => {
      if (recognition.current !== session) return;
      recognition.current = null;
      setVoice("");
      setPreview("");
      if (finalTranscript) {
        setQ(finalTranscript);
        setAnswer(null);
        setAskError("");
      } else {
        setVoiceError("No speech was transcribed. Try again or type your question.");
      }
    };
    setVoiceError("");
    try {
      setVoice("listening");
      session.start();
    } catch {
      recognition.current = null;
      setVoice("");
      setVoiceError(
        "Speech recognition is unavailable. You can type your question.",
      );
    }
  }
  function cancelDictation() {
    const session = recognition.current;
    recognition.current = null;
    setVoice("");
    setPreview("");
    session?.abort();
  }
  async function ask(question) {
    const text = question.trim();
    if (!text || request.current || recognition.current || !b) return;
    const controller = new AbortController();
    request.current = controller;
    setQ(text);
    setAskError("");
    setAnswer(null);
    setBusy(true);
    const label =
      "Innings " +
      b.innings +
      " · " +
      overs(b.scoreAfter.legalBalls) +
      " overs";
    try {
      const saved = apiMode && !online;
      const result = apiMode && !saved
        ? (
            await api("matches/demo/ask", {
              body: { question: text, asOfSeq: b.seq },
              signal: controller.signal,
            })
          ).answer
        : askAt(text, balls);
      if (!controller.signal.aborted) setAnswer({ text: result, label, saved });
    } catch (e) {
      if (!controller.signal.aborted) {
        if (e instanceof TypeError || e.status >= 500)
          setAnswer({ text: askAt(text, balls), label, saved: true });
        else setAskError(e.message);
      }
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <div className="stack">
      <div className="askbadge">
        <Sparkles size={22} />
      </div>
      <p className="muted">
        {apiMode
          ? "Answers use the match at your viewing position."
          : "Explore the local match records. Demo answers use the deliveries at your viewing position."}
      </p>
      <div className="suggestions">
        {[
          "Who is at the crease?",
          "Who is the top scorer?",
          apiMode ? "How many extras?" : "How many runs in the last over?",
        ].map((x) => (
          <button disabled={busy || listening} key={x} onClick={() => ask(x)}>
            {x}
            <ChevronRight size={15} />
          </button>
        ))}
      </div>
      <form
        className="inlineform"
        onSubmit={(e) => {
          e.preventDefault();
          ask(q);
        }}
      >
        <input
          aria-label="Your match question"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setAnswer(null);
            setAskError("");
          }}
          placeholder="Ask about the match…"
          maxLength={300}
          readOnly={listening}
        />
        {SpeechRecognition && (
          <button
            type="button"
            className="fan-action"
            aria-label={listening ? "Stop dictation" : "Dictate question"}
            aria-pressed={listening}
            onClick={dictate}
            disabled={busy || !online || voice === "finishing"}
          >
            <Mic size={17} aria-hidden="true" />
          </button>
        )}
        <button
          className="primary"
          aria-label="Ask question"
          disabled={busy || listening || !q.trim()}
        >
          <Send size={16} />
        </button>
      </form>
      {listening && (
        <div className="fan-buttons">
          <p role="status">{voice === "finishing" ? "Finishing dictation…" : "Listening for your question…"}</p>
          <button className="fan-action" type="button" onClick={cancelDictation}>
            Cancel dictation
          </button>
        </div>
      )}
      {preview && <p className="muted">{preview}</p>}
      {(!SpeechRecognition || !online) && (
        <p className="muted">
          {!online
            ? "Offline · Type a question about the saved scorecard."
            : "Voice input is unavailable in this browser. You can type your question."}
        </p>
      )}
      {voiceError && <p role="status">{voiceError}</p>}
      {askError && <p role="alert">{askError}</p>}
      {busy && <p role="status">Checking the match…</p>}
      {answer && (
        <div className="receipt" role="status">
          <small>{answer.saved ? "Saved scorecard · " : ""}{answer.label}</small>
          <p>{answer.text}</p>
        </div>
      )}
    </div>
  );
}
export function Gate({ live }) {
  return (
    <div className="empty">
      <LockKeyhole />
      <h3>Available in Live</h3>
      <p>Opening this view reveals the current match position.</p>
      <button className="primary" onClick={live}>
        Switch to Live <FastForward size={15} />
      </button>
    </div>
  );
}
export function Scorecard({ balls }) {
  const last = balls.at(-1);
  const [choice, select] = useState(null);
  const innings = choice ?? last.innings;
  const group = balls.filter((b) => b.innings === innings),
    b = group.at(-1);
  const bowling = bowlingFigures(group);
  return (
    <div className="scorecard">
      <div className="seg">
        {[...new Set(balls.map((b) => b.innings))].map((i) => (
          <button
            className={i === innings ? "chosen" : ""}
            key={i}
            onClick={() => select(i)}
          >
            Innings {i}
          </button>
        ))}
      </div>
      {b && (
        <>
          <div className="tabletitle">
            <h3>{b.teamName || clubs[b.team]?.city || b.team} batting</h3>
            <strong>
              {b.scoreAfter.runs}/{b.scoreAfter.wickets}
            </strong>
          </div>
          <table>
            <thead>
              <tr>
                {["Batter", "R", "B", "4s", "6s"].map((x) => (
                  <th key={x}>{x}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {batters(group).map((p) => (
                <tr key={p.name}>
                  <td>
                    {p.name}
                    {b.atCrease.includes(p.name) && " *"}
                  </td>
                  <td>{p.runs}</td>
                  <td>{p.balls}</td>
                  <td>{p.fours}</td>
                  <td>{p.sixes}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="tabletitle">
            <h3>Bowling</h3>
            <small>
              Extras · {group.reduce((n, x) => n + x.totalRuns - x.batRuns, 0)}
            </small>
          </div>
          <table>
            <thead>
              <tr>
                {["Bowler", "O", "M", "R", "W"].map((x) => (
                  <th key={x}>{x}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...bowling].map(([name, v]) => (
                <tr key={name}>
                  <td>{name}</td>
                  <td>{overs(v.legal)}</td>
                  <td>{v.maidens}</td>
                  <td>{v.runs}</td>
                  <td>{v.wickets}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
export function Predict({
  ball,
  balls,
  user,
  login,
  large,
  watchPage,
  event,
  online = true,
  available = true,
}) {
  const [choice, set] = useState(""),
    [records, store] = useState(() =>
      apiMode ? [] : read(prefix + "picks", []),
    ),
    [board, setBoard] = useState([]),
    [error, err] = useState(""),
    [busy, setBusy] = useState(false);
  const next = ball.over + 1,
    key = ball.roundId + "-" + ball.innings + "-" + next;
  useEffect(() => {
    set("");
    err("");
  }, [key]);
  useEffect(() => {
    if (!apiMode) return;
    let active = true;
    api("matches/demo/leaderboard")
      .then((d) => active && setBoard(d.leaderboard))
      .catch((e) => active && err(e.message));
    if (user)
      api("matches/demo/predictions/mine")
        .then((d) => active && store(d.predictions))
        .catch((e) => active && err(e.message));
    return () => {
      active = false;
    };
  }, [user, event?.type === "leaderboard" ? event : null, key]);
  const existing = records.find(
    (p) =>
      p.roundId === ball.roundId &&
      p.innings === ball.innings &&
      p.over === next &&
      p.userId === (user?.id ?? user?.uid),
  );
  async function submit() {
    if (!user) {
      login();
      return;
    }
    if (!choice || busy) return;
    setBusy(true);
    err("");
    try {
      const row = {
        roundId: ball.roundId,
        innings: ball.innings,
        over: next,
        bucket: choice,
        userId: user.id ?? user.uid,
        name: user.name,
      };
      if (apiMode)
        await api("matches/demo/predictions", {
          body: {
            roundId: row.roundId,
            innings: row.innings,
            over: row.over,
            bucket: choice,
          },
        });
      else {
        const latest = ballAt(demoHead());
        if (
          latest.roundId !== row.roundId ||
          latest.innings !== row.innings ||
          latest.over >= next
        )
          throw Error("This over has already started.");
      }
      const fresh = apiMode ? records : read(prefix + "picks", []);
      if (
        !apiMode &&
        fresh.some(
          (p) =>
            p.userId === row.userId &&
            p.roundId === row.roundId &&
            p.innings === row.innings &&
            p.over === row.over,
        )
      )
        throw Error("You already picked this over.");
      const all = [...fresh, row];
      store(all);
      if (!apiMode) save(prefix + "picks", all);
    } catch (e) {
      err(e.message);
    } finally {
      setBusy(false);
    }
  }
  const points = new Map();
  const receipts = [];
  for (const p of records.filter((p) => p.roundId === ball.roundId)) {
    const over = balls.filter(
      (x) => x.innings === p.innings && x.over === p.over,
    );
    const complete = over.filter((x) => x.legal).length === 6;
    const total = over.reduce((n, x) => n + x.totalRuns, 0);
    const ended =
      ball.innings > p.innings ||
      ball.scoreAfter.legalBalls === 120 ||
      ball.scoreAfter.wickets === 10 ||
      (ball.target > 0 && ball.scoreAfter.runs >= ball.target);
    if (user && p.userId === (user.id ?? user.uid)) {
      receipts.push({
        ...p,
        result: complete
          ? total + " runs · +" + award(p.bucket, bucket(total)) + " pts"
          : ended
            ? "Void · innings ended"
            : over.length
              ? "Locked · in play"
              : "Submitted",
      });
    }
    if (complete) {
      points.set(
        p.name,
        (points.get(p.name) ?? 0) + award(p.bucket, bucket(total)),
      );
    }
  }
  const ranks = apiMode
    ? board
    : [...points]
        .sort((a, b) => b[1] - a[1])
        .map(([name, points]) => ({ name, points }));
  const picker = (
    <section className="card prediction">
      <div className="cardtitle">
        <span className="tile amber">
          {watchPage ? <Target size={19} /> : <Trophy size={19} />}
        </span>
        <h2>{large ? "Make your prediction" : watchPage ? "Match predictions" : "Over predictor"}</h2>
      </div>
      {!available ? (
        <p className="muted">
          Predictions are unavailable while the feed is paused or the innings
          has ended.
        </p>
      ) : next > 20 ? (
        <p className="muted">Predictions reopen in the next innings.</p>
      ) : (
        <>
          <p>
            {large ? <>How many runs will be scored in the next over (Over {next})?</> : <>How many runs in <b>over {next}</b>?</>}
          </p>
          <div className="choices">
            {buckets.map((x) => (
              <button
                key={x}
                disabled={!!existing || !online}
                aria-pressed={(existing?.bucket ?? choice) === x}
                className={(existing?.bucket ?? choice) === x ? "chosen" : ""}
                onClick={() => set(x)}
              >
                {x.replace("-", "–")}
              </button>
            ))}
          </div>
          {(large || choice || existing || !online) && (
            <button
              className="picksubmit"
              disabled={!!existing || !choice || busy || !online}
              onClick={submit}
            >
              {existing
                ? "Prediction submitted"
                : !online
                  ? "Offline"
                  : busy
                    ? "Submitting…"
                    : "Submit prediction"}{" "}
              {existing ? <Check size={15} /> : <ArrowRight size={15} />}
            </button>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
  if (!large) return picker;
  const recent = new Map();
  let completed;
  for (const delivery of balls) {
    if (delivery.innings !== ball.innings) continue;
    recent.set(
      delivery.over,
      (recent.get(delivery.over) ?? 0) + delivery.totalRuns,
    );
    if (delivery.legal && delivery.scoreAfter.legalBalls % 6 === 0)
      completed = delivery.over;
  }
  return (
    <div className="picks-grid">
      <div className="picks-column">
        {picker}
        <section className="card match-stats">
          <h2>Match at a glance</h2>
          <div className="fan-stat-grid">
            <div>
              <span>{ball.target ? "Target" : "Runs"}</span>
              <strong>{ball.target || ball.scoreAfter.runs}</strong>
            </div>
            <div>
              <span>{ball.team}</span>
              <strong>{ball.scoreAfter.runs}/{ball.scoreAfter.wickets}</strong>
            </div>
            <div>
              <span>{ball.target ? "Runs needed" : "Wickets"}</span>
              <strong>
                {ball.target
                  ? Math.max(0, ball.target - ball.scoreAfter.runs)
                  : ball.scoreAfter.wickets}
              </strong>
            </div>
            <div>
              <span>Balls left</span>
              <strong>{Math.max(0, 120 - ball.scoreAfter.legalBalls)}</strong>
            </div>
            {ball.target > 0 && (
              <div>
                <span>RRR</span>
                <strong>
                  {ball.scoreAfter.legalBalls < 120
                    ? (6 * Math.max(0, ball.target - ball.scoreAfter.runs) / (120 - ball.scoreAfter.legalBalls)).toFixed(2)
                    : "—"}
                </strong>
              </div>
            )}
          </div>
          <h3>Recent overs</h3>
          <div className="over-totals">
            {[...recent].slice(-6).map(([over, runs]) => (
              <span key={over}>
                Over {over}
                <b>{runs} runs</b>
              </span>
            ))}
          </div>
        </section>
        {receipts.length > 0 && (
          <section className="card">
            <h2>Your predictions</h2>
            {receipts
              .slice()
              .reverse()
              .map((p) => (
                <div className="rank" key={p.innings + "-" + p.over}>
                  <span>
                    Over {p.over} · Picked {p.bucket}
                  </span>
                  <b>{p.result}</b>
                </div>
              ))}
          </section>
        )}
      </div>
      <section className="card standings">
        <div className="cardtitle">
          <span className="tile">
            <ChartNoAxesColumn size={20} />
          </span>
          <h2>Standings</h2>
        </div>
        {ranks.length ? (
          <table>
            <thead>
              <tr>
                <th>Rank</th>
                <th>Fan</th>
                <th>Points</th>
              </tr>
            </thead>
            <tbody>
              {ranks.map((x, i) => (
                <tr key={i}>
                  <td>
                    <b>{i + 1}</b>
                  </td>
                  <td>{x.name}</td>
                  <td>{x.points}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <>
            <p className="muted">
              Standings appear when a predicted over finishes.
            </p>
            {completed && (
              <div className="points-example">
                <h3>How over {completed} would score</h3>
                <p>
                  {recent.get(completed)} runs · Winning bucket{" "}
                  {bucket(recent.get(completed)).replace("-", "–")}
                </p>
                {buckets.map((pick) => (
                  <div className="rank" key={pick}>
                    <span>{pick.replace("-", "–")} runs</span>
                    <b>+{award(pick, bucket(recent.get(completed)))} pts</b>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
        <p className="scoring-rule">Exact bucket +10 · Adjacent bucket +3</p>
      </section>
    </div>
  );
}
export function Chat({ user, login, event, online }) {
  const log = useRef(null);
  const [items, setItems] = useState(() =>
      apiMode ? [] : read(prefix + "chat", []),
    ),
    [draft, setDraft] = useState(""),
    [err, error] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    if (apiMode)
      api("matches/demo/chat")
        .then((x) => active && setItems(x.messages))
        .catch((e) => active && error(e.message));
    else {
      const sync = () => setItems(read(prefix + "chat", []));
      window.addEventListener("storage", sync);
      return () => window.removeEventListener("storage", sync);
    }
    return () => {
      active = false;
    };
  }, [event?.type === "chat" ? event : null, online]);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [items.at(-1)?.id]);
  async function send(e) {
    e.preventDefault();
    const message = draft.trim();
    if (!message || busy || !online) return;
    if (!user) {
      login();
      return;
    }
    setBusy(true);
    error("");
    try {
      if (apiMode) {
        const d = await api("matches/demo/chat", {
          body: { text: message },
        });
        if (d.message?.id)
          setItems((old) => [
            ...old.filter((x) => x.id !== d.message.id),
            d.message,
          ]);
      } else {
        const existing = read(prefix + "chat", []);
        if (
          existing.filter(
            (x) => x.userId === user.id && Date.now() - x.time < 10000,
          ).length >= 5
        )
          throw Error("Five messages sent. Try again in a few seconds.");
        const all = [
          ...existing,
          {
            id: crypto.randomUUID(),
            name: user.name,
            userId: user.id,
            text: message,
            time: Date.now(),
          },
        ].slice(-120);
        save(prefix + "chat", all);
        setItems(all);
      }
      setDraft((current) => current.trim() === message ? "" : current);
    } catch (e) {
      error(e.status === 503 ? "Chat moderation is temporarily unavailable. Your message is still here. Try sending it again shortly." : e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={items.length ? "card chat" : "card chat chat-empty"}>
      <div className="cardtitle">
        <MessageCircle size={22} />
        <h2>{online ? "Live chat" : "Fan chat"}</h2>
        <span className="chat-count">
          {items.length} {items.length === 1 ? "message" : "messages"}
        </span>
      </div>
      <div className="chatlog" ref={log} role="log" aria-label="Fan messages">
        {items.length ? (
          items.map((m) => (
            <div className="chatitem" key={m.id}>
              <span className="avatar">{(m.name ?? "Fan")[0]}</span>
              <div>
                <b>{m.name ?? "Fan"}</b>
                {m.time && (
                  <time>
                    {new Date(m.time).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </time>
                )}
                <p>{m.text}</p>
              </div>
            </div>
          ))
        ) : (
          <div className="empty">
            <MessageCircle />
            <p>Start the conversation about this over.</p>
          </div>
        )}
      </div>
      <form className="inlineform" onSubmit={send}>
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={400}
          placeholder="Type a message…"
          aria-label="Chat message"
        />
        <button
          className="primary"
          disabled={busy || !online || !draft.trim()}
          aria-label="Send message"
        >
          <Send size={16} /> Send
        </button>
      </form>
      {err && <p role="alert">{err}</p>}
    </section>
  );
}

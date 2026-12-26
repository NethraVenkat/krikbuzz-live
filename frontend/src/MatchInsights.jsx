import React, { useEffect, useState } from "react";
import { Activity, ChevronRight, Sparkles } from "lucide-react";
import { api, apiMode } from "./transport.js";
import { overs } from "./match.js";

export function ChaseTrend({ balls, inspect }) {
  const last = balls.at(-1);
  if (!last?.target) return null;
  const checkpoints = balls.filter(
    (ball) => ball.legal && ball.scoreAfter.legalBalls % 6 === 0,
  );
  if (checkpoints.at(-1)?.seq !== last.seq) checkpoints.push(last);
  const points = checkpoints.slice(-7).map((ball) => {
    const { runs, legalBalls } = ball.scoreAfter;
    const remaining = 120 - legalBalls;
    return {
      seq: ball.seq,
      over: overs(legalBalls),
      rate:
        runs >= ball.target
          ? 0
          : remaining
            ? (6 * (ball.target - runs)) / remaining
            : null,
    };
  });
  const peak = Math.max(1, ...points.map((point) => point.rate ?? 0));
  return (
    <section className="card insight">
      <div className="cardtitle">
        <Activity size={20} />
        <h2>Chase pressure</h2>
      </div>
      <p className="muted">
        Runs needed per over at recent checkpoints. Select one to ask what
        changed.
      </p>
      <div className="pressure-bars">
        {points.map((point) => (
          <button
            key={point.seq}
            onClick={() => inspect(point.seq)}
            aria-label={
              point.over +
              " overs, " +
              (point.rate === null
                ? "chase finished"
                : point.rate.toFixed(2) + " runs per over")
            }
          >
            <strong>{point.rate?.toFixed(2) ?? "—"}</strong>
            <span className="pressure-track" aria-hidden="true">
              <i
                style={{
                  height: Math.max(3, ((point.rate ?? 0) / peak) * 100) + "%",
                }}
              />
            </span>
            <small>{point.over}</small>
          </button>
        ))}
      </div>
    </section>
  );
}

export function InningsHighlights({ roundId, seq, revision, event, inspect }) {
  const [result, setResult] = useState(null);
  const summaryEvent = event?.type === "summary" ? event.seq : 0;
  useEffect(() => {
    if (!apiMode || !seq) return;
    const controller = new AbortController();
    api("matches/demo/summaries?asOfSeq=" + seq, { signal: controller.signal })
      .then((data) =>
        setResult({ roundId, seq, revision, items: data.summaries }),
      )
      .catch(() => {});
    return () => controller.abort();
  }, [roundId, seq, revision, summaryEvent]);
  const items =
    result?.roundId === roundId &&
    result.revision === revision &&
    result.seq <= seq
      ? result.items.filter((summary) => summary.asOfSeq <= seq)
      : [];
  if (!items.length) return null;
  return (
    <section className="card insight">
      <div className="cardtitle">
        <Sparkles size={20} />
        <h2>The innings in three moments</h2>
      </div>
      {items.map((summary) => (
        <div className="innings-insight" key={summary.asOfSeq}>
          <h3>Innings {summary.innings}</h3>
          <p>{summary.headline}</p>
          {summary.highlights.map((moment, i) => (
            <button
              className="moment"
              key={i}
              onClick={() => inspect(moment.seq)}
            >
              <span>{moment.text}</span>
              <ChevronRight size={16} />
            </button>
          ))}
        </div>
      ))}
    </section>
  );
}

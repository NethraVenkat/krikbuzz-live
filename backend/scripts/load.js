import { WebSocket } from "ws";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

export async function measure(origin, count = 100, clients = 50) {
  const read = async (path) => {
    const r = await fetch(origin + path);
    if (!r.ok) throw Error("HTTP " + r.status);
    return r.json();
  };
  const demoSeq = async () => {
    const demo = (await read("/api/matches")).find(
      (match) => match.id === "demo",
    );
    if (!demo) throw Error("The simulator match is unavailable.");
    return demo.seq;
  };
  let clock;
  for (let i = 0; i < 5; i++) {
    const sent = Date.now();
    const response = await fetch(origin + "/api/health", {
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    const received = Date.now();
    const timestamp = response.headers.get("x-krikbuzz-time");
    await response.arrayBuffer();
    if (response.ok && timestamp && /^\d+$/.test(timestamp)) {
      const rtt = received - sent;
      if (!clock || rtt < clock.rtt)
        clock = { rtt, offset: (received + sent) / 2 - Number(timestamp) };
    }
  }
  const initial = await demoSeq(),
    peers = [],
    rows = [];
  try {
    await Promise.all(
      Array.from({ length: clients }, async (_, i) => {
        const ws = new WebSocket(
          origin.replace(/^http/, "ws") + "/ws?matchId=demo&since=" + initial,
        );
        peers.push(ws);
        rows[i] = [];
        ws.on("message", (data) => {
          const b = JSON.parse(data);
          if (b.type === "ball")
            rows[i].push({
              seq: b.seq,
              latency: Date.now() - Date.parse(b.recordedAt),
              recordedToFanout: Number.isFinite(b.fanoutAt)
                ? b.fanoutAt - Date.parse(b.recordedAt)
                : null,
            });
        });
        ws.on("error", () => {});
        await once(ws, "open");
      }),
    );
    const start = await demoSeq(),
      end = start + count;
    const deadline = Date.now() + count * 3300 + 10000;
    while (
      rows.some((r) => !r.some((b) => b.seq >= end)) &&
      Date.now() < deadline
    )
      await delay(40);
    const actual = (
      await read("/api/matches/demo/balls?since=" + start)
    ).balls.filter((b) => b.seq <= end);
    if (actual.length !== count)
      throw Error("Simulator did not produce the requested deliveries.");
    const latencies = [];
    const fanout = [];
    for (const row of rows) {
      const range = row.filter((b) => b.seq > start && b.seq <= end);
      if (
        range.length !== actual.length ||
        range.some((b, i) => b.seq !== actual[i].seq)
      )
        throw Error("Missing, duplicated or out-of-order delivery.");
      latencies.push(...range.map((b) => b.latency));
      fanout.push(
        ...range.map((b) => b.recordedToFanout).filter(Number.isFinite),
      );
    }
    latencies.sort((a, b) => a - b);
    const quant = (q) => latencies[Math.ceil(q * latencies.length) - 1];
    const report = {
      url: origin,
      clients,
      deliveries: count,
      receipts: latencies.length,
      p50Ms: quant(0.5),
      p95Ms: quant(0.95),
      p99Ms: quant(0.99),
      maxMs: latencies.at(-1),
      ...(clock
        ? {
            estimatedClockAdjustedMaxMs: Math.round(
              latencies.at(-1) - clock.offset,
            ),
            clockUncertaintyMs: Math.ceil(clock.rtt / 2),
          }
        : {}),
      ...(fanout.length ? { maxRecordedToFanoutMs: Math.max(...fanout) } : {}),
      maxBallIntervalMs: actual
        .slice(1)
        .reduce(
          (m, b, i) =>
            Math.max(
              m,
              Date.parse(b.recordedAt) - Date.parse(actual[i].recordedAt),
            ),
          0,
        ),
    };
    console.log(JSON.stringify(report));
    if (report.maxMs >= 1000 || report.maxBallIntervalMs > 3000)
      throw Error("Timing threshold exceeded.");
    return report;
  } finally {
    for (const p of peers) p.terminate();
  }
}
if (import.meta.url === pathToFileURL(process.argv[1]).href)
  await measure(
    process.env.API_ORIGIN || "http://127.0.0.1:3000",
    Number(process.env.LOAD_BALLS || 100),
  );

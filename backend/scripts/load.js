import { WebSocket } from "ws";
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
  async function clockBounds() {
    let low = -Infinity, high = Infinity;
    for (let i = 0; i < 8; i++) {
      const sent = Date.now();
      const response = await fetch(origin + "/api/health", {
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      });
      const received = Date.now();
      const timestamp = response.headers.get("x-krikbuzz-time");
      await response.arrayBuffer();
      if (response.ok && timestamp && /^\d+$/.test(timestamp)) {
        low = Math.max(low, sent - Number(timestamp) - 1);
        high = Math.min(high, received - Number(timestamp) + 1);
      }
    }
    if (!Number.isFinite(low) || !Number.isFinite(high) || low > high)
      throw Error("Cannot establish a consistent server clock bound.");
    return { low, high };
  }
  const before = await clockBounds();
  const initial = await demoSeq(),
    peers = [],
    rows = [];
  try {
    await Promise.all(
      Array.from({ length: clients }, async (_, i) => {
        const ws = new WebSocket(
          origin.replace(/^http/, "ws") + "/ws?matchId=demo&since=" + initial + "&ready=1",
          { handshakeTimeout: 15000 },
        );
        peers.push(ws);
        rows[i] = [];
        const ready = new Promise((resolve, reject) => {
          const timeout = setTimeout(() => reject(Error("WebSocket replay did not finish.")), 15000);
          ws.once("error", (error) => { clearTimeout(timeout); reject(error); });
          ws.once("close", () => { clearTimeout(timeout); reject(Error("Socket closed before replay finished.")); });
          ws.on("message", (data) => {
            const b = JSON.parse(data);
            if (b.type === "ball")
              rows[i].push({
                seq: b.seq,
                latency: Date.now() - Date.parse(b.committedAt),
                recordedToCommit: Date.parse(b.committedAt) - Date.parse(b.recordedAt),
                recordedToFanout: Number.isFinite(b.fanoutAt)
                  ? b.fanoutAt - Date.parse(b.recordedAt)
                  : null,
              });
            if (b.type === "ready") {
              clearTimeout(timeout);
              resolve();
            }
          });
        });
        ws.on("error", () => {});
        await ready;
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
    const after = await clockBounds();
    const clock = {
      low: Math.min(before.low, after.low),
      high: Math.max(before.high, after.high),
    };
    const missing = actual.slice(-3).map((ball) => ball.seq);
    const cursor = missing[0] - 1;
    const reconnect = new WebSocket(
      origin.replace(/^http/, "ws") + "/ws?matchId=demo&ready=1&since=" + cursor,
      { handshakeTimeout: 15000 },
    );
    peers.push(reconnect);
    const recovered = await new Promise((resolve, reject) => {
      const seqs = [];
      const timeout = setTimeout(() => reject(Error("Reconnect did not finish.")), 15000);
      reconnect.on("error", (error) => { clearTimeout(timeout); reject(error); });
      reconnect.once("close", () => { clearTimeout(timeout); reject(Error("Reconnect closed early.")); });
      reconnect.on("message", (data) => {
        const event = JSON.parse(data);
        if (event.type === "ball" && event.seq <= end) seqs.push(event.seq);
        if (event.type === "ready") {
          clearTimeout(timeout);
          resolve(seqs);
        }
      });
    });
    if (JSON.stringify(recovered) !== JSON.stringify(missing))
      throw Error("Reconnect did not replay the exact missed deliveries.");
    const latencies = [];
    const fanout = [];
    for (const row of rows) {
      const range = row.filter((b) => b.seq > start && b.seq <= end);
      if (
        range.length !== actual.length ||
        range.some((b, i) => b.seq !== actual[i].seq || !Number.isFinite(b.latency))
      )
        throw Error("Missing, duplicated, unmeasurable or out-of-order delivery.");
      latencies.push(...range.map((b) => b.latency));
      fanout.push(
        ...range.map((b) => b.recordedToFanout).filter(Number.isFinite),
      );
    }
    latencies.sort((a, b) => a - b);
    const offset = (clock.low + clock.high) / 2;
    const adjusted = latencies.map((value) => value - offset).sort((a, b) => a - b);
    const quant = (values, q) => values[Math.ceil(q * values.length) - 1];
    const recordToCommit = rows
      .flatMap((row) => row.filter((b) => b.seq > start && b.seq <= end))
      .map((b) => b.recordedToCommit);
    const report = {
      url: origin,
      clients,
      deliveries: count,
      receipts: latencies.length,
      recoveredOnReconnect: recovered.length,
      p50Ms: Math.round(quant(adjusted, 0.5)),
      p95Ms: Math.round(quant(adjusted, 0.95)),
      p99Ms: Math.round(quant(adjusted, 0.99)),
      maxMs: Math.round(adjusted.at(-1)),
      conservativeMaxMs: Math.ceil(latencies.at(-1) - clock.low),
      clockUncertaintyMs: Math.ceil((clock.high - clock.low) / 2),
      maxRecordedToCommitMs: Math.max(...recordToCommit),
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
    if (report.conservativeMaxMs >= 1000 || report.maxBallIntervalMs > 3000)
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

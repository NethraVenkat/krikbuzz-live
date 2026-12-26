import { WebSocketServer, WebSocket } from "ws";
import { createClient } from "redis";
import { randomUUID } from "node:crypto";

export async function createHub(server, store, settings, log) {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 1024,
    perMessageDeflate: false,
  });
  const clients = new Map(),
    instance = randomUUID(),
    channel = "krikbuzz:" + store.db.databaseName + ":" + store.matchId;
  let cursor = (await store.head()).seq,
    stopped = false,
    active,
    publisher,
    subscriber;
  function send(peer, data) {
    if (peer.readyState !== WebSocket.OPEN) return false;
    if (peer.bufferedAmount > 1024 * 1024) {
      peer.close(1013, "Reconnect to replay");
      return false;
    }
    peer.send(data);
    return true;
  }
  function dispatch(event) {
    const data = JSON.stringify(
      event.type === "ball" ? { ...event, fanoutAt: Date.now() } : event,
    );
    for (const [peer, state] of clients) {
      if (state.loading) {
        if (state.pending.length >= 2048) {
          peer.close(1013, "Retry replay");
          continue;
        }
        if (event.type === "ball" || state.acknowledge)
          state.pending.push(event);
      } else if (event.type === "ball") {
        if (event.seq <= state.seq) continue;
        if (event.seq !== state.seq + 1) {
          peer.close(1013, "Repair delivery gap");
          continue;
        }
        if (send(peer, data)) state.seq = event.seq;
      } else send(peer, data);
    }
  }
  async function pump() {
    const high = (await store.head()).seq;
    if (high <= cursor) return;
    for await (const ball of store.range(cursor, high)) {
      if (ball.seq <= cursor) continue;
      dispatch(ball);
      cursor = ball.seq;
    }
  }
  function kick() {
    if (!stopped && !active && clients.size)
      active = pump()
        .catch((e) => log.error({ err: e }, "Ball reconciliation failed"))
        .finally(() => (active = null));
  }
  function notify(event) {
    if (event.type === "ball") {
      if (event.seq === cursor + 1) {
        dispatch(event);
        cursor = event.seq;
      } else if (event.seq > cursor) kick();
    } else dispatch(event);
    if (publisher?.isReady)
      publisher
        .publish(
          channel,
          JSON.stringify({
            instance,
            event: event.type === "ball" ? { type: "ball" } : event,
          }),
        )
        .catch(() => {});
  }
  if (settings.redisUrl) {
    publisher = createClient({ url: settings.redisUrl });
    subscriber = publisher.duplicate();
    for (const c of [publisher, subscriber])
      c.on("error", () =>
        log.warn("Redis unavailable; ball reconciliation continues"),
      );
    await Promise.all([publisher.connect(), subscriber.connect()]);
    await subscriber.subscribe(channel, (raw) => {
      const data = JSON.parse(raw);
      if (data.instance === instance) return;
      if (data.event.type === "ball") kick();
      else dispatch(data.event);
    });
  }
  const timer = setInterval(kick, 350);
  const heartbeat = setInterval(() => {
    for (const [peer, state] of clients) {
      if (!state.alive) {
        peer.terminate();
        continue;
      }
      state.alive = false;
      peer.ping();
    }
  }, 25000);
  async function upgrade(req, socket, buffer) {
    try {
      const url = new URL(req.url, "http://localhost");
      if (
        url.pathname !== "/ws" ||
        url.searchParams.get("matchId") !== store.matchId
      )
        return;
      let code = 0;
      const raw = url.searchParams.get("since") ?? "0",
        since = Number(raw);
      if (!/^\d+$/.test(raw) || !Number.isSafeInteger(since)) code = 400;
      if (req.headers.origin && !settings.origins.includes(req.headers.origin))
        code = 403;
      if (!code && since > (await store.head()).seq) code = 400;
      if (code) {
        socket.end(
          "HTTP/1.1 " + code + " Rejected\r\nConnection: close\r\n\r\n",
        );
        return;
      }
      if (stopped || socket.destroyed) return;
      wss.handleUpgrade(req, socket, buffer, (peer) => {
        const state = {
          seq: since,
          loading: true,
          pending: [],
          alive: true,
          acknowledge: url.searchParams.get("ready") === "1",
        };
        clients.set(peer, state);
        peer.on("pong", () => (state.alive = true));
        peer.on("error", () => peer.terminate());
        peer.on("close", () => clients.delete(peer));
        peer.on("message", () => peer.close(1008, "Use HTTP for writes"));
        const replay = async () => {
          const head = await store.head();
          for await (const b of store.range(since, head.seq)) {
            if (!send(peer, JSON.stringify(b))) return;
            state.seq = b.seq;
            // Yield to the socket while streaming large histories.
            while (
              peer.readyState === WebSocket.OPEN &&
              peer.bufferedAmount > 128 * 1024
            )
              await new Promise((r) => setTimeout(r, 10));
          }
          if (state.acknowledge && head.sourceStatus)
            send(
              peer,
              JSON.stringify({
                type: "source-status",
                status: head.sourceStatus,
              }),
            );
          for (const b of state.pending) {
            if (b.type !== "ball") {
              if (!send(peer, JSON.stringify(b))) return;
            } else if (b.seq > state.seq) {
              if (b.seq !== state.seq + 1 || !send(peer, JSON.stringify(b))) {
                peer.close(1013, "Retry replay");
                return;
              }
              state.seq = b.seq;
            }
          }
          state.pending = [];
          state.loading = false;
          if (state.acknowledge)
            send(peer, JSON.stringify({ type: "ready", seq: state.seq }));
        };
        replay().catch(() => peer.close(1011, "Replay interrupted"));
      });
    } catch {
      socket.destroy();
    }
  }
  server.on("upgrade", upgrade);
  return {
    notify,
    async close() {
      stopped = true;
      clearInterval(timer);
      clearInterval(heartbeat);
      server.off("upgrade", upgrade);
      for (const p of clients.keys()) p.terminate();
      wss.close();
      if (active) await active;
      await Promise.all(
        [subscriber, publisher].filter((x) => x?.isOpen).map((x) => x.quit()),
      );
    },
  };
}

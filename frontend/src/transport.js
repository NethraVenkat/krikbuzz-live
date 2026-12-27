import { useEffect, useRef, useState } from "react";
import { initialSeq, roundThrough, ballAt, read, save, TICK } from "./match.js";
export const apiMode = import.meta.env.VITE_MATCH_SOURCE === "api";
let activeMatch = "demo";
export let prefix = "krikbuzz." + (apiMode ? "api" : "demo") + ".";
export function selectMatch(id) {
  activeMatch = id === "live" ? "live" : "demo";
  prefix = "krikbuzz." + (apiMode ? "api." + activeMatch : "demo") + ".";
}
let token = "";
let pendingRefresh;
let authVersion = 0;
let sessionRefresh;
export function setSessionRefresh(refresh) {
  sessionRefresh = refresh;
}
export function refreshSession() {
  if (pendingRefresh) return pendingRefresh;
  const version = authVersion;
  const request = (
    sessionRefresh
      ? sessionRefresh()
      : api("auth/refresh", { body: {}, retry: false })
  )
    .then((session) => {
      if (version !== authVersion) return null;
      token = session.token;
      return session;
    })
    .catch((error) => {
      if (version === authVersion && error.status === 401) {
        token = "";
        window.dispatchEvent(new Event("krikbuzz-session-expired"));
      }
      throw error;
    })
    .finally(() => {
      if (pendingRefresh === request) pendingRefresh = undefined;
    });
  pendingRefresh = request;
  return request;
}
export async function api(path, { body, method, signal, retry = true } = {}) {
  path = path.replace(/^matches\/demo\//, "matches/" + activeMatch + "/");
  const sentToken = token;
  const version = authVersion;
  const response = await fetch("/api/" + path, {
    method: method ?? (body ? "POST" : "GET"),
    credentials: "same-origin",
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(sentToken ? { Authorization: "Bearer " + sentToken } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal,
  });
  if (
    response.status === 401 &&
    retry &&
    sentToken &&
    version === authVersion &&
    !path.startsWith("auth/")
  ) {
    if (sentToken === token && !(await refreshSession()))
      throw Error("Please sign in again.");
    if (version !== authVersion) throw Error("Please sign in again.");
    return api(path, { body, method, signal, retry: false });
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok)
    throw Object.assign(
      new Error(
        data.message ||
          {
            401: "Please sign in again.",
            409: "This prediction is locked or already submitted.",
            422: "This message was blocked by moderation.",
            429: "Please wait before sending another message.",
          }[response.status] ||
          "The match service is unavailable.",
      ),
      { status: response.status },
    );
  return data;
}
export const setToken = (t) => {
  authVersion++;
  pendingRefresh = undefined;
  token = t || "";
};
function initEpoch() {
  let epoch = read(prefix + "epoch", 0);
  if (!epoch) {
    epoch = Date.now();
    save(prefix + "epoch", epoch);
  }
  return epoch;
}
const epoch = apiMode ? 0 : initEpoch();
export const demoHead = () =>
  initialSeq + Math.max(0, Math.floor((Date.now() - epoch) / TICK));
const cached = () => read(prefix + "cache", []);
export function useFeed(headAtOpen, onDelivery) {
  const delivery = useRef(onDelivery);
  useEffect(() => {
    delivery.current = onDelivery;
  }, [onDelivery]);
  const [history, setHistory] = useState(() =>
    apiMode
      ? cached()
      : roundThrough(
          navigator.onLine ? demoHead() : read(prefix + "head", initialSeq),
        ),
  );
  const [status, setStatus] = useState(
    navigator.onLine ? (apiMode ? "Connecting" : "Connected") : "Offline",
  );
  const [event, setEvent] = useState(null);
  const [sourceStatus, setSourceStatus] = useState(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let stopped = false,
      timer,
      ws,
      ac = new AbortController();
    if (!apiMode) {
      const update = () => {
        setStatus(navigator.onLine ? "Connected" : "Offline");
        if (!navigator.onLine) return;
        const seq = demoHead();
        setHistory((old) =>
          old.at(-1)?.seq === seq ? old : roundThrough(seq),
        );
        save(prefix + "head", seq);
      };
      update();
      timer = setInterval(update, 250);
      window.addEventListener("online", update);
      window.addEventListener("offline", update);
      return () => {
        clearInterval(timer);
        window.removeEventListener("online", update);
        window.removeEventListener("offline", update);
      };
    }
    let rows = cached();
    const publish = () => {
      setHistory([...rows]);
      const latestRound = rows.at(-1)?.roundId;
      const position = read(prefix + "view", null)?.seq;
      const savedRound =
        position && rows.find((b) => b.seq === position)?.roundId;
      save(
        prefix + "cache",
        rows.filter(
          (b) => b.roundId === latestRound || b.roundId === savedRound,
        ),
      );
    };
    const connect = async () => {
      try {
        if (!navigator.onLine) {
          setStatus("Offline");
          return;
        }
        setStatus(rows.length ? "Reconnecting" : "Connecting");
        const latest = rows.at(-1);
        const firstInRound =
          activeMatch === "live" && latest
            ? rows.findIndex((ball) => ball.roundId === latest.roundId)
            : -1;
        if (!latest && headAtOpen) {
          const data = await api("matches/demo/replay?at=" + headAtOpen, {
            signal: ac.signal,
          });
          if (stopped) return;
          if (
            data.balls.at(-1)?.seq !== headAtOpen ||
            data.balls.some(
              (ball, i) => i && ball.seq !== data.balls[i - 1].seq + 1,
            )
          )
            throw Error("Incomplete scorecard");
          rows = data.balls;
          publish();
        }
        if (!navigator.onLine) return;
        const url = new URL("/ws", location.href);
        url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
        url.searchParams.set("matchId", activeMatch);
        const since =
          firstInRound >= 0
            ? rows[firstInRound].seq - 1
            : (rows.at(-1)?.seq ?? 0);
        url.searchParams.set("since", since);
        url.searchParams.set("ready", "1");
        const socket = new WebSocket(url);
        ws = socket;
        const initialSeq = rows.at(-1)?.seq ?? 0;
        let ready = false;
        socket.onmessage = ({ data }) => {
          if (stopped || socket !== ws) return;
          try {
            const m = JSON.parse(data);
            if (m.type === "ball") {
              if (ready && m.seq <= (rows.at(-1)?.seq ?? 0)) return;
              if (!ready && firstInRound >= 0 && m.seq <= initialSeq) {
                const index = firstInRound + m.seq - since - 1;
                if (rows[index]?.seq !== m.seq)
                  throw Error("Replay order changed");
                rows[index] = m;
              } else append(m);
              if (ready) {
                publish();
                delivery.current?.(m);
              }
            } else if (m.type === "ready") {
              if ((rows.at(-1)?.seq ?? 0) !== m.seq)
                throw Error("Incomplete replay");
              ready = true;
              publish();
              setStatus("Connected");
            } else if (m.type === "commentary") {
              rows = rows.map((b) =>
                b.seq === m.seq &&
                (m.providerRevision ?? 0) === (b.providerRevision ?? 0)
                  ? {
                      ...b,
                      commentary: m.commentary,
                      commentarySource: m.commentarySource,
                    }
                  : b,
              );
              if (ready) publish();
            } else if (m.type === "ball-correction") {
              rows = rows.map((b) =>
                b.seq === m.seq &&
                (m.changes.providerRevision ?? 0) >= (b.providerRevision ?? 0)
                  ? { ...b, ...m.changes }
                  : b,
              );
              if (ready) publish();
            } else if (m.type === "source-status") setSourceStatus(m.status);
            else setEvent(m);
          } catch {
            socket.close();
          }
        };
        socket.onclose = () => {
          if (!stopped && socket === ws) {
            setStatus(navigator.onLine ? "Reconnecting" : "Offline");
            if (navigator.onLine) timer = setTimeout(connect, 800);
          }
        };
        socket.onerror = () => socket.close();
      } catch {
        if (!stopped) {
          setStatus(navigator.onLine ? "Service unavailable" : "Offline");
          if (navigator.onLine) timer = setTimeout(connect, 2200);
        }
      }
    };
    function append(b) {
      const last = rows.at(-1)?.seq ?? 0;
      if (b.seq <= last) return;
      if (b.seq !== last + 1) throw Error("Delivery gap");
      rows.push(b);
    }
    const offline = () => {
      clearTimeout(timer);
      setStatus("Offline");
      ws?.close();
      ws = undefined;
    };
    const online = () => setRetry((value) => value + 1);
    window.addEventListener("offline", offline);
    window.addEventListener("online", online);
    connect();
    return () => {
      stopped = true;
      ac.abort();
      clearTimeout(timer);
      ws?.close();
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", online);
    };
  }, [retry, headAtOpen]);
  return {
    history,
    status,
    event,
    sourceStatus,
    reconnect: () => setRetry((v) => v + 1),
  };
}
export function viewedHistory(history, seq) {
  if (!apiMode) return seq ? roundThrough(seq) : [];
  const round = history.find((b) => b.seq === seq)?.roundId;
  return history.filter((b) => b.seq <= seq && b.roundId === round);
}
export function lookup(history, seq) {
  return apiMode ? history.find((x) => x.seq === seq) : ballAt(seq);
}

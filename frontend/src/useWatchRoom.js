import { useCallback, useEffect, useRef, useState } from "react";
import { api, apiMode } from "./transport.js";
import { read, save } from "./match.js";

function inviteCode() {
  const value = new URLSearchParams(location.hash.slice(1)).get("room");
  return apiMode && /^[0-9a-f-]{36}$/.test(value || "") ? value : null;
}

export function useWatchRoom(user, matchId) {
  const [code, setCode] = useState(inviteCode);
  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const seeks = useRef(Promise.resolve());
  const key = code && user?.id ? `krikbuzz.room.${user.id}.${code}` : null;
  const saved = key && !navigator.onLine ? read(key, null) : null;
  const current = snapshot?.room?.code === code && user ? snapshot.room : saved;
  const room = current?.match === matchId && Date.parse(current.expiresAt) > Date.now()
    ? current : null;
  const url = code ? "watch-rooms/" + code : null;
  const apply = useCallback((next) => {
    setSnapshot((previous) => {
      if (
        previous?.room.code === next.room.code &&
        previous.room.revision > next.room.revision
      )
        return previous;
      return {
        ...next,
        messages: next.messages ?? (previous?.room.code === next.room.code ? previous.messages : []),
      };
    });
  }, []);
  useEffect(() => {
    if (key && snapshot?.room?.code === code) save(key, snapshot.room);
  }, [key, code, snapshot]);
  useEffect(() => {
    if (!user || !url) return;
    let timer;
    const request = new AbortController();
    const poll = async () => {
      try {
        if (!document.hidden && navigator.onLine) {
          const data = await api(url, { signal: request.signal });
          if (request.signal.aborted) return;
          if (data.room.match !== matchId) {
            const destination = new URL(location.href);
            destination.searchParams.set("match", data.room.match);
            location.replace(destination);
            return;
          }
          apply(data);
          setError("");
        }
      } catch (e) {
        if (!request.signal.aborted) setError(e.message);
      } finally {
        if (!request.signal.aborted) timer = setTimeout(poll, 1200);
      }
    };
    const resume = () => {
      if (!document.hidden && navigator.onLine) setRetry((n) => n + 1);
    };
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", resume);
    poll();
    return () => {
      request.abort();
      clearTimeout(timer);
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [url, user?.id, matchId, apply, retry]);

  const setLocation = (next) => {
    const target = new URL(location.href);
    target.hash = next ? "room=" + next : "";
    window.history.replaceState(null, "", target);
    setCode(next);
  };
  return {
    code,
    room,
    error,
    messages: room && snapshot?.room?.code === code
      ? snapshot.messages.filter((m) => m.seq <= room.seq)
      : [],
    async create(seq) {
      const data = await api("watch-rooms", { body: { match: matchId, seq } });
      apply(data);
      setLocation(data.room.code);
      setError("");
    },
    async send(text, seq) {
      await api(url + "/messages", { body: { text, seq } });
      setRetry((n) => n + 1);
    },
    seek(seq) {
      if (!room?.host || room.seq === seq) return;
      seeks.current = seeks.current
        .catch(() => {})
        .then(async () => {
          if (inviteCode() !== code) return;
          const data = await api(url + "/position", { body: { seq } });
          if (inviteCode() !== code) return;
          apply(data);
          setRetry((n) => n + 1);
        })
        .catch((e) => setError(e.message));
    },
    leave() {
      if (key) save(key, null);
      setLocation(null);
      setSnapshot(null);
      setError("");
    },
  };
}

import React, { useEffect, useState } from "react";
import { getApps, initializeApp } from "firebase/app";
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from "firebase/auth";
import { api, setSessionRefresh, setToken } from "./transport.js";
import { read, save } from "./match.js";

const configKey = "krikbuzz.google.config";
const profileKey = "krikbuzz.google.profile";

function signInError(error) {
  return (
    {
      "auth/popup-blocked": "Allow pop-ups for Krikbuzz Live and try again.",
      "auth/popup-closed-by-user":
        "The sign-in window closed. Try again when you’re ready.",
      "auth/unauthorized-domain":
        "Google sign-in is unavailable on this address.",
      "auth/operation-not-allowed":
        "Google sign-in is temporarily unavailable.",
      "auth/account-exists-with-different-credential":
        "This email belongs to an existing Krikbuzz account.",
      "auth/network-request-failed":
        "The sign-in service could not be reached. Try again.",
    }[error.code] ||
    error.message ||
    "Google sign-in is unavailable."
  );
}

async function exchange(identity, forceRefresh) {
  return api("auth/google", {
    body: { idToken: await identity.getIdToken(forceRefresh) },
    retry: false,
  });
}

export default function GoogleGate({ children }) {
  const [auth, setAuth] = useState(null);
  const [user, setUser] = useState(null);
  const [local, setLocal] = useState(false);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    let unsubscribe,
      authInstance,
      online,
      version = 0;
    async function restore(identity) {
      const current = ++version;
      if (!identity) {
        setSessionRefresh(undefined);
        setToken("");
        save(profileKey, null);
        setUser(null);
        setChecking(false);
        setBusy(false);
        return;
      }
      try {
        const stored = read(profileKey, null);
        if (!navigator.onLine && stored?.id === identity.uid) {
          setToken("");
          setUser(stored);
          return;
        }
        const session = await exchange(identity, false);
        if (request.signal.aborted || current !== version) return;
        setToken(session.token);
        setSessionRefresh(() => exchange(identity, true));
        save(profileKey, session.user);
        setUser(session.user);
        setError("");
      } catch (error) {
        if (request.signal.aborted || current !== version) return;
        setError(signInError(error));
        if (error.status === 401 || error.status === 409)
          await signOut(authInstance).catch(() => {});
      } finally {
        if (!request.signal.aborted && current === version) {
          setChecking(false);
          setBusy(false);
        }
      }
    }
    async function initialize() {
      setChecking(true);
      setError("");
      try {
        let config = read(configKey, null);
        if (navigator.onLine || !config) {
          config = await api("auth/google/config", { signal: request.signal });
          if (config.required) save(configKey, config);
        }
        if (request.signal.aborted) return;
        if (!config.required) {
          setLocal(true);
          return;
        }
        const app =
          getApps().find((app) => app.name === "krikbuzz") ||
          initializeApp(config.firebase, "krikbuzz");
        authInstance = getAuth(app);
        setAuth(authInstance);
        unsubscribe = onAuthStateChanged(authInstance, restore);
        online = () => restore(authInstance.currentUser);
        window.addEventListener("online", online);
      } catch (error) {
        if (request.signal.aborted) return;
        setError(signInError(error));
        setChecking(false);
      }
    }
    function expired() {
      if (authInstance) signOut(authInstance).catch(() => {});
    }
    window.addEventListener("krikbuzz-session-expired", expired);
    initialize();
    return () => {
      request.abort();
      unsubscribe?.();
      window.removeEventListener("online", online);
      window.removeEventListener("krikbuzz-session-expired", expired);
    };
  }, [attempt]);

  function login() {
    if (auth.currentUser) {
      setAttempt((value) => value + 1);
      return;
    }
    setBusy(true);
    setError("");
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    signInWithPopup(auth, provider).catch((error) => {
      setError(signInError(error));
      setBusy(false);
    });
  }

  async function logout() {
    await signOut(auth);
    save(profileKey, null);
    setError("");
  }

  if (local) return children(null);
  if (user) return children({ user, logout });
  return (
    <main className="signin-screen">
      <section className="signin-card" aria-labelledby="signin-title">
        <img src="/mark.svg" width="48" height="48" alt="" />
        <h1 id="signin-title">Krikbuzz Live</h1>
        <p>
          Sign in to follow real fixtures, make predictions and join the match
          chat.
        </p>
        {auth ? (
          <button
            className="google-button"
            onClick={login}
            disabled={checking || busy}
          >
            <GoogleMark />
            {checking
              ? "Checking your session…"
              : busy
                ? "Signing in…"
                : "Continue with Google"}
          </button>
        ) : checking ? (
          <p role="status">Connecting to sign-in…</p>
        ) : (
          <button
            className="google-button"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Retry sign-in
          </button>
        )}
        {error && (
          <p className="signin-error" role="alert">
            {error}
          </p>
        )}
      </section>
    </main>
  );
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M43.6 24.5c0-1.4-.1-2.8-.4-4.1H24v7.8h11c-.5 2.5-1.9 4.7-4 6.1v5h6.6c3.9-3.6 6-8.8 6-14.8z"
      />
      <path
        fill="#34A853"
        d="M24 44c5.5 0 10.1-1.8 13.6-4.7l-6.6-5c-1.8 1.2-4.2 1.9-7 1.9-5.3 0-9.9-3.6-11.5-8.4H5.7v5.2A20 20 0 0 0 24 44z"
      />
      <path
        fill="#FBBC05"
        d="M12.5 27.8a12 12 0 0 1 0-7.6V15H5.7a20 20 0 0 0 0 18z"
      />
      <path
        fill="#EA4335"
        d="M24 11.8c3 0 5.7 1 7.8 3l5.8-5.7A19.3 19.3 0 0 0 24 4 20 20 0 0 0 5.7 15l6.8 5.2c1.6-4.8 6.2-8.4 11.5-8.4z"
      />
    </svg>
  );
}

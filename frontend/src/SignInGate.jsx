import React, { useEffect, useRef, useState } from "react";
import { getApps, initializeApp } from "firebase/app";
import {
  createUserWithEmailAndPassword,
  getAuth,
  GithubAuthProvider,
  GoogleAuthProvider,
  onAuthStateChanged,
  OAuthProvider,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from "firebase/auth";
import {
  ArrowRight,
  Eye,
  EyeOff,
  Github,
  LockKeyhole,
  Mail,
} from "lucide-react";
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
      "auth/unauthorized-domain": "Sign-in is unavailable on this address.",
      "auth/operation-not-allowed":
        "This sign-in method is temporarily unavailable.",
      "auth/account-exists-with-different-credential":
        "This email belongs to an existing Krikbuzz account.",
      "auth/network-request-failed":
        "The sign-in service could not be reached. Try again.",
      "auth/email-already-in-use":
        "This email already has an account. Sign in or reset your password.",
      "auth/invalid-credential": "The email or password is incorrect.",
      "auth/weak-password": "Use a password of at least six characters.",
      "auth/too-many-requests": "Too many attempts. Try again in a moment.",
    }[error.code] ||
    error.message ||
    "Sign-in is unavailable."
  );
}

async function exchange(identity, forceRefresh) {
  return api("auth/session", {
    body: { idToken: await identity.getIdToken(forceRefresh) },
    retry: false,
  });
}

export default function SignInGate({ children }) {
  const restoreCurrent = useRef(null);
  const creating = useRef(false);
  const [auth, setAuth] = useState(null);
  const [user, setUser] = useState(null);
  const [local, setLocal] = useState(false);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [methods, setMethods] = useState([]);
  const [mode, setMode] = useState("login");
  const [showPassword, setShowPassword] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    let unsubscribe,
      authInstance,
      online,
      version = 0;
    async function restore(identity, forceRefresh = false) {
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
      setChecking(true);
      try {
        const stored = read(profileKey, null);
        if (!navigator.onLine && stored?.id === identity.uid) {
          setToken("");
          setUser(stored);
          return;
        }
        const session = await exchange(identity, forceRefresh);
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
          config = await api("auth/config", { signal: request.signal });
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
        setMethods(config.methods ?? ["google.com", "password"]);
        restoreCurrent.current = restore;
        unsubscribe = onAuthStateChanged(authInstance, (identity) => {
          if (!creating.current) restore(identity);
        });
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
      restoreCurrent.current = null;
      window.removeEventListener("online", online);
      window.removeEventListener("krikbuzz-session-expired", expired);
    };
  }, [attempt]);

  function loginWithProvider(method) {
    setBusy(true);
    setError("");
    let provider;
    if (method === "github.com") {
      provider = new GithubAuthProvider();
      provider.addScope("user:email");
    } else if (method === "microsoft.com") {
      provider = new OAuthProvider(method);
      provider.setCustomParameters({
        prompt: "select_account",
        tenant: "common",
      });
    } else {
      provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
    }
    const previous = auth.currentUser?.uid;
    signInWithPopup(auth, provider)
      .then(({ user: identity }) => {
        if (previous === identity.uid)
          return restoreCurrent.current?.(identity);
      })
      .catch((error) => {
        setError(signInError(error));
        setBusy(false);
      });
  }

  function changeMode(next) {
    setShowPassword(false);
    setMode(next);
    setError("");
    setMessage("");
  }

  async function submitEmail(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = form.get("email").trim();
    const password = form.get("password");
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (mode === "reset") {
        await api("auth/reset-password", { body: { email } });
        setMessage(
          "If this email has an account, Firebase will send a password reset link.",
        );
        setBusy(false);
        return;
      }
      if (mode === "create") {
        const displayName = form.get("name").trim();
        if (!displayName) throw Error("Enter a display name.");
        creating.current = true;
        const { user: identity } = await createUserWithEmailAndPassword(
          auth,
          email,
          password,
        );
        await updateProfile(identity, { displayName });
        await restoreCurrent.current?.(identity, true);
      } else {
        const previous = auth.currentUser?.uid;
        const { user: identity } = await signInWithEmailAndPassword(
          auth,
          email,
          password,
        );
        if (previous === identity.uid) await restoreCurrent.current?.(identity);
      }
    } catch (error) {
      if (creating.current && auth.currentUser)
        await signOut(auth).catch(() => {});
      setError(signInError(error));
      setBusy(false);
    } finally {
      creating.current = false;
    }
  }

  async function logout() {
    await signOut(auth);
    save(profileKey, null);
    setError("");
  }

  if (local) return children(null);
  if (user) return children({ user, logout });
  if (checking) return <StartupScreen>Checking your session…</StartupScreen>;
  return (
    <main className="signin-screen">
      <div className="signin-layout">
        <section className="signin-intro" aria-labelledby="signin-brand">
          <div className="signin-brand">
            <img src="/mark.svg" width="48" height="48" alt="" />
            <h1 id="signin-brand">
              Krikbuzz <span>Live</span>
            </h1>
          </div>
          <p>
            Follow cricket ball by ball, predict the next over, and chat with
            other fans.
          </p>
        </section>
        <section className="signin-card" aria-labelledby="signin-title">
          <h2 id="signin-title">
            {mode === "create"
              ? "Create your account"
              : mode === "reset"
                ? "Reset your password"
                : "Sign in"}
          </h2>
          {auth ? (
            <>
              {mode === "login" && (
                <div className="social-signin">
                  {methods.includes("google.com") && (
                    <button
                      className="signin-provider"
                      onClick={() => loginWithProvider("google.com")}
                      disabled={busy}
                    >
                      <GoogleMark /> Continue with Google
                    </button>
                  )}
                  {methods.includes("github.com") && (
                    <button
                      className="signin-provider"
                      onClick={() => loginWithProvider("github.com")}
                      disabled={busy}
                    >
                      <Github size={18} aria-hidden="true" /> Continue with
                      GitHub
                    </button>
                  )}
                  {methods.includes("microsoft.com") && (
                    <button
                      className="signin-provider"
                      onClick={() => loginWithProvider("microsoft.com")}
                      disabled={busy}
                    >
                      <span className="microsoft-mark" aria-hidden="true">
                        <i />
                        <i />
                        <i />
                        <i />
                      </span>{" "}
                      Continue with Microsoft
                    </button>
                  )}
                </div>
              )}
              {mode === "login" && methods.length > 1 && (
                <p className="signin-divider">or use email</p>
              )}
              <form className="signin-form" onSubmit={submitEmail}>
                <fieldset disabled={busy}>
                  {mode === "create" && (
                    <label>
                      Display name
                      <input
                        name="name"
                        autoComplete="name"
                        maxLength={60}
                        required
                      />
                    </label>
                  )}
                  <label>
                    Email
                    <span className="signin-input">
                      <Mail size={21} aria-hidden="true" />
                      <input
                        name="email"
                        type="email"
                        autoComplete={mode === "login" ? "username" : "email"}
                        maxLength={254}
                        required
                      />
                    </span>
                  </label>
                  {mode !== "reset" && (
                    <div className="signin-password">
                      <label htmlFor="signin-password">Password</label>
                      {mode === "login" && (
                        <button
                          type="button"
                          onClick={() => changeMode("reset")}
                        >
                          Forgot password?
                        </button>
                      )}
                      <span className="signin-input">
                        <LockKeyhole size={20} aria-hidden="true" />
                        <input
                          id="signin-password"
                          name="password"
                          type={showPassword ? "text" : "password"}
                          autoComplete={
                            mode === "create"
                              ? "new-password"
                              : "current-password"
                          }
                          minLength={mode === "create" ? 6 : undefined}
                          maxLength={256}
                          required
                        />
                        <button
                          type="button"
                          className="password-toggle"
                          aria-label={
                            showPassword ? "Hide password" : "Show password"
                          }
                          aria-controls="signin-password"
                          onClick={() => setShowPassword((visible) => !visible)}
                        >
                          {showPassword ? (
                            <EyeOff size={22} aria-hidden="true" />
                          ) : (
                            <Eye size={22} aria-hidden="true" />
                          )}
                        </button>
                      </span>
                    </div>
                  )}
                  <button type="submit" className="signin-submit">
                    {busy
                      ? "Please wait…"
                      : mode === "create"
                        ? "Create account"
                        : mode === "reset"
                          ? "Send reset link"
                          : "Sign in"}
                    <ArrowRight size={23} aria-hidden="true" />
                  </button>
                </fieldset>
              </form>
              <div className="signin-links">
                {mode === "login" ? (
                  <button onClick={() => changeMode("create")} disabled={busy}>
                    Create an account
                  </button>
                ) : (
                  <button onClick={() => changeMode("login")} disabled={busy}>
                    Back to sign in
                  </button>
                )}
              </div>
            </>
          ) : (
            <button
              className="signin-provider"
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
          {message && <p role="status">{message}</p>}
        </section>
      </div>
    </main>
  );
}

export function StartupScreen({ children }) {
  return (
    <main className="signin-screen">
      <div className="signin-intro">
        <div className="signin-brand">
          <img src="/mark.svg" width="48" height="48" alt="" />
          <h1>Krikbuzz <span>Live</span></h1>
        </div>
        <p role="status">{children}</p>
      </div>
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

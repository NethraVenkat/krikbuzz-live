import {
  randomBytes,
  randomUUID,
  createHash,
  scrypt as derive,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import { existsSync } from "node:fs";
import {
  applicationDefault,
  cert,
  initializeApp,
  deleteApp,
} from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { fail } from "./store.js";
const scrypt = promisify(derive);
const digest = (value) => createHash("sha256").update(value).digest("hex");
const browserProviders = new Set([
  "google.com",
  "github.com",
  "microsoft.com",
  "password",
]);
const safeUser = (p) => ({
  id: p._id,
  name: p.name,
  email: p.email,
  role: p.role,
});

export function firebaseCredential(settings) {
  if (!settings.firebaseAdminJson) return applicationDefault();
  let account;
  try {
    account = JSON.parse(settings.firebaseAdminJson);
    if (
      account.type !== "service_account" ||
      !account.client_email ||
      !account.private_key ||
      account.project_id !== settings.projectId
    )
      throw Error();
    return cert(account);
  } catch {
    throw Error(
      "FIREBASE_ADMIN_JSON must be a valid service account for FIREBASE_PROJECT_ID.",
    );
  }
}

export function createAuth(db, settings) {
  const profiles = db.collection("profiles"),
    sessions = db.collection("sessions");
  const local = settings.localAuth;
  const privileged =
    !!settings.firebaseAdminJson ||
    !!(
      process.env.GOOGLE_APPLICATION_CREDENTIALS &&
      existsSync(process.env.GOOGLE_APPLICATION_CREDENTIALS)
    );
  const app = local
    ? null
    : initializeApp(
        {
          credential: firebaseCredential(settings),
          projectId: settings.projectId,
        },
        "krikbuzz-" + randomUUID(),
      );
  const admin = app && getAuth(app);
  const revocations = db.collection("authRevocations");
  async function verifyFirebase(token) {
    let decoded;
    try {
      decoded = await admin.verifyIdToken(token, privileged);
    } catch (e) {
      if (
        e.code === "auth/id-token-expired" ||
        e.code === "auth/id-token-revoked" ||
        e.code === "auth/invalid-id-token" ||
        e.code === "auth/argument-error" ||
        e.code === "auth/user-not-found" ||
        e.code === "auth/user-disabled"
      )
        throw fail(401, "Invalid or expired session.");
      throw fail(
        503,
        "Authentication verification is temporarily unavailable.",
      );
    }
    if (!privileged) {
      let response;
      try {
        response = await fetch(
          "https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" +
            encodeURIComponent(settings.firebaseKey),
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ idToken: token }),
            signal: AbortSignal.timeout(8000),
          },
        );
      } catch {
        throw fail(
          503,
          "Authentication verification is temporarily unavailable.",
        );
      }
      if (response.status >= 500)
        throw fail(
          503,
          "Authentication verification is temporarily unavailable.",
        );
      if (!response.ok) throw fail(401, "Invalid or expired session.");
      const account = (await response.json()).users?.[0];
      if (
        !account ||
        account.localId !== decoded.uid ||
        account.disabled ||
        (account.validSince && decoded.auth_time < Number(account.validSince))
      )
        throw fail(401, "Invalid or expired session.");
    }
    const revoked = await revocations.findOne({ _id: decoded.uid });
    if (revoked && decoded.auth_time <= revoked.through)
      throw fail(401, "Invalid or expired session.");
    return decoded;
  }
  async function provider(url, data, form = false) {
    let res;
    try {
      res = await fetch(
        url + "?key=" + encodeURIComponent(settings.firebaseKey),
        {
          method: "POST",
          headers: {
            "content-type": form
              ? "application/x-www-form-urlencoded"
              : "application/json",
          },
          body: form ? new URLSearchParams(data) : JSON.stringify(data),
          signal: AbortSignal.timeout(8000),
        },
      );
    } catch {
      throw fail(503, "Authentication provider unavailable.");
    }
    const r = await res.json().catch(() => null);
    if (!r) throw fail(503, "Authentication provider unavailable.");
    if (!res.ok) {
      const code = r.error?.message || "";
      if (code === "EMAIL_EXISTS")
        throw fail(409, "Email is already registered.");
      if (res.status === 429 || code.includes("TOO_MANY"))
        throw fail(429, "Try again later.");
      if (code.includes("WEAK_PASSWORD") || code.includes("INVALID_EMAIL"))
        throw fail(400, "Invalid email or password format.");
      if (
        res.status >= 500 ||
        code.includes("API_KEY") ||
        code.includes("OPERATION_NOT_ALLOWED")
      )
        throw fail(503, "Authentication provider unavailable.");
      throw fail(401, "Invalid or expired credentials.");
    }
    return r;
  }
  const exchangeRefresh = (value) =>
    provider(
      "https://securetoken.googleapis.com/v1/token",
      { grant_type: "refresh_token", refresh_token: value },
      true,
    );
  async function profile(uid, email, name) {
    await profiles.updateOne(
      { _id: uid },
      {
        $setOnInsert: { email, name: name || email.split("@")[0], role: "fan" },
      },
      { upsert: true },
    );
    return safeUser(await profiles.findOne({ _id: uid }));
  }
  async function localSession(uid) {
    const token = randomBytes(32).toString("base64url"),
      refresh = randomBytes(32).toString("base64url");
    await sessions.insertOne({
      _id: digest(refresh),
      access: digest(token),
      uid,
      accessExpires: new Date(Date.now() + 3600000),
      expiresAt: new Date(Date.now() + 604800000),
    });
    return {
      token,
      refresh,
      user: safeUser(await profiles.findOne({ _id: uid })),
    };
  }
  async function browserAuthentication(token, googleOnly = false) {
    if (local) throw fail(503, "This sign-in method requires Firebase.");
    const identity = await verifyFirebase(token);
    const method = identity.firebase?.sign_in_provider;
    if (
      !browserProviders.has(method) ||
      (googleOnly && method !== "google.com") ||
      (method === "google.com" && !identity.email_verified) ||
      typeof identity.email !== "string" ||
      !identity.email
    )
      throw fail(
        401,
        "Sign in using a supported Krikbuzz account with an email address.",
      );
    try {
      const user = await profile(
        identity.uid,
        identity.email.toLowerCase(),
        typeof identity.name === "string"
          ? identity.name.trim().slice(0, 60)
          : "",
      );
      return { token, user };
    } catch (error) {
      if (error.code === 11000)
        throw fail(
          409,
          "This email is linked to a different Krikbuzz account.",
        );
      throw error;
    }
  }
  let discovery,
    refreshProvidersAt = 0;
  function browserSignInMethods() {
    if (!discovery || Date.now() >= refreshProvidersAt) {
      refreshProvidersAt = Date.now() + 300000;
      const endpoint =
        "https://identitytoolkit.googleapis.com/v1/accounts:createAuthUri?key=" +
        encodeURIComponent(settings.firebaseKey);
      discovery = Promise.all(
        ["github.com", "microsoft.com"].map(async (providerId) => {
          try {
            const response = await fetch(endpoint, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                providerId,
                continueUri:
                  "https://" +
                  settings.projectId +
                  ".firebaseapp.com/__/auth/handler",
              }),
              signal: AbortSignal.timeout(2500),
            });
            if (response.ok && (await response.json()).authUri)
              return providerId;
          } catch {
            return null;
          }
          return null;
        }),
      ).then((methods) => [
        "google.com",
        "password",
        ...methods.filter(Boolean),
      ]);
    }
    return discovery;
  }
  return {
    authenticateGoogle: (token) => browserAuthentication(token, true),
    authenticateWeb: browserAuthentication,
    browserSignInMethods,
    async authenticate(signup, { email, password, name }) {
      email = email.trim().toLowerCase();
      if (local) {
        const existing = await profiles.findOne({ email });
        if (signup) {
          if (existing) throw fail(409, "Email is already registered.");
          const salt = randomBytes(16).toString("hex"),
            hash = await scrypt(password, salt, 64);
          const uid = randomUUID();
          try {
            await profiles.insertOne({
              _id: uid,
              email,
              name,
              role: "fan",
              salt,
              hash: hash.toString("hex"),
            });
          } catch (e) {
            if (e.code === 11000)
              throw fail(409, "Email is already registered.");
            throw e;
          }
          return localSession(uid);
        }
        const actual = await scrypt(
          password,
          existing?.salt || "unregistered-account",
          64,
        );
        if (
          !existing?.hash ||
          !timingSafeEqual(actual, Buffer.from(existing.hash, "hex"))
        )
          throw fail(401, "Invalid credentials.");
        return localSession(existing._id);
      }
      const result = await provider(
        "https://identitytoolkit.googleapis.com/v1/accounts:" +
          (signup ? "signUp" : "signInWithPassword"),
        { email, password, returnSecureToken: true },
      );
      const user = await profile(
        result.localId,
        email,
        name || result.displayName,
      );
      return { user, token: result.idToken, refresh: result.refreshToken };
    },
    async verify(token) {
      if (!token) throw fail(401, "Sign in to continue.");
      let uid;
      if (local)
        uid = (
          await sessions.findOne({
            access: digest(token),
            accessExpires: { $gt: new Date() },
          })
        )?.uid;
      else uid = (await verifyFirebase(token)).uid;
      const p = uid && (await profiles.findOne({ _id: uid }));
      if (!p) throw fail(401, "Invalid or expired session.");
      return safeUser(p);
    },
    async resetPassword(email) {
      if (local) throw fail(503, "Password reset emails require Firebase.");
      try {
        await provider(
          "https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode",
          {
            requestType: "PASSWORD_RESET",
            email: email.trim().toLowerCase(),
          },
        );
      } catch (e) {
        // Keep the public response identical for existing and unregistered addresses.
        if (e.statusCode !== 401) throw e;
      }
    },
    async refresh(value) {
      if (!value) throw fail(401, "No active session.");
      if (local) {
        const old = await sessions.findOneAndDelete({
          _id: digest(value),
          expiresAt: { $gt: new Date() },
        });
        if (!old) throw fail(401, "Session expired.");
        return localSession(old.uid);
      }
      const result = await exchangeRefresh(value);
      return {
        token: result.id_token,
        refresh: result.refresh_token,
        user: await this.verify(result.id_token),
      };
    },
    async logout(value, token) {
      if (local) {
        if (value) await sessions.deleteOne({ _id: digest(value) });
        else if (token) await sessions.deleteOne({ access: digest(token) });
        return;
      }
      let decoded;
      if (token) {
        try {
          decoded = await verifyFirebase(token);
        } catch (e) {
          if (e.statusCode !== 401) throw e;
        }
      }
      if (!decoded && value) {
        try {
          const refreshed = await exchangeRefresh(value);
          decoded = await verifyFirebase(refreshed.id_token);
        } catch (e) {
          if (e.statusCode !== 401) throw e;
        }
      }
      if (decoded) {
        await revocations.updateOne(
          { _id: decoded.uid },
          { $max: { through: Math.floor(Date.now() / 1000) } },
          { upsert: true },
        );
        if (privileged) await admin.revokeRefreshTokens(decoded.uid);
      }
    },
    async close() {
      if (app) await deleteApp(app);
    },
  };
}

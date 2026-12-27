export function config(env = process.env) {
  const dev = env.KRIKBUZZ_LOCAL === "1",
    production = env.NODE_ENV === "production";
  if (production && dev)
    throw Error("Local development identity is disabled in production.");
  const webOrigins = env.WEB_ORIGINS || env.RENDER_EXTERNAL_URL;
  const model = env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  const settings = {
    localAuth: dev && !env.FIREBASE_WEB_API_KEY,
    uri: env.MONGODB_URI,
    database: env.MONGODB_DB || "krikbuzz",
    firebaseKey: env.FIREBASE_WEB_API_KEY,
    projectId: env.FIREBASE_PROJECT_ID,
    firebaseAdminJson: env.FIREBASE_ADMIN_JSON,
    geminiKey: env.GEMINI_API_KEY,
    model,
    geminiFallbackModel:
      env.GEMINI_FALLBACK_MODEL ??
      (model === "gemini-3.5-flash-lite" ? "gemini-3-flash-preview" : undefined),
    geminiModerationModel: env.GEMINI_MODERATION_MODEL ?? "gemini-helium",
    redisUrl: env.REDIS_URL,
    sportmonksToken: env.SPORTMONKS_API_TOKEN,
    sportmonksFixture: env.SPORTMONKS_FIXTURE_ID,
    telecasts: telecastLinks(env.LIVE_TELECAST_URLS, "LIVE_TELECAST_URLS"),
    telecastEmbeds: telecastLinks(env.LIVE_TELECAST_EMBED_URLS, "LIVE_TELECAST_EMBED_URLS"),
    host: env.HOST || (dev ? "127.0.0.1" : "0.0.0.0"),
    port: Number(env.PORT || 3000),
    production,
    serveFrontend: production || env.SERVE_FRONTEND === "1",
    origins: (
      webOrigins ||
      "http://localhost:5173,http://127.0.0.1:5173,http://localhost:5174,http://127.0.0.1:5174"
    )
      .split(",")
      .map((x) => x.trim()),
  };
  if (
    !settings.uri ||
    (!settings.localAuth && (!settings.firebaseKey || !settings.projectId)) ||
    (!dev && !settings.geminiKey)
  )
    throw Error(
      "Configure MONGODB_URI, FIREBASE_PROJECT_ID, FIREBASE_WEB_API_KEY and GEMINI_API_KEY or run npm run dev for local services.",
    );
  if (production && !webOrigins)
    throw Error("Set WEB_ORIGINS to the deployed frontend origin.");
  if (
    settings.sportmonksFixture &&
    (!settings.sportmonksToken || !/^\d+$/.test(settings.sportmonksFixture))
  )
    throw Error(
      "SPORTMONKS_FIXTURE_ID requires a token and a numeric fixture ID.",
    );
  return settings;
}

function telecastLinks(value, setting) {
  if (!value) return new Map();
  try {
    const links = JSON.parse(value);
    if (!links || typeof links !== "object" || Array.isArray(links))
      throw Error();
    return new Map(
      Object.entries(links).map(([fixtureId, link]) => {
        if (!/^\d+$/.test(fixtureId) || typeof link !== "string")
          throw Error();
        const url = new URL(link);
        if (url.protocol !== "https:" || url.username || url.password)
          throw Error();
        return [fixtureId, url.href];
      }),
    );
  } catch {
    throw Error(setting + " must map numeric fixture IDs to public HTTPS broadcaster URLs.");
  }
}

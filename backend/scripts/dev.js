import { launchMongo } from "./local-mongo.js";
import { config } from "../src/config.js";
import { start } from "../src/start.js";
import { fileURLToPath } from "node:url";
const mongo = process.env.MONGODB_URI
  ? null
  : await launchMongo(
      fileURLToPath(new URL("../.data/mongo", import.meta.url)),
      Number(process.env.LOCAL_MONGO_PORT || 27317),
    );
try {
  const settings = config({
    ...process.env,
    KRIKBUZZ_LOCAL: "1",
    MONGODB_URI: process.env.MONGODB_URI || mongo.uri,
  });
  const app = await start(settings);
  console.log(
    "Krikbuzz backend ready. Identity: " +
      (settings.localAuth ? "local development" : "Firebase") +
      "; commentary: " +
      (settings.geminiKey ? "Gemini" : "local score engine") +
      ".",
  );
  let stopping = false;
  async function stop() {
    if (stopping) return;
    stopping = true;
    await app.close();
    await mongo?.stop();
  }
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, stop);
} catch (e) {
  await mongo?.stop();
  throw e;
}

import { config } from "./config.js";
import { buildApp } from "./app.js";
export async function start(settings = config()) {
  const { app } = await buildApp(settings, { logger: true });
  try {
    await app.listen({ host: settings.host, port: settings.port });
  } catch (e) {
    await app.close();
    throw e;
  }
  return app;
}
if (
  import.meta.url ===
  (await import("node:url")).pathToFileURL(process.argv[1]).href
) {
  const app = await start();
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, () => app.close());
}

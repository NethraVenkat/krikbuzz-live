import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { once } from "node:events";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { MongoClient } from "mongodb";

export async function launchMongo(directory, port) {
  await mkdir(directory, { recursive: true });
  const host = "127.0.0.1:" + port;
  const child = spawn(
    "mongod",
    [
      "--bind_ip",
      "127.0.0.1",
      "--port",
      String(port),
      "--dbpath",
      resolve(directory),
      "--replSet",
      "krikbuzz",
      "--oplogSize",
      "64",
      "--logpath",
      resolve(directory, "mongod.log"),
      "--logappend",
    ],
    { stdio: "ignore", windowsHide: true },
  );
  let launchError;
  child.on("error", (e) => (launchError = e));
  const uri = "mongodb://" + host + "/?replicaSet=krikbuzz";
  let connected = false;
  for (let i = 0; i < 90; i++) {
    if (launchError || child.exitCode !== null)
      throw Error(
        "Local mongod did not start. Check the mongod executable, port and " +
          resolve(directory, "mongod.log"),
        { cause: launchError },
      );
    const client = new MongoClient(
      "mongodb://" + host + "/?directConnection=true",
      { serverSelectionTimeoutMS: 500 },
    );
    try {
      const admin = client.db("admin");
      try {
        await admin.command({ replSetGetStatus: 1 });
      } catch (e) {
        if (e.code !== 94) throw e;
        await admin.command({
          replSetInitiate: { _id: "krikbuzz", members: [{ _id: 0, host }] },
        });
      }
      connected = (await admin.command({ hello: 1 })).isWritablePrimary;
    } catch {
      /* Replica election or initial startup. */
    } finally {
      await client.close();
    }
    if (connected) break;
    await delay(200);
  }
  async function stop() {
    if (child.exitCode !== null) return;
    const exit = once(child, "exit");
    const admin = new MongoClient(uri, { serverSelectionTimeoutMS: 1000 });
    try {
      await admin
        .db("admin")
        .command({ shutdown: 1, force: true, timeoutSecs: 1 });
    } catch {
    } finally {
      await admin.close();
    }
    if (child.exitCode === null) {
      const timeout = setTimeout(() => child.kill(), 4000);
      try {
        await exit;
      } finally {
        clearTimeout(timeout);
      }
    }
  }
  if (!connected) {
    await stop();
    throw Error("Local MongoDB replica set did not become ready.");
  }
  return { uri, stop };
}

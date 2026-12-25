import { MongoClient } from "mongodb";
const uid = process.argv[2];
if (!process.env.MONGODB_URI || !uid)
  throw Error("Set MONGODB_URI and supply the existing account UID.");
const client = new MongoClient(process.env.MONGODB_URI);
try {
  const res = await client
    .db(process.env.MONGODB_DB || "krikbuzz")
    .collection("profiles")
    .updateOne({ _id: uid }, { $set: { role: "admin" } });
  if (!res.matchedCount) throw Error("No matching profile.");
  console.log("Administrator role assigned.");
} finally {
  await client.close();
}

import { randomUUID } from "node:crypto";
import { fail } from "./store.js";

const ROOM_HOURS = 12;
const positive = {
  type: "integer",
  minimum: 1,
  maximum: Number.MAX_SAFE_INTEGER,
};
const body = (properties) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

export async function registerFanRooms(app, { store, live, fan, ai }) {
  const rooms = store.db.collection("watchRooms");
  const messages = store.db.collection("watchRoomMessages");
  await Promise.all([
    rooms.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    messages.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    messages.createIndex({ room: 1, seq: 1, at: -1 }),
  ]);
  const matchStore = (match) => (match === "demo" ? store : live);
  const publicRoom = (room, fanId) => ({
    code: room._id,
    match: room.match,
    seq: room.seq,
    revision: room.revision,
    host: room.host === fanId,
    hostName: room.hostName,
    expiresAt: room.expiresAt,
  });
  const getRoom = async (code) => {
    const room =
      /^[0-9a-f-]{36}$/.test(code) &&
      (await rooms.findOne({ _id: code, expiresAt: { $gt: new Date() } }));
    if (!room)
      throw fail(404, "This watch room has expired or the link is incorrect.");
    return room;
  };
  const noCache = (reply) => reply.header("Cache-Control", "no-store");

  app.post(
    "/api/watch-rooms",
    {
      preHandler: fan,
      config: { rateLimit: { max: 12, timeWindow: "1 minute" } },
      schema: {
        body: body({ match: { enum: ["demo", "live"] }, seq: positive }),
      },
    },
    async (req, reply) => {
      const { match, seq } = req.body;
      const ball = await matchStore(match)?.ball(seq);
      if (!ball) throw fail(404, "That delivery is unavailable.");
      const room = {
        _id: randomUUID(),
        match,
        seq,
        revision: 0,
        round: ball.roundId,
        host: req.fan.id,
        hostName: req.fan.name,
        expiresAt: new Date(Date.now() + ROOM_HOURS * 3600000),
      };
      await rooms.insertOne(room);
      return reply
        .code(201)
        .send({ room: publicRoom(room, req.fan.id), messages: [] });
    },
  );

  app.get(
    "/api/watch-rooms/:code",
    {
      preHandler: fan,
      config: { rateLimit: { max: 180, timeWindow: "1 minute" } },
    },
    async (req, reply) => {
      noCache(reply);
      const room = await getRoom(req.params.code);
      const recent = await messages
        .find(
          { room: room._id, seq: { $lte: room.seq } },
          { projection: { _id: 1, seq: 1, name: 1, text: 1, at: 1 } },
        )
        .sort({ at: -1, _id: -1 })
        .limit(75)
        .toArray();
      return { room: publicRoom(room, req.fan.id), messages: recent.reverse() };
    },
  );

  app.post(
    "/api/watch-rooms/:code/position",
    {
      preHandler: fan,
      config: { rateLimit: { max: 100, timeWindow: "1 minute" } },
      schema: { body: body({ seq: positive }) },
    },
    async (req, reply) => {
      const room = await getRoom(req.params.code);
      if (room.host !== req.fan.id)
        throw fail(403, "Only the host can move the watch room.");
      const ball = await matchStore(room.match)?.ball(req.body.seq);
      if (!ball || ball.roundId !== room.round)
        throw fail(400, "Choose a delivery from this room’s match.");
      const updated = await rooms.findOneAndUpdate(
        { _id: room._id, expiresAt: { $gt: new Date() } },
        { $set: { seq: ball.seq }, $inc: { revision: 1 } },
        { returnDocument: "after" },
      );
      if (!updated) throw fail(404, "This watch room has expired.");
      noCache(reply);
      return { room: publicRoom(updated, req.fan.id) };
    },
  );

  app.post(
    "/api/watch-rooms/:code/messages",
    {
      preHandler: fan,
      schema: {
        body: body({
          text: { type: "string", minLength: 1, maxLength: 300 },
          seq: positive,
        }),
      },
    },
    async (req, reply) => {
      const room = await getRoom(req.params.code);
      const { seq } = req.body;
      const text = req.body.text.trim();
      if (!text) throw fail(400, "Enter a chat message.");
      if (seq !== room.seq)
        throw fail(
          409,
          "The host moved to another delivery. Send again when the scorecard catches up.",
        );
      await store.reserveChat(req.fan.id);
      if (!(await ai.moderate(text)))
        throw fail(422, "This message was blocked by moderation.");
      const message = {
        _id: randomUUID(),
        room: room._id,
        seq,
        name: req.fan.name,
        text,
        at: new Date(),
        expiresAt: room.expiresAt,
      };
      await messages.insertOne(message);
      return reply.code(201).send({ status: "sent" });
    },
  );
}

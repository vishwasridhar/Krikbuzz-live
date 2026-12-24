// M5 against real MongoDB. Set MONGO_TEST_URI to a database whose name contains
// "test". Uses (and DROPS) a separate "<name>_m5" database.
const test = require("node:test");
const assert = require("node:assert/strict");

const uri = process.env.MONGO_TEST_URI;

test("M5 integration", { skip: !uri && "MONGO_TEST_URI is not set" }, async (t) => {
  process.env.JWT_SECRET = "test-only-secret-that-is-long-enough";
  process.env.AI_API_KEY = "";
  const mongoose = require("mongoose");
  const jwt = require("jsonwebtoken");
  const { WebSocket } = require("ws");
  const { server, wss } = require("../server");
  const User = require("../models/user");
  const ChatMessage = require("../models/chatMessage");
  const ChatCounter = require("../models/chatCounter");
  const Commentary = require("../models/commentary");
  const sim = require("../services/ballSimulator");

  // Works for multi-host connection strings, which new URL() rejects.
  const dbName = uri.split("?")[0].split("/")[3] ?? "";
  assert.match(dbName, /test/i, "the URI must name a test database");
  await mongoose.connect(uri, { dbName: `${dbName}_m5` });
  assert.match(mongoose.connection.name, /test.*_m5$/i);
  await mongoose.connection.dropDatabase();
  await Promise.all(
    [User, ChatMessage, ChatCounter, Commentary].map((model) => model.init()),
  );
  await sim.prepareDemoMatch();
  t.mock.method(console, "log", () => {});

  server.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(async () => {
    for (const ws of wss.clients) ws.terminate();
    server.close();
    await mongoose.disconnect();
  });

  const fan = async (name) => {
    const user = await User.create({ name, email: `${name}@example.com`, password: "Test@12345" });
    return jwt.sign({ userId: user._id }, process.env.JWT_SECRET);
  };
  const until = async (condition) => {
    for (let i = 0; i < 300; i += 1) {
      if (await condition()) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.fail("timed out");
  };
  const connect = async (token) => {
    const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}/ws?matchId=demo`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const received = [];
    ws.on("message", (raw) => received.push(JSON.parse(raw)));
    await until(() => received.some((m) => m.type === "chat_history"));
    return { ws, of: (type) => received.filter((m) => m.type === type).map((m) => m.data) };
  };

  const asha = await fan("asha");
  const bala = await fan("bala");

  await t.test("live delivery, persistence, order and reconnect", async () => {
    const a = await connect(asha);
    const b = await connect(bala);
    for (const message of ["one", "two", "three"]) {
      a.ws.send(JSON.stringify({ type: "chat_send", message }));
    }
    await until(() => b.of("chat_message").length === 3);
    assert.deepEqual(b.of("chat_message").map((m) => m.seq), [1, 2, 3]);
    assert.equal(await ChatMessage.countDocuments(), 3);
    a.ws.close();

    const again = await connect(asha);
    assert.deepEqual(again.of("chat_history")[0].messages.map((m) => m.message),
      ["one", "two", "three"]);
    again.ws.send(JSON.stringify({
      type: "chat_history", limit: 2, before: again.of("chat_history")[0].messages[2].id,
    }));
    await until(() => again.of("chat_history").length === 2);
    assert.deepEqual(again.of("chat_history")[1].messages.map((m) => m.message), ["one", "two"]);
  });

  await t.test("a real ball produces exactly one stored commentary", async () => {
    const outcome = await sim.runSimulatorStep({
      config: { intervalMs: 0, inningsBreakMs: 0, matchResetDelayMs: 0 },
    });
    await until(() => Commentary.exists({ seq: outcome.event.seq }));
    const saved = await Commentary.findOne({ seq: outcome.event.seq }).lean();
    const { _id, ...copy } = saved;
    await assert.rejects(Commentary.create(copy), { code: 11000 });
  });
});

// M4 against real MongoDB. Set MONGO_TEST_URI to a database whose name contains
// "test". Uses (and DROPS) a separate "<name>_m4" database, because test files
// run in parallel and integration.test.js drops its own.
const test = require("node:test");
const assert = require("node:assert/strict");

const uri = process.env.MONGO_TEST_URI;

test("M4 integration", { skip: !uri && "MONGO_TEST_URI is not set" }, async (t) => {
  process.env.JWT_SECRET = "test-only-secret-that-is-long-enough";
  const mongoose = require("mongoose");
  const jwt = require("jsonwebtoken");
  const { app } = require("../server");
  const Match = require("../models/match");
  const User = require("../models/user");
  const Prediction = require("../models/prediction");
  const ChatMessage = require("../models/chatMessage");
  const sim = require("../services/ballSimulator");
  const scoring = require("../services/predictionScoring");

  // Works for multi-host connection strings, which new URL() rejects.
  const dbName = uri.split("?")[0].split("/")[3] ?? "";
  assert.match(dbName, /test/i, "the URI must name a test database");
  await mongoose.connect(uri, { dbName: `${dbName}_m4` });
  assert.match(mongoose.connection.name, /test.*_m4$/i);
  await mongoose.connection.dropDatabase();
  await Promise.all([User.init(), Prediction.init(), ChatMessage.init()]);
  await sim.prepareDemoMatch();

  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.mock.method(console, "log", () => {});
  t.after(async () => {
    server.close();
    await mongoose.disconnect();
  });

  // Ids are fixed so the id tie-break can be asserted.
  const fan = async (name, n) => {
    const user = await User.create({
      _id: String(n).padStart(24, "0"),
      name,
      email: `fan${n}@example.com`,
      password: "Test@12345",
    });
    return jwt.sign({ userId: user._id }, process.env.JWT_SECRET);
  };
  const call = async (path, token, body) => {
    const response = await fetch(base + path, {
      method: body ? "POST" : "GET",
      headers: {
        "content-type": "application/json",
        ...(token && { authorization: `Bearer ${token}` }),
      },
      body: body && JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  };
  const predict = (token, predictedWinner) =>
    call("/api/predictions", token, { matchId: "demo", predictedWinner });

  const carol = await fan("Carol", 1);
  const bob = await fan("Bob", 2);
  const alice = await fan("Alice", 3);
  const alice2 = await fan("Alice", 4);

  const config = { intervalMs: 0, inningsBreakMs: 0, matchResetDelayMs: 0 };
  const delivery = (runs) => () => ({
    runs, extras: 0, extraType: "none", isLegalDelivery: true, wicket: false,
  });
  const step = (runs = 0) =>
    sim.runSimulatorStep({ config, generate: delivery(runs) });
  const playUntil = async (phase, runs) => {
    while ((await Match.findOne().lean()).phase !== phase) await step(runs);
  };

  await t.test("predictions are saved once per cycle", async () => {
    assert.equal((await predict(undefined, "CSK")).status, 401);
    assert.equal((await predict(carol, "MI")).status, 201); // wrong
    for (const token of [bob, alice, alice2]) {
      assert.equal((await predict(token, "CSK")).status, 201);
    }
    const both = await Promise.all([predict(bob, "MI"), predict(bob, "CSK")]);
    assert.deepEqual(both.map((r) => r.status), [409, 409]);
    assert.equal(await Prediction.countDocuments(), 4);
  });

  await t.test("locked once the second innings starts", async () => {
    await playUntil("innings_break", 1);
    await playUntil("second_innings", 0);
    const late = await fan("Late", 5);
    assert.equal((await predict(late, "MI")).status, 409);
  });

  await t.test("completion settles automatically and only once", async () => {
    await playUntil("match_break", 0); // MI scores nothing: CSK wins
    // The listener is asynchronous; wait for it.
    for (let i = 0; i < 100; i += 1) {
      if (!(await Prediction.exists({ status: "pending" }))) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(await Prediction.countDocuments({ status: "settled" }), 4);
    assert.equal(await scoring.reconcilePredictions(), 0);

    const mine = await call("/api/predictions/demo", carol);
    assert.equal(mine.data.count, 1);
    assert.equal(mine.data.predictions[0].points, 0);
    assert.equal(mine.data.predictions[0].actualWinner, "CSK");
    assert.equal((await call("/api/predictions/demo", bob)).data.predictions[0].points, 10);
  });

  await t.test("a missed settlement is reconciled, as after a restart", async () => {
    await Prediction.updateMany({}, { status: "pending", points: 0, actualWinner: null });
    assert.equal(await scoring.reconcilePredictions(), 4);
    assert.equal(await scoring.reconcilePredictions(), 0);
  });

  await t.test("leaderboard order, tie-breaking and privacy", async () => {
    const { status, data } = await call("/api/leaderboard");
    assert.equal(status, 200);
    assert.deepEqual(data.leaderboard, [
      { rank: 1, username: "Alice", totalPoints: 10 },
      { rank: 2, username: "Alice", totalPoints: 10 },
      { rank: 3, username: "Bob", totalPoints: 10 },
      { rank: 4, username: "Carol", totalPoints: 0 },
    ]);
    assert.doesNotMatch(JSON.stringify(data), /@|password|\$2[aby]\$/);
  });

  await t.test("chat persists and paginates", async () => {
    const sent = await call("/api/chat/demo", bob, { message: " hello " });
    assert.equal(sent.status, 201);
    assert.equal((await ChatMessage.findOne().lean()).message, "hello");

    const match = await Match.findOne().lean();
    const at = new Date(Date.now() + 1000); // equal timestamps: id decides
    await ChatMessage.insertMany(
      [1, 2, 3, 4].map((n) => ({
        _id: String(n).padStart(24, "f"),
        user: "000000000000000000000001",
        match: match._id,
        matchId: "demo",
        message: `m${n}`,
        createdAt: at,
      })),
      { timestamps: false },
    );

    const seen = [];
    let cursor = null;
    do {
      const path = `/api/chat/demo?limit=2${cursor ? `&before=${cursor}` : ""}`;
      const { data } = await call(path, alice);
      seen.unshift(...data.messages.map((m) => m.message));
      cursor = data.nextCursor;
    } while (cursor);
    assert.deepEqual(seen, ["hello", "m1", "m2", "m3", "m4"]);
  });
});

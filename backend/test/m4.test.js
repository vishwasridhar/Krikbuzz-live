// M4 route and service logic without a database: model methods are stubbed.
// Real indexes and aggregation are covered in m4.integration.test.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET = "test-only-secret-that-is-long-enough";

const Match = require("../models/match");
const User = require("../models/user");
const Prediction = require("../models/prediction");
const ChatMessage = require("../models/chatMessage");
const ChatCounter = require("../models/chatCounter");
const predictionRoutes = require("../routes/predictions");
const { createChatRouter } = require("../routes/chat");
const { createChatRateLimiter } = require("../services/chatRateLimiter");
const scoring = require("../services/predictionScoring");

const USER_ID = "a".repeat(24);
const token = jwt.sign({ userId: USER_ID }, process.env.JWT_SECRET);

// A Mongoose-like query: chainable, and awaitable.
const query = (value) => {
  const chain = {
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
  };
  for (const name of ["select", "lean", "sort", "limit", "populate"]) {
    chain[name] = () => chain;
  }
  return chain;
};

const demoMatch = (overrides = {}) => ({
  _id: "b".repeat(24),
  matchId: "demo",
  cycle: 3,
  status: "live",
  phase: "first_innings",
  teams: { home: { shortName: "CSK" }, away: { shortName: "MI" } },
  ...overrides,
});

const start = async (t, router) => {
  const app = express();
  app.use(express.json());
  app.use("/x", router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/x`;

  return async (path, { body, auth = true } = {}) => {
    const response = await fetch(base + path, {
      method: body ? "POST" : "GET",
      headers: {
        "content-type": "application/json",
        ...(auth && { authorization: `Bearer ${token}` }),
      },
      body: body && JSON.stringify(body),
    });
    return {
      status: response.status,
      headers: response.headers,
      data: await response.json(),
    };
  };
};

const signIn = (t) =>
  t.mock.method(User, "findById", () =>
    query({ _id: USER_ID, name: "Fan" }),
  );

test("predictions and chat require a token", async (t) => {
  const predictions = await start(t, predictionRoutes);
  const chat = await start(t, createChatRouter());
  const body = { matchId: "demo", predictedWinner: "CSK", message: "hi" };

  for (const response of [
    await predictions("/", { body, auth: false }),
    await predictions("/demo", { auth: false }),
    await chat("/demo", { body, auth: false }),
    await chat("/demo", { auth: false }),
  ]) {
    assert.equal(response.status, 401);
  }
});

test("predictions: valid teams, invalid input and locking", async (t) => {
  signIn(t);
  let match = demoMatch();
  const created = [];
  const deleted = [];
  t.mock.method(Match, "findOne", () => query(match));
  t.mock.method(Match, "exists", async () => true);
  t.mock.method(Prediction, "create", async (data) => {
    created.push(data);
    return { _id: "p1", actualWinner: null, points: 0, status: "pending", ...data };
  });
  t.mock.method(Prediction, "deleteOne", async (filter) => deleted.push(filter));
  const call = await start(t, predictionRoutes);
  const predict = (predictedWinner, extra = {}) =>
    call("/", { body: { matchId: "demo", predictedWinner, ...extra } });

  for (const team of ["CSK", "MI"]) {
    const response = await predict(team, { cycle: 99, user: "someone-else" });
    assert.equal(response.status, 201);
    assert.equal(response.data.prediction.predictedWinner, team);
    assert.equal(response.data.prediction.cycle, 3); // not the client's 99
    assert.equal(created.at(-1).user, USER_ID);
  }

  assert.equal((await predict("RCB")).status, 400);
  assert.equal((await predict({ $ne: null })).status, 400);

  match = demoMatch({ phase: "innings_break" });
  assert.equal((await predict("MI")).status, 201);
  for (const closed of [
    { phase: "second_innings" },
    { phase: "match_break", status: "completed" },
  ]) {
    match = demoMatch(closed);
    assert.equal((await predict("MI")).status, 409);
  }
  assert.equal(created.length, 3);

  match = null;
  assert.equal((await predict("MI")).status, 404);

  // The second innings starts while the prediction is being saved.
  match = demoMatch({ phase: "innings_break" });
  Match.exists.mock.mockImplementation(async () => null);
  assert.equal((await predict("MI")).status, 409);
  assert.equal(deleted.length, 1);
});

test("predictions: a duplicate key error becomes 409", async (t) => {
  signIn(t);
  t.mock.method(Match, "findOne", () => query(demoMatch()));
  t.mock.method(Prediction, "create", async () => {
    throw Object.assign(new Error("duplicate"), { code: 11000 });
  });
  const call = await start(t, predictionRoutes);
  const response = await call("/", {
    body: { matchId: "demo", predictedWinner: "CSK" },
  });
  assert.equal(response.status, 409);
});

test("prediction schema has the unique index", () => {
  const unique = Prediction.schema.indexes().find(([, options]) => options.unique);
  assert.deepEqual(unique[0], { user: 1, match: 1, cycle: 1 });
});

test("scoring: 10 or 0 points, settled once, unfinished cycles wait", async (t) => {
  const row = (predictedWinner, cycle = 1) => ({
    match: "m", cycle, predictedWinner, status: "pending", points: 0,
  });
  const rows = [row("CSK"), row("MI"), row("CSK", 2)];
  const matches = (r, filter) =>
    Object.entries(filter).every(([key, value]) =>
      value?.$ne ? r[key] !== value.$ne : r[key] === value,
    );

  t.mock.method(Prediction, "updateMany", async (filter, { $set }) => {
    const hit = rows.filter((r) => matches(r, filter));
    hit.forEach((r) => Object.assign(r, $set));
    return { modifiedCount: hit.length };
  });
  t.mock.method(Prediction, "aggregate", async () =>
    rows
      .filter((r) => r.status === "pending")
      .map((r) => ({ _id: { match: r.match, cycle: r.cycle } })),
  );
  t.mock.method(Match, "find", () =>
    query([{ _id: "m", recentResults: [{ cycle: 1, winner: "CSK" }] }]),
  );
  t.mock.method(console, "log", () => {});

  await scoring.handlePredictionSettlement({ status: "live" });
  assert.equal(rows[0].status, "pending");

  await scoring.handlePredictionSettlement({ status: "completed" });
  assert.deepEqual(
    rows.map((r) => [r.status, r.points, r.actualWinner]),
    [
      ["settled", 10, "CSK"],
      ["settled", 0, "CSK"],
      ["pending", 0, undefined],
    ],
  );
  assert.equal(await scoring.reconcilePredictions(), 0);
  assert.equal(
    await scoring.settleCycle({ match: "m", cycle: 1, winner: "MI" }),
    0,
  );
  assert.equal(rows[0].points, 10);
});

test("scoring: a database error is logged, never rejected", async (t) => {
  t.mock.method(Prediction, "aggregate", async () => {
    throw new Error("down");
  });
  const error = t.mock.method(console, "error", () => {});
  await scoring.handlePredictionSettlement({ status: "completed" });
  assert.equal(error.mock.callCount(), 1);
});

test("chat: length validation, saving, sender and spam protection", async (t) => {
  signIn(t);
  t.mock.method(Match, "findOne", () => query(demoMatch()));
  const saved = [];
  t.mock.method(ChatCounter, "findOneAndUpdate", async () => ({
    seq: saved.length + 1,
  }));
  t.mock.method(ChatMessage, "create", async (data) => {
    saved.push(data);
    return { _id: "c1", createdAt: new Date(), ...data };
  });
  const call = await start(t, createChatRouter());
  const send = (message, extra = {}) =>
    call("/demo", { body: { message, ...extra } });

  for (const bad of ["", "   ", "x".repeat(501), 42]) {
    assert.equal((await send(bad)).status, 400);
  }
  assert.equal(saved.length, 0);

  const ok = await send("  Go CSK!  ", { user: "intruder", sender: "Admin" });
  assert.equal(ok.status, 201);
  assert.equal(ok.data.chat.sender, "Fan");
  assert.equal(ok.data.chat.message, "Go CSK!");
  assert.equal(saved[0].user, USER_ID);

  assert.equal((await send("Go CSK!")).status, 429); // duplicate
  // Exactly 500 characters (one repeated letter would now count as spam).
  assert.equal((await send(Array.from({ length: 200 }, (_, i) => i).join(" ").slice(0, 500))).status, 201);
  for (const text of ["3", "4", "5"]) {
    assert.equal((await send(text)).status, 201);
  }
  const limited = await send("6");
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get("retry-after")) >= 1);
  assert.equal(saved.length, 5);
});

test("chat rate limiter recovers after the window", () => {
  let time = 0;
  const limiter = createChatRateLimiter({ now: () => time });
  for (let i = 0; i < 5; i += 1) assert.ok(limiter.take("u", `m${i}`).allowed);
  assert.equal(limiter.take("u", "next").allowed, false);
  assert.ok(limiter.take("other", "next").allowed);
  time = 10000;
  assert.ok(limiter.take("u", "next").allowed);
  assert.equal(limiter.take("u", "m0").allowed, false);
  time = 30000;
  assert.ok(limiter.take("u", "m0").allowed);
});

test("chat history: default and maximum limit, order and cursor", async (t) => {
  signIn(t);
  t.mock.method(Match, "findOne", () => query(demoMatch()));
  // Newest first, as the database would return them.
  const rows = Array.from({ length: 60 }, (_, i) => ({
    _id: String(60 - i).padStart(24, "0"),
    matchId: "demo",
    message: `m${60 - i}`,
    user: { name: "Fan" },
    createdAt: new Date(60 - i),
  }));
  let asked;
  t.mock.method(ChatMessage, "find", () => {
    const chain = query();
    chain.limit = (n) => {
      asked = n;
      const result = query(rows.slice(0, n));
      return result;
    };
    return chain;
  });
  const call = await start(t, createChatRouter());

  const first = await call("/demo");
  assert.equal(asked, 31);
  assert.equal(first.data.count, 30);
  assert.equal(first.data.messages[0].message, "m31");
  assert.equal(first.data.messages.at(-1).message, "m60");
  assert.equal(first.data.messages[0].sender, "Fan");
  assert.ok(first.data.messages[0].createdAt);
  assert.equal(first.data.nextCursor, first.data.messages[0].id);

  assert.equal((await call("/demo?limit=500")).data.count, 50);
  for (const path of ["/demo?limit=0", "/demo?limit=abc", "/demo?before=nope"]) {
    assert.equal((await call(path)).status, 400, path);
  }
});

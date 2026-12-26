// The routes and scoring named in the problem statement. No database needed.
process.env.JWT_SECRET = "test-secret";
delete process.env.AI_API_KEY;

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const jwt = require("jsonwebtoken");

const User = require("../models/user");
const Match = require("../models/match");
const Ball = require("../models/ball");
const ChatMessage = require("../models/chatMessage");
const ChatCounter = require("../models/chatCounter");
const OverPrediction = require("../models/overPrediction");
const matchRoutes = require("../routes/matches");
const { settleOver } = require("../services/overPredictions");

const ID = "a".repeat(24);
const chain = (value) => ({ select: async () => value, lean: async () => value });

const start = async (t) => {
  const app = express();
  app.use(express.json());
  app.use("/api/matches", matchRoutes);
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());
  return (path, body, role) =>
    fetch(`http://127.0.0.1:${server.address().port}/api/matches/demo${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(role && { authorization: `Bearer ${jwt.sign({ userId: role }, "test-secret")}` }),
      },
      body: JSON.stringify(body),
    });
};

test("chat: {text} is saved, abuse is 422, sixth message is 429", async (t) => {
  t.mock.method(User, "findById", () => chain({ _id: ID, name: "Fan", role: "fan" }));
  t.mock.method(Match, "findOne", () => chain({ _id: ID, matchId: "demo" }));
  t.mock.method(ChatCounter, "findOneAndUpdate", async () => ({ seq: 1 }));
  t.mock.method(ChatMessage, "create", async (data) => ({ _id: ID, ...data }));
  const call = await start(t);

  assert.equal((await call("/chat", { text: "hi" })).status, 401);
  const ok = await call("/chat", { text: "Go CSK!" }, "fan");
  assert.equal(ok.status, 201);
  assert.equal((await ok.json()).chat.message, "Go CSK!");
  assert.equal((await call("/chat", { text: "you bastard" }, "fan")).status, 422);
  for (const text of ["one", "two", "three"]) await call("/chat", { text }, "fan");
  assert.equal((await call("/chat", { text: "six" }, "fan")).status, 429);
});

test("ask returns an answer; simulate is admin only", async (t) => {
  t.mock.method(User, "findById", (id) => chain({ _id: ID, name: id, role: id }));
  t.mock.method(Match, "findOne", () =>
    chain({
      _id: ID, matchId: "demo", cycle: 1, currentInnings: 1, phase: "first_innings", status: "live",
      totalOvers: 20, score: { runs: 0, wickets: 0, legalBalls: 0 },
      innings: { first: {}, second: {} }, teams: { home: { shortName: "CSK" }, away: { shortName: "MI" } },
    }),
  );
  const balls = { sort: () => balls, limit: () => balls, lean: async () => [] };
  t.mock.method(Ball, "find", () => balls);
  const call = await start(t);

  const answer = await call("/ask", { question: "who is the top scorer?" }, "fan");
  assert.equal(answer.status, 200);
  assert.equal(typeof (await answer.json()).answer, "string");
  assert.equal((await call("/simulate", {})).status, 401);
  assert.equal((await call("/simulate", {}, "fan")).status, 403);
  assert.equal((await call("/simulate", {}, "admin")).status, 200);
});

test("over scoring: 10 for the right bucket, 3 for the next one", async (t) => {
  const points = {};
  t.mock.method(OverPrediction, "exists", async () => ({ match: ID }));
  t.mock.method(Ball, "aggregate", async () => [{ runs: 4 }]);
  t.mock.method(OverPrediction, "updateMany", async (filter, update) => {
    points[filter.bucket] = update.$set.points;
    return { modifiedCount: 1 };
  });
  await settleOver({ matchObjectId: ID, cycle: 1, innings: 1, over: 0 });
  assert.deepEqual(points, { "0-5": 10, "6-10": 3, "11+": 0 });
});

// Admin start/stop against real MongoDB. Uses (and DROPS) "<name>_admin".
const test = require("node:test");
const assert = require("node:assert/strict");

const uri = process.env.MONGO_TEST_URI;

test("admin match control", { skip: !uri && "MONGO_TEST_URI is not set" }, async (t) => {
  process.env.JWT_SECRET = "test-only-secret-that-is-long-enough";
  const mongoose = require("mongoose");
  const jwt = require("jsonwebtoken");
  const { app } = require("../server");
  const Match = require("../models/match");
  const User = require("../models/user");
  const sim = require("../services/ballSimulator");

  const dbName = uri.split("?")[0].split("/")[3] ?? "";
  assert.match(dbName, /test/i);
  await mongoose.connect(uri, { dbName: `${dbName}_admin` });
  await mongoose.connection.dropDatabase();
  await sim.prepareDemoMatch();
  t.mock.method(console, "log", () => {});
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(async () => {
    server.close();
    await mongoose.disconnect();
  });

  const token = async (role) => {
    const user = await User.create({ name: role, email: `${role}@x.com`, password: "Test@12345", role });
    return jwt.sign({ userId: user._id }, process.env.JWT_SECRET);
  };
  const admin = await token("admin");
  const fan = await token("fan");
  const post = async (action, auth) =>
    (await fetch(`http://127.0.0.1:${server.address().port}/api/admin/match/${action}`, {
      method: "POST",
      headers: auth ? { authorization: `Bearer ${auth}` } : {},
    })).status;

  const config = { autoRestart: false, intervalMs: 0, inningsBreakMs: 0, matchResetDelayMs: 0 };
  const six = () => ({ runs: 6, extras: 0, extraType: "none", isLegalDelivery: true, wicket: false });
  const step = () => sim.runSimulatorStep({ config, generate: six });
  const demo = () => Match.findOne({ matchId: "demo" }).lean();

  assert.equal(await post("stop"), 401);
  assert.equal(await post("stop", fan), 403);
  assert.equal(await post("start", fan), 403);

  await step();
  assert.equal(await post("start", admin), 409);
  assert.equal(await post("stop", admin), 200);
  const paused = await demo();
  await step();
  assert.equal((await demo()).lastSeq, paused.lastSeq);
  assert.equal(await post("start", admin), 200);
  await step();
  assert.equal((await demo()).lastSeq, paused.lastSeq + 1);

  while ((await demo()).phase !== "match_break") await step();
  const done = await demo();
  await step();
  await step();
  assert.equal((await demo()).phase, "match_break");
  assert.equal(await post("stop", admin), 409);

  assert.equal(await post("start", admin), 200);
  await step();
  const fresh = await demo();
  assert.equal(fresh.cycle, done.cycle + 1);
  assert.equal(fresh.phase, "first_innings");
  assert.equal(fresh.startRequested, false);
});

// Needs a MongoDB replica set. Set MONGO_TEST_URI to a database whose name
// contains "test": THE DATABASE IS DROPPED. Skipped when the variable is unset.
const test = require("node:test");
const assert = require("node:assert/strict");

const uri = process.env.MONGO_TEST_URI;

test("integration", { skip: !uri && "MONGO_TEST_URI is not set" }, async (t) => {
  process.env.JWT_SECRET = "test-only-secret-that-is-long-enough";
  const mongoose = require("mongoose");
  const { app } = require("../server");
  const Match = require("../models/match");
  const Ball = require("../models/ball");
  const User = require("../models/user");
  const sim = require("../services/ballSimulator");
  const { getSimulatorConfig } = require("../config/simulatorConfig");
  const { simulatorEvents, BALL_COMMITTED } = require("../services/simulatorEvents");

  await mongoose.connect(uri);
  assert.match(mongoose.connection.name, /test/i, "refusing to drop this database");
  await mongoose.connection.dropDatabase();
  await User.init();
  await sim.prepareDemoMatch();

  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  const realLog = console.log;
  let logs = [];
  console.log = (line) => logs.push(String(line));
  const events = [];
  simulatorEvents.on(BALL_COMMITTED, (event) => events.push(event));

  t.after(async () => {
    console.log = realLog;
    server.close();
    await mongoose.disconnect();
  });

  const config = { intervalMs: 0, inningsBreakMs: 0, matchResetDelayMs: 0 };
  const outcome = (runs, wicket = false) => () => ({
    runs, extras: 0, extraType: "none", isLegalDelivery: true, wicket,
  });
  const DOT = outcome(0);
  const step = (generate = DOT, overrides = {}) =>
    sim.runSimulatorStep({ generate, config: { ...config, ...overrides } });
  const demo = () => Match.findOne({ matchId: "demo" }).lean();

  const playInnings = async (generate) => {
    const { phase } = await demo();
    let current;
    do {
      await step(generate);
      current = await demo();
    } while (current.phase === phase);
    return current;
  };
  // Runs off a script, then dot balls.
  const script = (...list) => {
    let i = 0;
    return () => (list[i++] || DOT)();
  };
  const nextCycle = async () => {
    await step();
    const match = await demo();
    assert.equal(match.phase, "first_innings");
    assert.equal(match.status, "live");
    return match;
  };
  const startChase = async (firstRuns) => {
    await playInnings(script(...Array(firstRuns).fill(outcome(1))));
    await step();
  };

  await t.test("first innings stops at 20 overs and sets the target", async () => {
    const match = await playInnings(outcome(1));
    assert.equal(match.phase, "innings_break");
    assert.equal(match.status, "live");
    assert.equal(match.score.legalBalls, 120);
    assert.equal(match.innings.first.runs, 120);
    assert.equal(match.target, 121);
    assert.ok(logs.includes("FIRST INNINGS COMPLETED: CSK 120/0"));
    for (const line of ["TARGET: 121", "INNINGS BREAK STARTED"]) {
      assert.ok(logs.includes(line), line);
    }
    const last = await Ball.findOne().sort({ seq: -1 }).lean();
    assert.deepEqual([last.over, last.ball], [19, 6]);
  });

  await t.test("chase stops immediately; MI wins by wickets", async () => {
    await step();
    assert.ok(logs.includes("SECOND INNINGS STARTED: MI TARGET 121"));
    const match = await playInnings(outcome(6));
    assert.equal(match.score.runs, 126); // The winning six counts in full.
    assert.equal(match.score.legalBalls, 21);
    assert.equal(match.status, "completed");
    assert.equal(match.phase, "match_break");
    assert.equal(match.winner, "MI");
    assert.equal(match.result, "MUMBAI INDIANS WON BY 10 WICKETS");
    assert.equal(match.innings.first.runs, 120);
    assert.equal(match.innings.second.runs, 126);
    assert.ok(logs.includes("MI NEED 115 RUNS FROM 119 BALLS"));
  });

  await t.test("new cycle resets the score but keeps history and lastSeq", async () => {
    const before = await demo();
    const balls = await Ball.countDocuments();
    const match = await nextCycle();
    assert.equal(match.cycle, before.cycle + 1);
    assert.equal(match.lastSeq, before.lastSeq);
    assert.equal(match.score.runs, 0);
    assert.equal(match.target, null);
    assert.equal(match.winner, null);
    assert.equal(match.recentResults.length, 1);
    assert.equal(await Ball.countDocuments(), balls);
    await step();
    assert.equal((await demo()).lastSeq, before.lastSeq + 1);
  });

  await t.test("10 wickets ends an innings; CSK wins by runs", async () => {
    await playInnings(script(outcome(4)));
    // One first-innings ball was already bowled above (a dot).
    assert.equal((await demo()).innings.first.runs, 4);
    await step();
    const match = await playInnings(outcome(0, true));
    assert.equal(match.score.wickets, 10);
    assert.equal(match.score.legalBalls, 10);
    assert.equal(match.result, "CHENNAI SUPER KINGS WON BY 4 RUNS");
    assert.equal(match.winner, "CSK");
  });

  await t.test("tied match", async () => {
    await nextCycle();
    await startChase(10);
    const match = await playInnings(script(...Array(10).fill(outcome(1))));
    assert.equal(match.score.legalBalls, 120);
    assert.equal(match.result, "MATCH TIED");
    assert.equal(match.winner, "TIE");
  });

  await t.test("10 wickets ends the first innings", async () => {
    await nextCycle();
    const match = await playInnings(outcome(0, true));
    assert.equal(match.phase, "innings_break");
    assert.equal(match.score.wickets, 10);
    assert.equal(match.target, 1);
  });

  await t.test("breaks are persisted, so a restart waits out the rest", async () => {
    await step(); // start second innings
    await playInnings(outcome(1));
    await nextCycle();
    let match;
    do {
      await step(outcome(0, true), { inningsBreakMs: 60000 });
      match = await demo();
    } while (match.phase === "first_innings");
    await sim.prepareDemoMatch(); // what a restart runs
    const result = await step();
    assert.ok(result.nextActionAt > new Date(Date.now() + 50000));
    assert.equal((await demo()).phase, "innings_break");
    await Match.updateOne({ matchId: "demo" }, { nextActionAt: new Date(0) });
    await step();
    assert.equal((await demo()).phase, "second_innings");
  });

  await t.test("default break is five minutes and a restart keeps the deadline", async () => {
    await playInnings(outcome(6)); // finish the chase in progress, if any
    let match = await demo();
    if (match.phase === "match_break") match = await nextCycle();

    delete process.env.INNINGS_BREAK_MS;
    const { inningsBreakMs } = getSimulatorConfig();
    const started = Date.now();
    do {
      await step(outcome(0, true), { inningsBreakMs });
      match = await demo();
    } while (match.phase === "first_innings");
    const wait = match.nextActionAt.getTime() - started;
    assert.ok(wait >= 300000 && wait < 310000, String(wait));
    assert.ok(logs.includes("NEXT INNINGS IN 5 MINUTES"));

    // Pretend three of the five minutes have passed, then restart.
    const deadline = new Date(Date.now() + 120000);
    await Match.updateOne({ matchId: "demo" }, { nextActionAt: deadline });
    logs = [];
    await sim.prepareDemoMatch();
    assert.ok(logs.some((l) => l.endsWith("NEXT INNINGS IN 2 MINUTES")), logs.join("|"));
    const balls = await Ball.countDocuments();
    const result = await step(outcome(4), { inningsBreakMs });
    assert.equal(result.nextActionAt.getTime(), deadline.getTime());
    assert.equal((await demo()).phase, "innings_break");
    assert.equal(await Ball.countDocuments(), balls);

    await Match.updateOne({ matchId: "demo" }, { nextActionAt: new Date(0) });
    await step();
    assert.equal((await demo()).phase, "second_innings");
  });

  await t.test("MI bats second and the equation updates every ball", async () => {
    // Target is 1 after the all-out above, so start a fresh cycle.
    await playInnings(outcome(1));
    await nextCycle();
    await startChase(30);
    const expected = [[4, 27, 119], [0, 27, 118], [1, 26, 117], [6, 20, 116]];
    for (const [runs, needed, left] of expected) {
      await step(outcome(runs));
      const event = events.at(-1);
      assert.match(event.batsman, /^MI /);
      assert.match(event.bowler, /^CSK /);
      assert.equal(event.runsRequired, needed);
      assert.equal(event.ballsRemaining, left);
      assert.ok(logs.includes(`MI NEED ${needed} RUNS FROM ${left} BALLS`));
    }
  });

  await t.test("MI wins with wickets in hand, then no more balls", async () => {
    for (let i = 0; i < 5; i += 1) await step(outcome(0, true));
    const match = await playInnings(outcome(6));
    assert.equal(match.result, "MUMBAI INDIANS WON BY 5 WICKETS");
    const balls = await Ball.countDocuments();
    await step(outcome(6), { matchResetDelayMs: 0 }); // starts the next cycle
    assert.equal(await Ball.countDocuments(), balls);
  });

  await t.test("CSK wins by runs at 20 overs, without a 0-ball equation", async () => {
    await startChase(50);
    logs = [];
    const match = await playInnings(script(...Array(20).fill(outcome(1))));
    assert.equal(match.score.legalBalls, 120);
    assert.equal(match.result, "CHENNAI SUPER KINGS WON BY 30 RUNS");
    assert.ok(!logs.some((l) => /FROM 0 BALLS/.test(l)));
  });

  await t.test("duplicate deliveries are rejected by the database", async () => {
    await step(); // new cycle
    await step(); // first ball
    const { _id, ...ball } = await Ball.findOne().sort({ seq: -1 }).lean();
    await assert.rejects(Ball.create(ball), { code: 11000 }); // same seq
    await assert.rejects(
      Ball.create({ ...ball, seq: ball.seq + 1000 }), // same over and ball
      { code: 11000 },
    );
  });

  await t.test("failed ball insert rolls everything back and unlocks", async () => {
    const before = await demo();
    const count = await Ball.countDocuments();
    const emitted = events.length;
    const create = Ball.create;
    Ball.create = async () => { throw new Error("forced failure"); };
    try {
      await assert.rejects(step(outcome(4)), /forced failure/);
    } finally {
      Ball.create = create;
    }
    const after = await demo();
    assert.equal(after.lastSeq, before.lastSeq);
    assert.deepEqual(after.score, before.score);
    assert.equal(await Ball.countDocuments(), count);
    assert.equal(events.length, emitted);
    assert.ok((await step()).event);
  });

  await t.test("overlapping calls bowl only once", async () => {
    const before = (await demo()).lastSeq;
    await Promise.all([step(), step(), step()]);
    assert.equal((await demo()).lastSeq, before + 1);
  });

  await t.test("a throwing event listener does not break the simulator", async () => {
    const bad = () => { throw new Error("listener"); };
    const realError = console.error;
    console.error = () => {};
    simulatorEvents.prependListener(BALL_COMMITTED, bad);
    try {
      await step();
      assert.ok((await step()).event);
    } finally {
      simulatorEvents.off(BALL_COMMITTED, bad);
      console.error = realError;
    }
  });

  await t.test("event payload", async () => {
    await playInnings(outcome(1));
    await step(); // start the second innings
    await step(outcome(4));
    const event = events.at(-1);
    assert.equal(event.matchId, "demo");
    assert.equal(event.innings, 2);
    assert.equal(event.seq, (await demo()).lastSeq);
    for (const key of ["cycle", "over", "ball", "batsman", "bowler", "runs",
      "extraType", "wicket", "scoreboard", "target", "runsRequired"]) {
      assert.notEqual(event[key], undefined, key);
    }
  });

  await t.test("sequence numbers are continuous and persisted", async () => {
    const seqs = (await Ball.find().sort({ seq: 1 }).lean()).map((b) => b.seq);
    assert.deepEqual(seqs, seqs.map((_, i) => i + 1));
    assert.equal((await demo()).lastSeq, seqs.length);
    assert.equal(await Match.countDocuments(), 1);
  });

  await t.test("a demo match left completed by the old code restarts safely", async () => {
    const count = await Ball.countDocuments();
    const { lastSeq } = await demo();
    await Match.collection.updateOne(
      { matchId: "demo" },
      {
        $set: { status: "completed", score: { runs: 50, wickets: 10, legalBalls: 30 } },
        $unset: { phase: 1, cycle: 1, nextActionAt: 1, innings: 1, target: 1, recentResults: 1 },
      },
    );
    await sim.prepareDemoMatch();
    const match = await nextCycle();
    assert.equal(match.lastSeq, lastSeq);
    assert.equal(await Ball.countDocuments(), count);
    // Old balls have no cycle field; the new cycle number must not clash.
    await step();
    assert.equal((await demo()).lastSeq, lastSeq + 1);
  });

  await t.test("startup repairs a lastSeq that is behind history", async () => {
    const { lastSeq } = await demo();
    await Match.updateOne({ matchId: "demo" }, { lastSeq: 0 });
    await sim.prepareDemoMatch();
    assert.equal((await demo()).lastSeq, lastSeq);
  });

  await t.test("HTTP: auth, roles, matches and balls", async () => {
    const call = async (path, { token, body } = {}) => {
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
    const account = { email: "fan@example.com", password: "Test@12345" };
    const signup = await call("/api/auth/signup", {
      body: { ...account, name: "Fan", role: "admin" },
    });
    assert.equal(signup.status, 201);
    assert.equal(signup.data.user.role, "fan");
    const login = await call("/api/auth/login", { body: account });
    assert.equal(login.status, 200);
    const { token } = login.data;

    assert.equal((await call("/api/health")).data.status, "ok");
    assert.equal((await call("/api/admin/test")).status, 401);
    assert.equal((await call("/api/admin/test", { token: "bad" })).status, 401);
    assert.equal((await call("/api/admin/test", { token })).status, 403);
    await User.updateOne({ email: account.email }, { role: "admin" });
    assert.equal((await call("/api/admin/test", { token })).status, 200);

    const matches = await call("/api/matches");
    assert.equal(matches.data.count, 1);
    const [board] = matches.data.matches;
    for (const key of ["matchId", "teams", "status", "currentInnings", "score",
      "innings", "target", "winner", "result", "cycle", "lastSeq"]) {
      assert.notEqual(board[key], undefined, key);
    }
    for (const score of [board.score, board.innings.first, board.innings.second]) {
      for (const key of ["runs", "wickets", "legalBalls", "overs"]) {
        assert.notEqual(score[key], undefined, key);
      }
    }
    const balls = await call("/api/matches/demo/balls?since=5");
    assert.equal(balls.status, 200);
    const seqs = balls.data.balls.map((b) => b.seq);
    assert.deepEqual(seqs, seqs.map((_, i) => i + 6)); // ascending, no gaps
    assert.equal((await call("/api/matches/demo/balls?since=-1")).status, 400);
    assert.equal((await call("/api/matches/nope/balls")).status, 404);
  });
});

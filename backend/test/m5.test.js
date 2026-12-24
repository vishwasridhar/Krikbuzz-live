// M5 on the real HTTP + WebSocket server, without a database: model methods
// are replaced by in-memory stand-ins. m5.integration.test.js uses MongoDB.
const test = require("node:test");
const assert = require("node:assert/strict");
const { WebSocket } = require("ws");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET = "test-only-secret-that-is-long-enough";
// Set before server.js loads .env, so a real key is never used by tests.
process.env.AI_API_KEY = "";
process.env.AI_BASE_URL = "";
process.env.AI_MODEL = "";
process.env.AI_COMMENTARY = "";

const { server, wss } = require("../server");
const Match = require("../models/match");
const Ball = require("../models/ball");
const User = require("../models/user");
const ChatMessage = require("../models/chatMessage");
const ChatCounter = require("../models/chatCounter");
const Commentary = require("../models/commentary");
const rooms = require("../services/matchRooms");
const { moderateMessage, moderateLocally } = require("../services/moderation");
const { handleCommentary } = require("../services/commentaryService");
const { simulatorEvents, BALL_COMMITTED } = require("../services/simulatorEvents");

const query = (value) => {
  const chain = {
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
  };
  for (const name of ["select", "lean", "sort", "limit", "populate"]) {
    chain[name] = () => chain;
  }
  return chain;
};

const users = Object.fromEntries(
  ["Asha", "Bala", "Chitra", "Dev", "Esha"].map((name, i) => {
    const id = String(i + 1).padStart(24, "0");
    return [name, { _id: id, name, token: jwt.sign({ userId: id }, process.env.JWT_SECRET) }];
  }),
);

const match = (matchId, id) => ({
  _id: id.repeat(24),
  matchId,
  cycle: 2,
  status: "live",
  phase: "second_innings",
  currentInnings: 2,
  totalOvers: 20,
  lastSeq: 0,
  target: 151,
  score: { runs: 61, wickets: 2, legalBalls: 45 },
  innings: { first: { runs: 150, wickets: 6, legalBalls: 120 } },
  teams: { home: { shortName: "CSK" }, away: { shortName: "MI" } },
});
const matches = { demo: match("demo", "a"), other: match("other", "b") };
const overBalls = [1, 2, 3].map((n) => ({
  over: 7, ball: n, batsman: "MI Batter 3", bowler: "CSK Bowler 3",
  runs: { total: [4, 0, 1][n - 1] }, wicket: { isWicket: n === 2 }, isLegalDelivery: true,
}));

const stored = [];
const commentaries = [];
const counters = {};

const stubDatabase = (t) => {
  t.mock.method(Match, "findOne", ({ matchId }) => query(matches[matchId] ?? null));
  t.mock.method(Ball, "find", () => query([...overBalls].reverse()));
  t.mock.method(User, "findById", (id) =>
    query(Object.values(users).find((u) => u._id === id) ?? null));
  t.mock.method(ChatCounter, "findOneAndUpdate", async ({ match: id }) => ({
    seq: (counters[id] = (counters[id] ?? 0) + 1),
  }));
  t.mock.method(ChatMessage, "create", async (data) => {
    const chat = {
      ...data,
      _id: String(stored.length + 1).padStart(24, "c"),
      createdAt: new Date(),
    };
    stored.push(chat);
    return chat;
  });
  t.mock.method(ChatMessage, "find", ({ match: id }) =>
    query(
      stored
        .filter((c) => c.match === id)
        .map((c) => ({ ...c, user: Object.values(users).find((u) => u._id === c.user) }))
        .reverse(),
    ));
  t.mock.method(Commentary, "exists", async ({ match: id, seq }) =>
    commentaries.some((c) => c.match === id && c.seq === seq));
  t.mock.method(Commentary, "create", async (data) => {
    commentaries.push(data);
    return data;
  });
  t.mock.method(console, "log", () => {});
  t.mock.method(console, "error", () => {});
};

const listen = async () => {
  server.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  return `127.0.0.1:${server.address().port}`;
};

const until = async (condition, label = "condition") => {
  for (let i = 0; i < 200; i += 1) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail(`timed out waiting for ${label}`);
};

// A WebSocket client that records everything it receives.
const connect = async (host, { matchId = "demo", token } = {}) => {
  const ws = new WebSocket(`ws://${host}/ws?matchId=${matchId}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  const received = [];
  ws.on("message", (raw) => received.push(JSON.parse(raw)));
  await new Promise((resolve, reject) => ws.once("open", resolve).once("error", reject));
  const of = (type) => received.filter((m) => m.type === type).map((m) => m.data ?? m);
  const next = async (type, count = 1) => {
    await until(() => of(type).length >= count, `${type} x${count}`);
    return of(type)[count - 1];
  };
  return {
    ws, of, next,
    send: (payload) => ws.send(JSON.stringify(payload)),
    say: (message) => ws.send(JSON.stringify({ type: "chat_send", message })),
  };
};

// Waits until the server has removed exactly these clients from their rooms.
const close = async (...clients) => {
  const members = () => rooms.size("demo") + rooms.size("other");
  const expected = members() - clients.length;
  for (const client of clients) client.ws.close();
  await until(() => members() === expected, "cleanup");
};

test("M5", async (t) => {
  stubDatabase(t);
  const host = await listen();
  t.after(() => {
    for (const ws of wss.clients) ws.terminate();
    server.close();
  });

  const post = async (path, user, body) => {
    const response = await fetch(`http://${host}${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(user && { authorization: `Bearer ${user.token}` }),
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  };

  await t.test("same room receives, other rooms do not, history survives reconnect", async () => {
    const a = await connect(host, { token: users.Asha.token });
    const b = await connect(host);
    const c = await connect(host, { matchId: "other", token: users.Chitra.token });
    b.send({ type: "auth", token: users.Bala.token });
    for (const client of [a, b, c]) await client.next("chat_history");
    assert.equal(rooms.size("demo"), 2);

    a.say("Whistle podu! 🦁💛");
    const got = await b.next("chat_message");
    for (const key of ["id", "matchId", "senderId", "username", "message", "createdAt", "seq"]) {
      assert.notEqual(got[key], undefined, key);
    }
    assert.equal(got.username, "Asha");
    assert.equal(got.senderId, users.Asha._id);
    assert.equal(got.message, "Whistle podu! 🦁💛");
    assert.equal((await a.next("chat_message")).id, got.id);
    assert.equal(stored.at(-1).message, "Whistle podu! 🦁💛");

    // Spoofed identity and room are ignored.
    b.send({ type: "chat_send", message: "Paltan forever", username: "Admin",
      senderId: users.Chitra._id, matchId: "other" });
    const second = await a.next("chat_message", 2);
    assert.deepEqual([second.username, second.matchId, second.seq], ["Bala", "demo", got.seq + 1]);

    // A REST message is delivered live too.
    const rest = await post("/api/chat/demo", users.Dev, { message: "Sent over REST" });
    assert.equal(rest.status, 201);
    assert.equal((await a.next("chat_message", 3)).username, "Dev");

    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(a.of("chat_message").length, 3); // no duplicates
    assert.equal(c.of("chat_message").length, 0);

    await close(a);
    assert.equal(rooms.size("demo"), 1);
    const again = await connect(host, { token: users.Asha.token });
    const history = await again.next("chat_history");
    assert.deepEqual(history.messages.map((m) => m.message),
      ["Whistle podu! 🦁💛", "Paltan forever", "Sent over REST"]);
    again.send({ type: "chat_history", limit: 2 });
    assert.ok(await again.next("chat_history", 2));
    await close(again, b, c);
    assert.equal(rooms.size("demo"), 0);
  });

  await t.test("unauthorized, invalid, abusive and spam messages", async () => {
    const watcher = await connect(host, { token: users.Bala.token });
    const guest = await connect(host);
    await watcher.next("chat_history");
    const before = stored.length;

    guest.say("hello");
    assert.equal((await guest.next("chat_error")).code, "unauthorized");
    guest.send({ type: "auth", token: "forged" });
    assert.equal((await guest.next("chat_error", 2)).code, "unauthorized");
    guest.send({ type: "chat_history" });
    assert.equal((await guest.next("chat_error", 3)).code, "unauthorized");

    const esha = await connect(host, { token: users.Esha.token });
    await esha.next("chat_history");
    const expected = [
      ["   ", "invalid_message"],
      ["x".repeat(501), "invalid_message"],
      [42, "invalid_message"],
      ["you fuuuck", "rejected"],
      ["visit http://win-money.example", "rejected"],
    ];
    for (const [i, [message, code]] of expected.entries()) {
      esha.say(message);
      assert.equal((await esha.next("chat_error", i + 1)).code, code, String(message));
    }
    assert.equal(stored.length, before);

    esha.say("Come on!");
    esha.say("come on!"); // repeat
    const repeat = await esha.next("chat_error", expected.length + 1);
    assert.equal(repeat.code, "rate_limited");
    assert.ok(repeat.retryAfterSeconds >= 1);
    assert.equal(stored.length, before + 1);
    assert.equal(guest.of("chat_message").length, 0);
    await close(watcher, guest, esha);
  });

  await t.test("moderation: banter passes, abuse and spam do not", () => {
    for (const ok of ["CSK will destroy MI today", "What a killer shot!", "bloody brilliant",
      "SIXXXXXXX!!! 🔥🔥🔥", "MI is going to kill it", "Classic assist from the skipper",
      "Dhoni finishes off in style", "I will kill time till the next over"]) {
      assert.equal(moderateLocally(ok), null, ok);
    }
    for (const bad of ["you b1tch", "f u c k off", "go kill yourself", "i will kill you",
      "www.spam.example", "six ".repeat(10), "a".repeat(60)]) {
      assert.notEqual(moderateLocally(bad), null, bad);
    }
  });

  const fakeAi = (t2, reply) => {
    Object.assign(process.env, {
      AI_API_KEY: "test-key", AI_BASE_URL: "http://ai.invalid/v1", AI_MODEL: "test-model",
    });
    const realFetch = global.fetch;
    const mock = t2.mock.method(global, "fetch", async (url, options) => {
      if (!String(url).startsWith("http://ai.invalid")) return realFetch(url, options);
      const content = await reply(JSON.parse(options.body));
      return Response.json({ choices: [{ message: { content } }] });
    });
    t2.after(() => { process.env.AI_API_KEY = ""; });
    return mock;
  };
  const down = () => { throw new Error("provider down"); };

  await t.test("AI moderation can reject; its failure does not crash", async (t2) => {
    fakeAi(t2, () => '{"allowed": false}');
    assert.equal((await moderateMessage("subtle abuse")).allowed, false);
    global.fetch.mock.mockImplementation(async () => down());
    assert.equal((await moderateMessage("lovely cover drive")).allowed, true);
    assert.equal((await moderateMessage("you bastard")).allowed, false);
  });

  const event = (seq, extra = {}) => ({
    matchId: "demo", matchObjectId: matches.demo._id, cycle: 2, seq, innings: 2,
    over: 7, ball: 3, batsman: "MI Batter 3", bowler: "CSK Bowler 3",
    runs: { batter: 4, extras: 0, total: 4 }, wicket: { isWicket: false },
    scoreboard: { runs: 61, wickets: 2, legalBalls: 45, overs: "7.3" },
    target: 151, runsRequired: 90, ballsRemaining: 75, phase: "second_innings", result: null,
    ...extra,
  });

  await t.test("commentary is stored, broadcast once, and never duplicated", async () => {
    const viewer = await connect(host);
    const elsewhere = await connect(host, { matchId: "other" });
    await Promise.all([handleCommentary(event(101)), handleCommentary(event(101))]);
    await handleCommentary(event(101));
    const line = await viewer.next("commentary");
    assert.match(line.text, /CSK Bowler 3 to MI Batter 3: FOUR.*90 needed from 75 balls/);
    assert.equal(line.source, "fallback");
    assert.equal(commentaries.filter((c) => c.seq === 101).length, 1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(viewer.of("commentary").length, 1);
    assert.equal(elsewhere.of("commentary").length, 0);
    await close(viewer, elsewhere);
  });

  await t.test("AI commentary is used, and bad or failed AI falls back", async (t2) => {
    const viewer = await connect(host);
    fakeAi(t2, () => "A crisp FOUR, 90 needed now.");
    await handleCommentary(event(102));
    assert.equal(commentaries.at(-1).source, "ai");

    global.fetch.mock.mockImplementation(async () =>
      Response.json({ choices: [{ message: { content: "His 57th four of the season!" } }] }));
    await handleCommentary(event(103));
    assert.equal(commentaries.at(-1).source, "fallback"); // invented number

    global.fetch.mock.mockImplementation(async () => down());
    await handleCommentary(event(104));
    assert.equal(commentaries.at(-1).source, "fallback");
    await close(viewer);
  });

  await t.test("a hanging AI never delays the event emitter", async (t2) => {
    const viewer = await connect(host);
    let release;
    fakeAi(t2, () => new Promise((resolve) => { release = resolve; }));
    const started = Date.now();
    simulatorEvents.emit(BALL_COMMITTED, event(105));
    assert.ok(Date.now() - started < 100);
    await until(() => release, "AI call");
    assert.ok(!commentaries.some((c) => c.seq === 105));
    release("FOUR!");
    await until(() => commentaries.some((c) => c.seq === 105), "commentary");
    await close(viewer);
  });

  await t.test("ask the match answers from stored data", async (t2) => {
    const ask = (question, matchId = "demo") =>
      post("/api/ask", users.Asha, { matchId, question });
    const expected = [
      ["Who is winning currently?", /not decided yet.*61\/2.*90 from 75/],
      ["How many runs are required?", /need 90 from 75 balls with 8 wickets/],
      ["What is the current run rate?", /run rate is 8\.13/],
      ["What is the required run rate?", /required run rate is 7\.2\b/],
      ["How many wickets have fallen?", /lost 2 wickets/],
      ["Who is batting?", /MI are batting.*MI Batter 3/],
      ["What happened in the last over?", /Over 8 \(so far\): 4, W, 1 - 5 runs, 1 wickets/],
    ];
    for (const [question, pattern] of expected) {
      const { status, data } = await ask(question);
      assert.equal(status, 200, question);
      assert.match(data.answer, pattern, question);
    }
    assert.equal((await ask("Who is batting?", "nope")).status, 404);
    assert.equal((await ask("Who is batting?", { $ne: 1 })).status, 400);
    assert.equal((await ask("")).status, 400);
    assert.equal((await ask(undefined)).status, 400);
    assert.equal((await post("/api/ask", null, { matchId: "demo", question: "score?" })).status, 401);

    fakeAi(t2, down);
    const fallback = await ask("Tell me about the weather");
    assert.equal(fallback.status, 200);
    assert.equal(fallback.data.source, "fallback");
    assert.match(fallback.data.answer, /61\/2/);
  });
});

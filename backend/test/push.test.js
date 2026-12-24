const test = require("node:test");
const assert = require("node:assert");
const express = require("express");
const { createWicketNotifier } = require("../services/pushService");
const { createPushRouter, isPushEndpoint } = require("../routes/push");

process.env.VAPID_PUBLIC_KEY = "test-public";
process.env.VAPID_PRIVATE_KEY = "test-private";

const event = {
  matchId: "demo",
  batsman: "A",
  bowler: "B",
  wicket: { isWicket: true, playerOut: "A" },
  scoreboard: { runs: 50, wickets: 2, overs: "6.1" },
};
const subs = [1, 2].map((n) => ({ endpoint: `https://fcm.googleapis.com/${n}`, keys: {} }));
const model = (deleted) => ({
  find: () => ({ lean: async () => subs }),
  deleteOne: async (q) => deleted.push(q.endpoint),
});

test("only wickets notify, and expired subscriptions are removed", async () => {
  const sent = [];
  const deleted = [];
  const notify = createWicketNotifier({
    Model: model(deleted),
    send: async (sub, payload) => {
      if (sub.endpoint.endsWith("2")) throw Object.assign(new Error("gone"), { statusCode: 410 });
      sent.push(JSON.parse(payload));
    },
  });

  await notify({ ...event, wicket: { isWicket: false } });
  assert.equal(sent.length, 0);
  await notify(event);
  assert.equal(sent.length, 1);
  assert.match(sent[0].title, /WICKET/);
  assert.deepEqual(deleted, [subs[1].endpoint]);
});

test("only real push services are accepted", () => {
  assert.ok(isPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/abc"));
  for (const bad of [
    "http://fcm.googleapis.com/x",
    "https://localhost/x",
    "https://169.254.169.254/x",
    "https://fcm.googleapis.com.evil.com/x",
    "https://fcm.googleapis.com:8443/x",
  ]) assert.equal(isPushEndpoint(bad), false, bad);
});

test("subscribe validates and saves", async () => {
  const saved = [];
  const app = express();
  app.use(express.json());
  app.use(createPushRouter({
    Model: { updateOne: async (...args) => saved.push(args) },
    auth: (req, res, next) => { req.user = { _id: "u1" }; next(); },
  }));
  const server = app.listen(0);
  const post = (endpoint) =>
    fetch(`http://127.0.0.1:${server.address().port}/subscribe`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ matchId: "demo", subscription: { endpoint, keys: { p256dh: "abc", auth: "def" } } }),
    });
  try {
    assert.equal((await post("https://evil.example/x")).status, 400);
    assert.equal((await post(subs[0].endpoint)).status, 201);
    assert.equal(saved.length, 1);
  } finally {
    server.close();
  }
});

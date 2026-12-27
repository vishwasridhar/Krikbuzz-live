const test = require("node:test");
const assert = require("node:assert");
const real = require("../services/realMatch");

const live = (overs, extra = {}) => ({
  match: { is_complete: false, format: "T20", team1: { name: "India" }, team2: { name: "Australia" } },
  live: { state: "In Progress", innings_id: 1, overs, innings: [{ innings_id: 1, overs }], ...extra },
});

test("next over is one that has not started", () => {
  assert.equal(real.nextOver(live(28.3)).over, 30);
  assert.equal(real.nextOver(live(28)).over, 29);
  assert.equal(real.nextOver(live(28.6)).over, 30);
  assert.equal(real.nextOver(live(28, { state: "Stumps" })), null);
});

test("over predictions wait for the over to finish", () => {
  const p = { kind: "over", key: "1:30", pick: "6-10" };
  const overs = { overs: [{ over: 30, runs: 8 }] };
  assert.equal(real.judge(p, live(29.3), overs), null);
  assert.deepEqual(real.judge(p, live(30), overs), { status: "settled", points: 10 });
  assert.equal(real.judge({ ...p, pick: "11+" }, live(30), overs).points, 0);
  const done = live(29.3);
  done.match.is_complete = true;
  assert.equal(real.judge(p, done, overs).status, "void");
});

test("winner predictions settle from the result", () => {
  const data = live(20);
  const p = { kind: "winner", pick: "India" };
  assert.equal(real.judge(p, data), null);
  data.match.is_complete = true;
  data.match.result = { type: "win", winning_team: "India" };
  assert.equal(real.judge(p, data).points, 50);
  data.match.result = { type: "abandon" };
  assert.equal(real.judge(p, data).status, "void");
});

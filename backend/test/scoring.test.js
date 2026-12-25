const test = require("node:test");
const assert = require("node:assert/strict");
const {
  generateDelivery,
  formatOvers,
  formatDuration,
  isInningsOver,
  calculateResult,
} = require("../services/scoring");
const { getSimulatorConfig } = require("../config/simulatorConfig");

const teams = {
  home: { name: "Chennai Super Kings", shortName: "CSK" },
  away: { name: "Mumbai Indians", shortName: "MI" },
};

test("overs are formatted from legal balls", () => {
  assert.equal(formatOvers(0), "0.0");
  assert.equal(formatOvers(5), "0.5");
  assert.equal(formatOvers(6), "1.0");
  assert.equal(formatOvers(120), "20.0");
});

test("deliveries cover exactly 0,1,2,3,4,6 and wickets", () => {
  const seen = new Set();
  for (let i = 0; i < 1000; i += 1) {
    const d = generateDelivery(() => i / 1000);
    seen.add(d.wicket ? "W" : d.runs);
  }
  assert.deepEqual([...seen].map(String).sort(), ["0", "1", "2", "3", "4", "6", "W"]);
});

test("innings ends on wickets, overs or target", () => {
  const base = { totalOvers: 20, innings: 2, target: 100 };
  const over = (runs, wickets, legalBalls, extra = {}) =>
    isInningsOver({ ...base, ...extra, score: { runs, wickets, legalBalls } });
  assert.equal(over(99, 9, 119), false);
  assert.equal(over(100, 0, 1), true);
  assert.equal(over(0, 10, 20), true);
  assert.equal(over(0, 0, 120), true);
  assert.equal(over(150, 0, 1, { innings: 1, target: null }), false);
});

test("results: wickets, runs, tie and singular wording", () => {
  const result = (a, b) =>
    calculateResult({ first: a, second: b, teams }).result;
  assert.equal(
    result({ runs: 165 }, { runs: 166, wickets: 6 }),
    "MUMBAI INDIANS WON BY 4 WICKETS",
  );
  assert.equal(
    result({ runs: 165 }, { runs: 167, wickets: 9 }),
    "MUMBAI INDIANS WON BY 1 WICKET",
  );
  assert.equal(
    result({ runs: 165 }, { runs: 164, wickets: 3 }),
    "CHENNAI SUPER KINGS WON BY 1 RUN",
  );
  assert.equal(result({ runs: 165 }, { runs: 165, wickets: 10 }), "MATCH TIED");
});

test("innings break defaults to none, so the demo stays live", () => {
  const saved = process.env.INNINGS_BREAK_MS;
  delete process.env.INNINGS_BREAK_MS;
  try {
    assert.equal(getSimulatorConfig().inningsBreakMs, 0);
  } finally {
    if (saved !== undefined) process.env.INNINGS_BREAK_MS = saved;
  }
});

test("durations are readable", () => {
  assert.equal(formatDuration(300000), "5 MINUTES");
  assert.equal(formatDuration(200000), "3 MINUTES 20 SECONDS");
  assert.equal(formatDuration(1000), "1 SECOND");
  assert.equal(formatDuration(0), "0 SECONDS");
});

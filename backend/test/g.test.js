const test = require("node:test");
const assert = require("node:assert");
const { inningsFacts, writeSummary } = require("../services/summaryService");
const { answerQuestion } = require("../services/askService");

const ball = (over, batter, wicket = false) => ({
  over, batsman: "CSK Batter 1", isLegalDelivery: true,
  runs: { batter, total: batter }, wicket: { isWicket: wicket },
});
const facts = inningsFacts("CSK", [ball(0, 4), ball(0, 6), ball(1, 0, true)]);

const withAi = (t, content) => {
  Object.assign(process.env, { AI_API_KEY: "k", AI_BASE_URL: "http://ai.invalid", AI_MODEL: "m" });
  t.mock.method(global, "fetch", async () => Response.json({ choices: [{ message: { content } }] }));
  t.after(() => { process.env.AI_API_KEY = ""; });
};

test("innings summary: counted facts, AI wording, safe fallback", async (t) => {
  assert.deepEqual([facts.runs, facts.wickets, facts.fours, facts.sixes, facts.bestOverRuns], [10, 1, 1, 1, 10]);

  await t.test("AI off", async () => {
    process.env.AI_API_KEY = "";
    const out = await writeSummary(facts, null);
    assert.equal(out.source, "fallback");
    assert.equal(out.highlights.length, 3);
  });
  await t.test("good AI reply", async (t2) => {
    withAi(t2, '{"summary":"CSK made 10.","highlights":["One six.","One four.","A wicket fell."]}');
    assert.equal((await writeSummary(facts, null)).source, "ai");
  });
  await t.test("invented number is rejected", async (t2) => {
    withAi(t2, '{"summary":"CSK made 999.","highlights":["a","b","c"]}');
    assert.equal((await writeSummary(facts, null)).source, "fallback");
  });
});

const match = {
  battingTeam: "CSK", phase: "first_innings", result: null,
  score: { runs: 10, wickets: 1, overs: "0.3" },
};

test("ask: AI answers any question, match data is the backup", async (t) => {
  await t.test("top scorer comes from the data", async () => {
    process.env.AI_API_KEY = "";
    const facts = { ...match, topBatters: [{ name: "Gaikwad", runs: 7 }] };
    assert.match((await answerQuestion("Who is the top scorer?", facts)).answer, /Gaikwad.*7 runs/);
  });
  await t.test("invented match number falls back to the data", async (t2) => {
    withAi(t2, "CSK have lost 7 wickets.");
    assert.equal((await answerQuestion("How many wickets?", match)).source, "match-data");
  });
  await t.test("off-topic is refused", async () => {
    process.env.AI_API_KEY = "";
    assert.match((await answerQuestion("What is LBW?", match)).answer, /only answer questions about this match/);
  });
});

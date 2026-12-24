// A short AI recap with three highlights when an innings ends.
const Ball = require("../models/ball");
const InningsSummary = require("../models/inningsSummary");
const ai = require("./aiClient");
const rooms = require("./matchRooms");
const { formatOvers } = require("./scoring");

const ENDED = ["innings_break", "match_break"];

// All numbers are counted here; the AI only words them.
const inningsFacts = (team, balls) => {
  const overs = new Map();
  const batters = new Map();
  let runs = 0;
  let wickets = 0;
  let fours = 0;
  let sixes = 0;
  let legalBalls = 0;

  for (const ball of balls) {
    runs += ball.runs.total;
    if (ball.isLegalDelivery) legalBalls += 1;
    if (ball.wicket?.isWicket) wickets += 1;
    if (ball.runs.batter === 4) fours += 1;
    if (ball.runs.batter === 6) sixes += 1;
    overs.set(ball.over + 1, (overs.get(ball.over + 1) ?? 0) + ball.runs.total);
    batters.set(ball.batsman, (batters.get(ball.batsman) ?? 0) + ball.runs.batter);
  }
  const best = (map) => [...map].sort((a, b) => b[1] - a[1])[0];
  const [bestOver, bestOverRuns] = best(overs) ?? [0, 0];
  const [topBatter, topBatterRuns] = best(batters) ?? ["-", 0];

  return {
    team, runs, wickets, overs: formatOvers(legalBalls), fours, sixes,
    topBatter, topBatterRuns, bestOver, bestOverRuns,
  };
};

const templateSummary = (f, result) => ({
  summary: `${f.team} made ${f.runs}/${f.wickets} in ${f.overs} overs.${result ? ` ${result}.` : ""}`,
  highlights: [
    `${f.topBatter} top-scored with ${f.topBatterRuns}.`,
    `Over ${f.bestOver} was the biggest, with ${f.bestOverRuns} runs.`,
    `${f.fours} fours, ${f.sixes} sixes and ${f.wickets} wickets in the innings.`,
  ],
});

const SYSTEM_PROMPT = `You summarise a finished cricket innings.
Reply with JSON only: {"summary":"one or two sentences","highlights":["...","...","..."]}
Give exactly 3 short highlights. Use only the facts in the JSON and never invent or calculate numbers.`;

const writeSummary = async (facts, result) => {
  if (ai.isAiEnabled()) {
    try {
      const reply = await ai.complete({
        system: SYSTEM_PROMPT,
        user: JSON.stringify({ ...facts, result }),
        timeoutMs: 15000,
      });
      const data = JSON.parse(reply.slice(reply.indexOf("{"), reply.lastIndexOf("}") + 1));
      const lines = [data.summary, ...(data.highlights ?? [])];
      const valid =
        data.highlights?.length === 3 &&
        lines.every((line) => typeof line === "string" && line.trim() && line.length <= 200) &&
        // "3 highlights" style numbering is not expected inside the text.
        ai.usesOnlyKnownNumbers(lines.join(" "), { ...facts, result });
      if (valid) return { summary: data.summary, highlights: data.highlights, source: "ai" };
      console.error("AI summary rejected: wrong shape or unknown numbers");
    } catch (error) {
      console.error("AI summary unavailable:", error.message);
    }
  }
  return { ...templateSummary(facts, result), source: "fallback" };
};

// BALL_COMMITTED listener: acts on the ball that ends an innings. Never rejects.
const handleInningsSummary = async (event) => {
  if (!ENDED.includes(event?.phase) || !event.matchObjectId) return;
  const key = { match: event.matchObjectId, cycle: event.cycle, innings: event.innings };
  try {
    if (await InningsSummary.exists(key)) return;
    const balls = await Ball.find({ matchId: key.match, cycle: key.cycle, innings: key.innings })
      .sort({ seq: 1 })
      .lean();
    if (!balls.length) return;

    const team = balls[0].batsman.split(" ")[0];
    const facts = inningsFacts(team, balls);
    const data = {
      matchId: event.matchId,
      cycle: key.cycle,
      innings: key.innings,
      team,
      score: `${facts.runs}/${facts.wickets}`,
      ...(await writeSummary(facts, event.result)),
    };
    await InningsSummary.create({ match: key.match, ...data });
    rooms.broadcast(event.matchId, "summary", data);
  } catch (error) {
    if (error.code !== 11000) console.error("Innings summary error:", error.message);
  }
};

module.exports = { handleInningsSummary, inningsFacts, writeSummary };

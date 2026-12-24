// Every number here comes from MongoDB; the AI never has to calculate one.
const Match = require("../models/match");
const Ball = require("../models/ball");
const { formatOvers } = require("./scoring");

const rate = (runs, balls) => (balls > 0 ? Number(((runs * 6) / balls).toFixed(2)) : null);

const getMatchFacts = async (matchId) => {
  const match = await Match.findOne({ matchId }).lean();
  if (!match) return null;

  const innings = match.currentInnings;
  const [batting, bowling] =
    innings === 1
      ? [match.teams.home, match.teams.away]
      : [match.teams.away, match.teams.home];
  const { runs, wickets, legalBalls } = match.score;
  const ballsRemaining = match.totalOvers * 6 - legalBalls;
  const chasing = match.phase === "second_innings";

  // Newest first. Twelve balls always cover the latest over.
  const recent = await Ball.find({ matchId: match._id, cycle: match.cycle, innings })
    .sort({ seq: -1 })
    .limit(12)
    .lean();
  const latest = recent[0];
  const overBalls = latest
    ? recent.filter((ball) => ball.over === latest.over).reverse()
    : [];

  return {
    matchId,
    teams: [match.teams.home.shortName, match.teams.away.shortName],
    status: match.status,
    phase: match.phase,
    innings,
    battingTeam: batting.shortName,
    bowlingTeam: bowling.shortName,
    score: { runs, wickets, overs: formatOvers(legalBalls) },
    totalOvers: match.totalOvers,
    ballsRemaining,
    currentRunRate: rate(runs, legalBalls),
    firstInnings:
      match.phase === "first_innings" ? null : {
        team: match.teams.home.shortName,
        runs: match.innings.first.runs,
        wickets: match.innings.first.wickets,
      },
    target: match.phase === "first_innings" ? null : match.target,
    runsRequired: chasing ? Math.max(match.target - runs, 0) : null,
    requiredRunRate: chasing ? rate(Math.max(match.target - runs, 0), ballsRemaining) : null,
    result: match.phase === "match_break" ? match.result : null,
    lastBall: latest ? { batter: latest.batsman, bowler: latest.bowler } : null,
    lastOver: latest
      ? {
          number: latest.over + 1,
          complete: overBalls.filter((b) => b.isLegalDelivery).length === 6,
          balls: overBalls.map((b) => (b.wicket?.isWicket ? "W" : String(b.runs.total))),
          runs: overBalls.reduce((sum, b) => sum + b.runs.total, 0),
          wickets: overBalls.filter((b) => b.wicket?.isWicket).length,
        }
      : null,
  };
};

module.exports = { getMatchFacts };

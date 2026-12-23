const Match = require("../models/match");
const Prediction = require("../models/prediction");

const CORRECT_POINTS = 10;

// Only pending predictions are matched, so running this again changes nothing
// and points can never be awarded twice. A tie makes every prediction wrong.
const settleCycle = async ({ match, cycle, winner }) => {
  const pending = { match, cycle, status: "pending" };
  const settled = { status: "settled", actualWinner: winner };

  const correct = await Prediction.updateMany(
    { ...pending, predictedWinner: winner },
    { $set: { ...settled, points: CORRECT_POINTS } },
  );
  const incorrect = await Prediction.updateMany(
    { ...pending, predictedWinner: { $ne: winner } },
    { $set: { ...settled, points: 0 } },
  );

  return correct.modifiedCount + incorrect.modifiedCount;
};

// Settles every pending prediction whose cycle is in Match.recentResults.
// Unfinished cycles have no result there, so they stay pending.
const reconcilePredictions = async () => {
  const groups = await Prediction.aggregate([
    { $match: { status: "pending" } },
    { $group: { _id: { match: "$match", cycle: "$cycle" } } },
  ]);
  if (groups.length === 0) return 0;

  const matches = await Match.find({
    _id: { $in: groups.map((group) => group._id.match) },
  })
    .select("recentResults")
    .lean();
  const byId = new Map(matches.map((match) => [String(match._id), match]));

  let total = 0;
  for (const { _id } of groups) {
    const result = byId
      .get(String(_id.match))
      ?.recentResults?.find((entry) => entry.cycle === _id.cycle);
    if (!result?.winner) continue;

    total += await settleCycle({
      match: _id.match,
      cycle: _id.cycle,
      winner: result.winner,
    });
  }
  return total;
};

// BALL_COMMITTED listener. It never throws or rejects, so it cannot disturb
// the simulator or the other listeners. Reconciling (not just the current
// cycle) also retries anything an earlier attempt missed.
const handlePredictionSettlement = async (event) => {
  if (event?.status !== "completed") return;

  try {
    const count = await reconcilePredictions();
    if (count) console.log(`PREDICTIONS SETTLED: ${count}`);
  } catch (error) {
    console.error("Prediction settlement error:", error.message);
  }
};

module.exports = {
  CORRECT_POINTS,
  settleCycle,
  reconcilePredictions,
  handlePredictionSettlement,
};

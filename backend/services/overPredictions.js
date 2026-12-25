const Ball = require("../models/ball");
const OverPrediction = require("../models/overPrediction");

const POINTS = 5;
const bucketFor = (runs) => (runs <= 5 ? "0-5" : runs <= 10 ? "6-10" : "11+");

// Settle every pending prediction for one completed over. Idempotent:
// only pending rows are touched, so points can never be awarded twice.
const settleOver = async ({ matchObjectId, cycle, innings, over }) => {
  const pending = await OverPrediction.exists({
    match: matchObjectId, cycle, innings, over, status: "pending",
  });
  if (!pending) return 0;
  const [row] = await Ball.aggregate([
    { $match: { matchId: pending.match, cycle, innings, over } },
    { $group: { _id: null, runs: { $sum: "$runs.total" } } },
  ]);
  const actualRuns = row?.runs ?? 0;
  const bucket = bucketFor(actualRuns);
  const base = { match: pending.match, cycle, innings, over, status: "pending" };
  const correct = await OverPrediction.updateMany(
    { ...base, bucket },
    { $set: { status: "settled", actualRuns, points: POINTS } },
  );
  const incorrect = await OverPrediction.updateMany(
    { ...base, bucket: { $ne: bucket } },
    { $set: { status: "settled", actualRuns, points: 0 } },
  );
  return (correct.modifiedCount || 0) + (incorrect.modifiedCount || 0);
};

// Runs on every committed ball; settles the over when it completes
// (6 legal balls) or when the innings ends mid-over.
const handleOverSettlement = async (event) => {
  try {
    if (!event?.matchObjectId) return;
    const legalBalls = event.scoreboard?.legalBalls ?? 0;
    const overComplete = legalBalls > 0 && legalBalls % 6 === 0;
    const inningsEnded =
      event.phase === "innings_break" || event.phase === "match_break" ||
      event.status !== "live";
    if (!overComplete && !inningsEnded) return;
    await settleOver({
      matchObjectId: event.matchObjectId,
      cycle: event.cycle,
      innings: event.innings,
      over: event.over,
    });
  } catch (error) {
    console.error("Over prediction settlement error:", error.message);
  }
};

module.exports = { handleOverSettlement, settleOver, bucketFor, POINTS };

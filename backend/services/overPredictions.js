const Ball = require("../models/ball");
const OverPrediction = require("../models/overPrediction");

const BUCKETS = ["0-5", "6-10", "11+"];
const POINTS = 10; // the right bucket
const NEAR_POINTS = 3; // the bucket next to the right one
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
  let settled = 0;
  for (const choice of BUCKETS) {
    const distance = Math.abs(BUCKETS.indexOf(choice) - BUCKETS.indexOf(bucket));
    const points = distance === 0 ? POINTS : distance === 1 ? NEAR_POINTS : 0;
    const result = await OverPrediction.updateMany(
      { ...base, bucket: choice },
      { $set: { status: "settled", actualRuns, points } },
    );
    settled += result.modifiedCount || 0;
  }
  return settled;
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

module.exports = { handleOverSettlement, settleOver, bucketFor, BUCKETS, POINTS, NEAR_POINTS };

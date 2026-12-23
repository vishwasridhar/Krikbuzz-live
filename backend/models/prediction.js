const mongoose = require("mongoose");

const predictionSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    match: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Match",
      required: true,
    },
    matchId: { type: String, required: true },
    cycle: { type: Number, required: true, min: 1 },
    predictedWinner: { type: String, required: true, enum: ["CSK", "MI"] },
    // "CSK", "MI" or "TIE" once settled.
    actualWinner: { type: String, default: null },
    points: { type: Number, default: 0, min: 0 },
    status: { type: String, enum: ["pending", "settled"], default: "pending" },
  },
  { timestamps: true },
);

// One prediction per user, per match, per cycle.
predictionSchema.index({ user: 1, match: 1, cycle: 1 }, { unique: true });
// Settlement looks up pending predictions; the leaderboard reads settled ones.
predictionSchema.index({ status: 1, match: 1, cycle: 1 });

module.exports = mongoose.model("Prediction", predictionSchema);

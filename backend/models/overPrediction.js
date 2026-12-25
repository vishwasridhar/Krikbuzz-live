const mongoose = require("mongoose");

const overPredictionSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    match: { type: mongoose.Schema.Types.ObjectId, ref: "Match", required: true },
    matchId: { type: String, required: true },
    cycle: { type: Number, required: true, min: 1 },
    innings: { type: Number, required: true, min: 1, max: 2 },
    over: { type: Number, required: true, min: 0 },
    bucket: { type: String, required: true, enum: ["0-5", "6-10", "11+"] },
    actualRuns: { type: Number, default: null },
    points: { type: Number, default: 0, min: 0 },
    status: { type: String, enum: ["pending", "settled"], default: "pending" },
  },
  { timestamps: true },
);

// One over prediction per user, per over.
overPredictionSchema.index(
  { user: 1, match: 1, cycle: 1, innings: 1, over: 1 },
  { unique: true },
);
overPredictionSchema.index({ status: 1, match: 1, cycle: 1, innings: 1, over: 1 });

module.exports = mongoose.model("OverPrediction", overPredictionSchema);

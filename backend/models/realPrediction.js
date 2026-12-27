const mongoose = require("mongoose");

// Predictions on real matches, kept apart from the simulator's collections.
const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    matchId: { type: String, required: true },
    kind: { type: String, enum: ["winner", "over"], required: true },
    key: { type: String, default: "" }, // "innings:over" for over predictions
    pick: { type: String, required: true },
    points: { type: Number, default: 0 },
    status: { type: String, enum: ["pending", "settled", "void"], default: "pending" },
  },
  { timestamps: true },
);
schema.index({ user: 1, matchId: 1, kind: 1, key: 1 }, { unique: true });
schema.index({ status: 1, matchId: 1 });

module.exports = mongoose.model("RealPrediction", schema);

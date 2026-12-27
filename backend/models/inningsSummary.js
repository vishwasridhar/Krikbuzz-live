const mongoose = require("mongoose");

const inningsSummarySchema = new mongoose.Schema(
  {
    match: { type: mongoose.Schema.Types.ObjectId, ref: "Match", required: true },
    matchId: { type: String, required: true },
    cycle: { type: Number, required: true },
    innings: { type: Number, required: true },
    team: { type: String, required: true },
    score: { type: String, required: true },
    summary: { type: String, required: true, maxlength: 600 },
    highlights: {
      type: [{ type: String, maxlength: 200 }],
      validate: (list) => list.length === 3,
    },
    source: { type: String, enum: ["ai", "fallback"], required: true },
  },
  { timestamps: true },
);

// One summary per innings, even with several server instances.
inningsSummarySchema.index({ match: 1, cycle: 1, innings: 1 }, { unique: true });

module.exports = mongoose.model("InningsSummary", inningsSummarySchema);

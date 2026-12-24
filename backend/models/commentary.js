const mongoose = require("mongoose");

const commentarySchema = new mongoose.Schema(
  {
    match: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Match",
      required: true,
    },
    matchId: { type: String, required: true },
    cycle: { type: Number, required: true },
    seq: { type: Number, required: true },
    innings: { type: Number, required: true },
    over: { type: Number, required: true },
    ball: { type: Number, required: true },
    text: { type: String, required: true, maxlength: 500 },
    source: { type: String, enum: ["ai", "fallback"], required: true },
  },
  { timestamps: true },
);

// seq never resets within a match, so this is one commentary per delivery.
commentarySchema.index({ match: 1, seq: 1 }, { unique: true });

module.exports = mongoose.model("Commentary", commentarySchema);

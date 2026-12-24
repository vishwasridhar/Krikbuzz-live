const mongoose = require("mongoose");

const chatMessageSchema = new mongoose.Schema(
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
    message: { type: String, required: true, trim: true, maxlength: 500 },
    // Per-match order. Messages saved before M5 have none.
    seq: { type: Number, default: null },
  },
  { timestamps: true },
);

// Newest-first history of one match; _id breaks ties between equal timestamps.
chatMessageSchema.index({ match: 1, createdAt: -1, _id: -1 });

module.exports = mongoose.model("ChatMessage", chatMessageSchema);

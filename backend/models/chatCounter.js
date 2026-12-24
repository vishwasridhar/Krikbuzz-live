const mongoose = require("mongoose");

// Next chat sequence number per match. Kept apart from Match so that chat
// never causes write conflicts with the ball simulator's transactions.
const chatCounterSchema = new mongoose.Schema({
  match: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Match",
    required: true,
    unique: true,
  },
  seq: { type: Number, default: 0 },
});

module.exports = mongoose.model("ChatCounter", chatCounterSchema);

const mongoose = require("mongoose");

const ballSchema = new mongoose.Schema(
  {
    matchId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Match",
      required: true,
    },

    // Demo cycle. Not required: balls stored before cycles existed lack it.
    cycle: {
      type: Number,
      min: 1,
    },

    innings: {
      type: Number,
      required: true,
      min: 1,
      max: 2,
    },

    seq: {
      type: Number,
      required: true,
      min: 1,
    },

    over: {
      type: Number,
      required: true,
      min: 0,
    },

    ball: {
      type: Number,
      required: true,
      min: 1,
    },

    batsman: {
      type: String,
      required: true,
      trim: true,
    },

    bowler: {
      type: String,
      required: true,
      trim: true,
    },

    runs: {
      batter: {
        type: Number,
        default: 0,
        min: 0,
      },
      extras: {
        type: Number,
        default: 0,
        min: 0,
      },
      total: {
        type: Number,
        required: true,
        min: 0,
      },
    },

    extraType: {
      type: String,
      enum: ["none", "wide", "no-ball", "bye", "leg-bye", "penalty"],
      default: "none",
    },

    isLegalDelivery: {
      type: Boolean,
      required: true,
    },

    wicket: {
      isWicket: {
        type: Boolean,
        default: false,
      },
      playerOut: {
        type: String,
        default: null,
      },
      dismissalType: {
        type: String,
        default: null,
      },
    },
  },
  {
    timestamps: true,
  },
);

// Every ball must have a unique sequence number within its match.
ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });

// Retrieve deliveries in sequence order.
ballSchema.index({ matchId: 1, innings: 1, seq: 1 });

// The same legal delivery cannot be stored twice.
ballSchema.index(
  { matchId: 1, cycle: 1, innings: 1, over: 1, ball: 1 },
  {
    unique: true,
    partialFilterExpression: {
      isLegalDelivery: true,
      cycle: { $exists: true },
    },
  },
);

module.exports = mongoose.model("Ball", ballSchema);

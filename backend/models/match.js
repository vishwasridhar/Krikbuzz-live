const mongoose = require("mongoose");

const matchSchema = new mongoose.Schema(
  {
    matchId: {
      type: String,
      required: true,
      unique: true,
      default: "demo",
    },

    teams: {
      home: {
        name: {
          type: String,
          required: true,
          default: "Chennai Super Kings",
        },
        shortName: {
          type: String,
          default: "CSK",
        },
      },
      away: {
        name: {
          type: String,
          required: true,
          default: "Mumbai Indians",
        },
        shortName: {
          type: String,
          default: "MI",
        },
      },
    },

    format: {
      type: String,
      enum: ["T20", "ODI", "TEST"],
      default: "T20",
    },

    totalOvers: {
      type: Number,
      default: 20,
    },

    status: {
      type: String,
      enum: ["upcoming", "live", "completed"],
      default: "live",
    },

    currentInnings: {
      type: Number,
      min: 1,
      max: 2,
      default: 1,
    },

    score: {
      runs: {
        type: Number,
        default: 0,
        min: 0,
      },
      wickets: {
        type: Number,
        default: 0,
        min: 0,
        max: 10,
      },
      legalBalls: {
        type: Number,
        default: 0,
        min: 0,
      },
    },

    lastSeq: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  {
    timestamps: true,
  },
);

module.exports = mongoose.model("Match", matchSchema);

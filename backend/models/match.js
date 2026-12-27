const mongoose = require("mongoose");

const inningsScore = {
  runs: { type: Number, default: 0, min: 0 },
  wickets: { type: Number, default: 0, min: 0, max: 10 },
  legalBalls: { type: Number, default: 0, min: 0 },
};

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

    // Demo cycle number; a new CSK vs MI match starts each cycle.
    cycle: {
      type: Number,
      default: 1,
      min: 1,
    },

    phase: {
      type: String,
      enum: ["first_innings", "innings_break", "second_innings", "match_break"],
      default: "first_innings",
    },

    // Admin controls: pause the match, or start the next one.
    stopped: { type: Boolean, default: false },
    startRequested: { type: Boolean, default: false },

    // Earliest time the simulator may take its next step.
    nextActionAt: {
      type: Date,
      default: null,
    },

    innings: {
      first: inningsScore,
      second: inningsScore,
    },

    target: { type: Number, default: null },
    winner: { type: String, default: null },
    resultType: {
      type: String,
      enum: ["wickets", "runs", "tie", null],
      default: null,
    },
    result: { type: String, default: null },

    // The last 20 finished cycles.
    recentResults: [
      {
        _id: false,
        cycle: Number,
        first: inningsScore,
        second: inningsScore,
        target: Number,
        winner: String,
        resultType: String,
        result: String,
        completedAt: Date,
      },
    ],
  },
  {
    timestamps: true,
  },
);

module.exports = mongoose.model("Match", matchSchema);

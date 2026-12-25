const express = require("express");
const router = express.Router();

const Match = require("../models/match");
const Ball = require("../models/ball");
const { ensureDemoMatch } = require("../services/demoMatch");
const { formatOvers } = require("../services/scoring");
const { getSimulatorConfig } = require("../config/simulatorConfig");

// Overs are derived from legal balls for the response; they are not stored.
const withOvers = (score) =>
  score && {
    ...score,
    overs: formatOvers(score.legalBalls),
    runRate: score.legalBalls
      ? Number(((score.runs * 6) / score.legalBalls).toFixed(2))
      : 0,
  };

const toScoreboard = (document) => {
  const match = document.toObject();
  return {
    ...match,
    score: withOvers(match.score),
    innings: {
      first: withOvers(match.innings?.first),
      second: withOvers(match.innings?.second),
    },
  };
};

// GET /api/matches
// Return all available matches.
router.get("/", async (req, res, next) => {
  try {
    // Create the default CSK vs MI demo match if it doesn't exist.
    await ensureDemoMatch();

    const matches = await Match.find().sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      count: matches.length,
      autoRestart: getSimulatorConfig().autoRestart,
      matches: matches.map(toScoreboard),
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/matches/:id/balls?since=0
// Return balls after the requested sequence number.
router.get("/:id/balls", async (req, res, next) => {
  try {
    const since = req.query.since === undefined ? 0 : Number(req.query.since);

    if (!Number.isSafeInteger(since) || since < 0) {
      return res.status(400).json({
        success: false,
        message: "since must be a non-negative integer.",
      });
    }

    const match = await Match.findOne({
      matchId: req.params.id,
    });

    if (!match) {
      return res.status(404).json({
        success: false,
        message: "Match not found.",
      });
    }

    const balls = await Ball.find({
      matchId: match._id,
      seq: { $gt: since },
    }).sort({ seq: 1 });

    return res.status(200).json({
      success: true,
      matchId: match.matchId,
      count: balls.length,
      balls,
    });
  } catch (error) {
    next(error);
  }
});

// Routes required by the problem statement: predictions, leaderboard,
// chat, ask and simulate under /api/matches/:id.
require("./matchActions")(router);

module.exports = router;

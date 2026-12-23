const express = require("express");
const router = express.Router();

const Match = require("../models/match");
const Prediction = require("../models/prediction");
const { authenticateToken } = require("../middleware/authMiddleware");

// Predictions close when the second innings starts.
const OPEN_PHASES = ["first_innings", "innings_break"];
const CLOSED_MESSAGE =
  "Predictions are closed: the second innings has started or the match has ended.";

const toResponse = (prediction) => ({
  id: String(prediction._id),
  matchId: prediction.matchId,
  cycle: prediction.cycle,
  predictedWinner: prediction.predictedWinner,
  actualWinner: prediction.actualWinner,
  points: prediction.points,
  status: prediction.status,
  createdAt: prediction.createdAt,
});

const fail = (res, status, message) =>
  res.status(status).json({ success: false, message });

router.use(authenticateToken);

router.post("/", async (req, res, next) => {
  try {
    const { matchId, predictedWinner } = req.body || {};
    if (
      typeof matchId !== "string" ||
      typeof predictedWinner !== "string" ||
      !matchId ||
      !predictedWinner
    ) {
      return fail(res, 400, "matchId and predictedWinner are required.");
    }

    const match = await Match.findOne({ matchId }).lean();
    if (!match) return fail(res, 404, "Match not found.");

    const teams = [match.teams.home.shortName, match.teams.away.shortName];
    if (!teams.includes(predictedWinner)) {
      return fail(res, 400, `predictedWinner must be one of: ${teams.join(", ")}.`);
    }

    if (match.status !== "live" || !OPEN_PHASES.includes(match.phase)) {
      return fail(res, 409, CLOSED_MESSAGE);
    }

    let prediction;
    try {
      // The cycle always comes from the database, never from the client.
      prediction = await Prediction.create({
        user: req.user._id,
        match: match._id,
        matchId: match.matchId,
        cycle: match.cycle,
        predictedWinner,
      });
    } catch (error) {
      if (error.code === 11000) {
        return fail(res, 409, "You have already predicted this match cycle.");
      }
      throw error;
    }

    // The simulator may have started the second innings while we were saving.
    const stillOpen = await Match.exists({
      _id: match._id,
      cycle: match.cycle,
      status: "live",
      phase: { $in: OPEN_PHASES },
    });
    if (!stillOpen) {
      await Prediction.deleteOne({ _id: prediction._id });
      return fail(res, 409, CLOSED_MESSAGE);
    }

    return res.status(201).json({
      success: true,
      message: "Prediction saved.",
      prediction: toResponse(prediction),
    });
  } catch (error) {
    next(error);
  }
});

// The signed-in user's own predictions, newest cycle first.
router.get("/:matchId", async (req, res, next) => {
  try {
    const match = await Match.findOne({ matchId: req.params.matchId }).lean();
    if (!match) return fail(res, 404, "Match not found.");

    const predictions = await Prediction.find({
      user: req.user._id,
      match: match._id,
    })
      .sort({ cycle: -1 })
      .limit(100)
      .lean();

    return res.status(200).json({
      success: true,
      matchId: match.matchId,
      count: predictions.length,
      predictions: predictions.map(toResponse),
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;

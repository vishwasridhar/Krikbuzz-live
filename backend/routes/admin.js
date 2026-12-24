const express = require("express");

const Match = require("../models/match");
const { authenticateToken, requireAdmin } = require("../middleware/authMiddleware");

const router = express.Router();
const guard = [authenticateToken, requireAdmin];
const FINISHED = [{ phase: "match_break" }, { status: { $ne: "live" } }];

const reply = (res, match, message) =>
  res.status(200).json({
    success: true,
    message,
    stopped: match.stopped,
    startRequested: match.startRequested,
    phase: match.phase,
  });
const fail = (res, status, message) => res.status(status).json({ success: false, message });

// Resumes a stopped match, or asks the simulator to begin the next one.
router.post("/match/start", guard, async (req, res, next) => {
  try {
    const after = { returnDocument: "after" };
    const resumed = await Match.findOneAndUpdate(
      { matchId: "demo", stopped: true },
      { $set: { stopped: false } },
      after,
    );
    if (resumed) return reply(res, resumed, "Match resumed.");

    const requested = await Match.findOneAndUpdate(
      { matchId: "demo", startRequested: { $ne: true }, $or: FINISHED },
      { $set: { startRequested: true, nextActionAt: null } },
      after,
    );
    if (requested) return reply(res, requested, "New match starting.");

    return fail(res, 409, "The match is already running.");
  } catch (error) {
    next(error);
  }
});

// Pauses the current match; the score is kept.
router.post("/match/stop", guard, async (req, res, next) => {
  try {
    const stopped = await Match.findOneAndUpdate(
      { matchId: "demo", stopped: { $ne: true }, status: "live", phase: { $ne: "match_break" } },
      { $set: { stopped: true } },
      { returnDocument: "after" },
    );
    if (!stopped) return fail(res, 409, "There is no running match to stop.");
    return reply(res, stopped, "Match stopped.");
  } catch (error) {
    next(error);
  }
});

module.exports = router;

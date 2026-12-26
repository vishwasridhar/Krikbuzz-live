const express = require("express");
const router = express.Router();
const { getLeaderboard } = require("../services/leaderboardService");

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

// Public: it exposes only rank, username and total points.
router.get("/", async (req, res, next) => {
  try {
    const raw = req.query.limit ?? String(DEFAULT_LIMIT);
    if (typeof raw !== "string" || !/^\d+$/.test(raw) || Number(raw) < 1) {
      return res.status(400).json({ success: false, message: "limit must be a positive integer." });
    }
    const leaderboard = await getLeaderboard(Math.min(Number(raw), MAX_LIMIT));
    return res.status(200).json({ success: true, count: leaderboard.length, leaderboard });
  } catch (error) { next(error); }
});

module.exports = router;

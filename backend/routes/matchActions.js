const Match = require("../models/match");
const OverPrediction = require("../models/overPrediction");
const { authenticateToken, requireAdmin } = require("../middleware/authMiddleware");
const { ChatError, postMessage } = require("../services/chatService");
const { BUCKETS } = require("../services/overPredictions");
const { ask } = require("./ask");
const { getLeaderboard } = require("../services/leaderboardService");

const fail = (res, status, message) =>
  res.status(status).json({ success: false, message });

// The next over that has not started yet (over numbers start at 0).
const nextOver = (match) => {
  if (match.phase === "innings_break") return { innings: 2, over: 0 };
  return {
    innings: match.currentInnings,
    over: Math.ceil(match.score.legalBalls / 6),
  };
};

module.exports = (router) => {
  // POST /api/matches/:id/chat {text} — same rules as /api/chat/:matchId.
  router.post("/:id/chat", authenticateToken, async (req, res, next) => {
    try {
      const match = await Match.findOne({ matchId: req.params.id }).lean();
      if (!match) return fail(res, 404, "Match not found.");
      const chat = await postMessage({ user: req.user, match, text: req.body?.text });
      return res.status(201).json({ success: true, chat });
    } catch (error) {
      if (!(error instanceof ChatError)) return next(error);
      if (error.retryAfterSeconds) res.set("Retry-After", String(error.retryAfterSeconds));
      return fail(res, error.status, error.message);
    }
  });

  // POST /api/matches/:id/ask {question}
  router.post("/:id/ask", authenticateToken, (req, res, next) => ask(req.params.id, req, res, next));

  // POST /api/matches/:id/simulate — admin only. Makes sure the match is
  // running: resumes a stopped match or starts the next one after a result.
  router.post("/:id/simulate", authenticateToken, requireAdmin, async (req, res, next) => {
    try {
      const matchId = req.params.id;
      const match = await Match.findOne({ matchId }).lean();
      if (!match) return fail(res, 404, "Match not found.");
      let message = "The match is already running.";
      if (match.stopped) {
        await Match.updateOne({ matchId }, { $set: { stopped: false } });
        message = "Match resumed.";
      } else if (match.phase === "match_break" || match.status !== "live") {
        await Match.updateOne({ matchId }, { $set: { startRequested: true, nextActionAt: null } });
        message = "New match starting.";
      }
      return res.status(200).json({ success: true, message });
    } catch (error) {
      next(error);
    }
  });

  // POST /api/matches/:id/predictions — predict runs in the next over.
  router.post("/:id/predictions", authenticateToken, async (req, res, next) => {
    try {
      const { innings, over, bucket } = req.body || {};
      if (!BUCKETS.includes(bucket)) {
        return fail(res, 400, `bucket must be one of: ${BUCKETS.join(", ")}.`);
      }
      if (!Number.isInteger(innings) || !Number.isInteger(over)) {
        return fail(res, 400, "innings and over must be integers.");
      }
      const match = await Match.findOne({ matchId: req.params.id }).lean();
      if (!match) return fail(res, 404, "Match not found.");
      if (match.status !== "live") {
        return fail(res, 409, "Over predictions are closed.");
      }
      const open = nextOver(match);
      if (open.innings !== innings || open.over !== over || over >= match.totalOvers) {
        return fail(res, 409, "That over is no longer open for prediction.");
      }
      // One prediction per user per over; changing it before the over
      // starts updates the same row.
      const prediction = await OverPrediction.findOneAndUpdate(
        { user: req.user._id, match: match._id, cycle: match.cycle, innings, over },
        { $set: { matchId: match.matchId, bucket, status: "pending", points: 0, actualRuns: null } },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      );
      return res.status(201).json({
        success: true,
        prediction: {
          id: String(prediction._id),
          matchId: prediction.matchId,
          cycle: prediction.cycle,
          innings: prediction.innings,
          over: prediction.over,
          bucket: prediction.bucket,
          status: prediction.status,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  // GET /api/matches/:id/leaderboard — frontend leaderboard.
  router.get("/:id/leaderboard", async (req, res, next) => {
    try {
      const match = await Match.findOne({ matchId: req.params.id }).lean();
      if (!match) return fail(res, 404, "Match not found.");
      const leaderboard = await getLeaderboard(50);
      return res.status(200).json({ success: true, count: leaderboard.length, leaderboard });
    } catch (error) { next(error); }
  });

  // GET /api/matches/:id/predictions — your own over predictions.
  router.get("/:id/predictions", authenticateToken, async (req, res, next) => {
    try {
      const match = await Match.findOne({ matchId: req.params.id }).lean();
      if (!match) return fail(res, 404, "Match not found.");
      const predictions = await OverPrediction.find({
        user: req.user._id, match: match._id, cycle: match.cycle,
      }).sort({ innings: 1, over: 1 }).lean();
      return res.status(200).json({
        success: true,
        count: predictions.length,
        predictions: predictions.map((p) => ({
          id: String(p._id), innings: p.innings, over: p.over,
          bucket: p.bucket, actualRuns: p.actualRuns,
          points: p.points, status: p.status,
        })),
      });
    } catch (error) {
      next(error);
    }
  });
};

const express = require("express");

const Match = require("../models/match");
const { authenticateToken } = require("../middleware/authMiddleware");
const {
  ChatError,
  sharedLimiter,
  postMessage,
  getHistory,
} = require("../services/chatService");

const fail = (res, status, message) =>
  res.status(status).json({ success: false, message });

const handle = (error, res, next) => {
  if (!(error instanceof ChatError)) return next(error);
  if (error.retryAfterSeconds) {
    res.set("Retry-After", String(error.retryAfterSeconds));
  }
  return fail(res, error.status, error.message);
};

// The limiter is injectable so tests can control it.
const createChatRouter = (limiter = sharedLimiter) => {
  const router = express.Router();
  router.use(authenticateToken);

  // Also delivered live to everyone connected to this match on /ws.
  router.post("/:matchId", async (req, res, next) => {
    try {
      const match = await Match.findOne({ matchId: req.params.matchId }).lean();
      if (!match) return fail(res, 404, "Match not found.");

      // The sender is the authenticated user; any client-supplied name is ignored.
      const chat = await postMessage({
        user: req.user,
        match,
        text: req.body?.message,
        limiter,
      });
      return res.status(201).json({ success: true, chat });
    } catch (error) {
      handle(error, res, next);
    }
  });

  // Returns the newest page. Pass ?before=<nextCursor> for older messages.
  router.get("/:matchId", async (req, res, next) => {
    try {
      const match = await Match.findOne({ matchId: req.params.matchId }).lean();
      if (!match) return fail(res, 404, "Match not found.");

      const page = await getHistory(match, req.query);
      return res.status(200).json({
        success: true,
        matchId: match.matchId,
        count: page.messages.length,
        ...page,
      });
    } catch (error) {
      handle(error, res, next);
    }
  });

  return router;
};

module.exports = createChatRouter();
module.exports.createChatRouter = createChatRouter;

const express = require("express");
const router = express.Router();

const { authenticateToken } = require("../middleware/authMiddleware");
const { createChatRateLimiter } = require("../services/chatRateLimiter");
const { getMatchFacts } = require("../services/matchFacts");
const { answerQuestion } = require("../services/askService");

// Protects the AI quota: 10 questions per user per minute.
const limiter = createChatRateLimiter({ maxMessages: 10, windowMs: 60000, duplicateMs: 0 });

const fail = (res, status, message) =>
  res.status(status).json({ success: false, message });

// Shared by POST /api/ask and POST /api/matches/:id/ask (one rate limit).
const ask = async (matchId, req, res, next) => {
  try {
    const { question } = req.body || {};
    if (typeof matchId !== "string" || !/^[a-zA-Z0-9_-]{1,50}$/.test(matchId)) {
      return fail(res, 400, "A valid matchId is required.");
    }
    const text = typeof question === "string" ? question.trim() : "";
    if (text.length < 3 || text.length > 300 || !/\p{L}/u.test(text)) {
      return fail(res, 400, "question must be 3-300 characters of text.");
    }

    const verdict = limiter.take(String(req.user._id), text);
    if (!verdict.allowed) {
      res.set("Retry-After", String(verdict.retryAfterSeconds));
      return fail(res, 429, "Too many questions. Please wait a moment.");
    }

    const facts = await getMatchFacts(matchId);
    if (!facts) return fail(res, 404, "Match not found.");

    const { answer, source } = await answerQuestion(text, facts);
    return res.status(200).json({ success: true, matchId, answer, source });
  } catch (error) {
    next(error);
  }
};

router.post("/", authenticateToken, (req, res, next) => ask(req.body?.matchId, req, res, next));

module.exports = router;
module.exports.ask = ask;

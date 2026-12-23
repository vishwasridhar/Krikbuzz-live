const express = require("express");

const Match = require("../models/match");
const ChatMessage = require("../models/chatMessage");
const { authenticateToken } = require("../middleware/authMiddleware");
const { createChatRateLimiter } = require("../services/chatRateLimiter");

const MAX_LENGTH = 500;
const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 50;

const fail = (res, status, message) =>
  res.status(status).json({ success: false, message });

const toResponse = (chat, senderName) => ({
  id: String(chat._id),
  matchId: chat.matchId,
  sender: senderName,
  message: chat.message,
  createdAt: chat.createdAt,
});

// The limiter is injectable so tests can control it.
const createChatRouter = (limiter = createChatRateLimiter()) => {
  const router = express.Router();
  router.use(authenticateToken);

  router.post("/:matchId", async (req, res, next) => {
    try {
      const match = await Match.findOne({ matchId: req.params.matchId }).lean();
      if (!match) return fail(res, 404, "Match not found.");

      const raw = req.body?.message;
      const message = typeof raw === "string" ? raw.trim() : "";
      if (!message || message.length > MAX_LENGTH) {
        return fail(res, 400, `message must be 1-${MAX_LENGTH} characters.`);
      }

      const verdict = limiter.take(String(req.user._id), message);
      if (!verdict.allowed) {
        res.set("Retry-After", String(verdict.retryAfterSeconds));
        return fail(res, 429, verdict.reason);
      }

      // The sender is the authenticated user; any client-supplied name is ignored.
      const chat = await ChatMessage.create({
        user: req.user._id,
        match: match._id,
        matchId: match.matchId,
        message,
      });

      return res.status(201).json({
        success: true,
        chat: toResponse(chat, req.user.name),
      });
    } catch (error) {
      next(error);
    }
  });

  // Returns the newest page. Pass ?before=<nextCursor> for older messages.
  router.get("/:matchId", async (req, res, next) => {
    try {
      const { limit: rawLimit = String(DEFAULT_LIMIT), before } = req.query;
      if (
        typeof rawLimit !== "string" ||
        !/^\d+$/.test(rawLimit) ||
        Number(rawLimit) < 1
      ) {
        return fail(res, 400, "limit must be a positive integer.");
      }
      if (
        before !== undefined &&
        (typeof before !== "string" || !/^[a-f\d]{24}$/i.test(before))
      ) {
        return fail(res, 400, "before must be a message id.");
      }
      const limit = Math.min(Number(rawLimit), MAX_LIMIT);

      const match = await Match.findOne({ matchId: req.params.matchId }).lean();
      if (!match) return fail(res, 404, "Match not found.");

      const filter = { match: match._id };
      if (before) {
        const cursor = await ChatMessage.findOne({
          _id: before,
          match: match._id,
        }).lean();
        if (!cursor) return fail(res, 400, "Unknown before cursor.");
        filter.$or = [
          { createdAt: { $lt: cursor.createdAt } },
          { createdAt: cursor.createdAt, _id: { $lt: cursor._id } },
        ];
      }

      // One extra row tells us whether there is an older page.
      const rows = await ChatMessage.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit + 1)
        .populate("user", "name")
        .lean();
      const hasMore = rows.length > limit;
      const page = rows.slice(0, limit).reverse(); // chronological

      return res.status(200).json({
        success: true,
        matchId: match.matchId,
        count: page.length,
        messages: page.map((chat) =>
          toResponse(chat, chat.user?.name ?? "Unknown user"),
        ),
        nextCursor: hasMore ? String(page[0]._id) : null,
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
};

module.exports = createChatRouter();
module.exports.createChatRouter = createChatRouter;

// Chat rules shared by the REST routes and the WebSocket events.
const ChatMessage = require("../models/chatMessage");
const ChatCounter = require("../models/chatCounter");
const rooms = require("./matchRooms");
const { moderateMessage } = require("./moderation");
const { createChatRateLimiter } = require("./chatRateLimiter");

const MAX_LENGTH = 500;
const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 50;

// One limiter, so switching between REST and WebSocket does not double it.
const sharedLimiter = createChatRateLimiter();

class ChatError extends Error {
  constructor(status, code, message, retryAfterSeconds) {
    super(message);
    Object.assign(this, { status, code, retryAfterSeconds });
  }
}

const toMessage = (chat, user) => ({
  id: String(chat._id),
  matchId: chat.matchId,
  senderId: user?._id ? String(user._id) : null,
  username: user?.name ?? "Unknown user",
  sender: user?.name ?? "Unknown user", // M4 REST field name
  message: chat.message,
  createdAt: chat.createdAt,
  seq: chat.seq ?? null,
});

// Saves and broadcasts one at a time per match, so seq order = delivery order.
const queues = new Map();
const inOrder = (key, task) => {
  const result = (queues.get(key) ?? Promise.resolve()).then(task);
  const tail = result.catch(() => {});
  queues.set(key, tail);
  tail.then(() => queues.get(key) === tail && queues.delete(key));
  return result;
};

const postMessage = async ({ user, match, text, limiter = sharedLimiter }) => {
  const message = typeof text === "string" ? text.trim() : "";
  if (!message || message.length > MAX_LENGTH) {
    throw new ChatError(400, "invalid_message", `message must be 1-${MAX_LENGTH} characters.`);
  }

  const verdict = limiter.take(String(user._id), message);
  if (!verdict.allowed) {
    throw new ChatError(429, "rate_limited", verdict.reason, verdict.retryAfterSeconds);
  }

  const moderation = await moderateMessage(message);
  if (!moderation.allowed) {
    throw new ChatError(422, "rejected", moderation.reason);
  }

  return inOrder(String(match._id), async () => {
    const counter = await ChatCounter.findOneAndUpdate(
      { match: match._id },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: "after" },
    );
    const chat = await ChatMessage.create({
      user: user._id,
      match: match._id,
      matchId: match.matchId,
      message,
      seq: counter.seq,
    });

    // Only reached once the message is saved.
    const data = toMessage(chat, user);
    rooms.broadcastChat(match.matchId, data);
    return data;
  });
};

// Newest page, returned oldest first. `before` is a message id (nextCursor).
const getHistory = async (match, { limit = DEFAULT_LIMIT, before } = {}) => {
  if (!/^\d+$/.test(String(limit)) || Number(limit) < 1) {
    throw new ChatError(400, "invalid_request", "limit must be a positive integer.");
  }
  if (before !== undefined && (typeof before !== "string" || !/^[a-f\d]{24}$/i.test(before))) {
    throw new ChatError(400, "invalid_request", "before must be a message id.");
  }
  const size = Math.min(Number(limit), MAX_LIMIT);

  const filter = { match: match._id };
  if (before) {
    const cursor = await ChatMessage.findOne({ _id: before, match: match._id }).lean();
    if (!cursor) throw new ChatError(400, "invalid_request", "Unknown before cursor.");
    filter.$or = [
      { createdAt: { $lt: cursor.createdAt } },
      { createdAt: cursor.createdAt, _id: { $lt: cursor._id } },
    ];
  }

  // One extra row tells us whether there is an older page.
  const rows = await ChatMessage.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(size + 1)
    .populate("user", "name")
    .lean();
  const page = rows.slice(0, size).reverse();

  return {
    messages: page.map((chat) => toMessage(chat, chat.user)),
    nextCursor: rows.length > size ? String(page[0]._id) : null,
  };
};

module.exports = { ChatError, sharedLimiter, postMessage, getHistory };

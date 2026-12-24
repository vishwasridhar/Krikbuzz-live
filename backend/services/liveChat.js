// Chat events on the existing /ws server. The ball feed stays public;
// reading and sending chat needs a JWT.
const jwt = require("jsonwebtoken");
const Match = require("../models/match");
const { authenticateToken } = require("../middleware/authMiddleware");
const rooms = require("./matchRooms");
const { ChatError, postMessage, getHistory } = require("./chatService");

const CHAT_TYPES = ["auth", "chat_send", "chat_history"];
const MAX_EVENTS = 30; // per socket, per 10 seconds
const WINDOW_MS = 10000;

// Runs the HTTP middleware, so both transports accept exactly the same tokens.
const verifyToken = (token) =>
  new Promise((resolve, reject) => {
    const req = { headers: { authorization: `Bearer ${token}` } };
    const res = { status: () => res, json: () => resolve(null) };
    authenticateToken(req, res, (error) =>
      error ? reject(error) : resolve(req.user),
    );
  });

const findMatch = async (matchId) => {
  const match = await Match.findOne({ matchId }).lean();
  if (!match) throw new ChatError(404, "not_found", "Match not found.");
  return match;
};

const sendHistory = async (client, options) => {
  const match = await findMatch(client.matchId);
  const page = await getHistory(match, options);
  rooms.send(client.ws, "chat_history", { matchId: client.matchId, ...page });
  return page;
};

const unauthorized = () =>
  new ChatError(401, "unauthorized", "A valid token is required for chat.");

const signIn = async (client, token) => {
  const user = typeof token === "string" && (await verifyToken(token));
  if (!user) {
    client.user = null;
    client.token = null;
    throw unauthorized();
  }

  const isNewUser = String(client.user?._id) !== String(user._id);
  client.user = user;
  client.token = token;
  client.expiresAt = (jwt.decode(token).exp ?? Infinity) * 1000;
  if (!isNewUser) return false;

  rooms.send(client.ws, "auth_ok", { matchId: client.matchId, username: user.name });
  // Hold live messages until history is sent, then skip any it already had.
  client.buffer = [];
  let page;
  try {
    page = await sendHistory(client);
  } finally {
    const seen = new Set(page?.messages.map((message) => message.id));
    for (const message of client.buffer) {
      if (!seen.has(message.id)) rooms.send(client.ws, "chat_message", message);
    }
    client.buffer = null;
  }
  return true;
};

const handleEvent = async (client, event) => {
  if (event.type === "auth") return signIn(client, event.token);

  // Re-checked every time: tokens expire and users can be removed.
  const token = event.token ?? client.token;
  if (!token) throw unauthorized();
  const justSentHistory = await signIn(client, token);

  if (event.type === "chat_history") {
    if (justSentHistory && !event.before && !event.limit) return;
    return sendHistory(client, { limit: event.limit, before: event.before });
  }

  const match = await findMatch(client.matchId);
  // Room, sender and name come from the server, never from the event.
  await postMessage({ user: client.user, match, text: event.message });
};

const reportError = (client, event, error) => {
  const known = error instanceof ChatError;
  if (!known) console.error("Live chat error:", error.message);
  rooms.send(client.ws, "chat_error", {
    code: known ? error.code : "server_error",
    message: known ? error.message : "Chat is temporarily unavailable.",
    ...(error.retryAfterSeconds && { retryAfterSeconds: error.retryAfterSeconds }),
    ...(typeof event?.requestId === "string" && {
      requestId: event.requestId.slice(0, 64),
    }),
  });
};

const attachLiveChat = (wss) => {
  wss.on("connection", (ws, request) => {
    const url = new URL(request.url, "http://localhost");
    const matchId = url.searchParams.get("matchId") || "demo";
    // server.js closes connections with an invalid matchId.
    if (!/^[a-zA-Z0-9_-]{1,50}$/.test(matchId)) return;

    const client = { ws, matchId, user: null, token: null, buffer: null };
    rooms.join(client);
    ws.on("close", () => rooms.leave(client));
    ws.on("error", () => rooms.leave(client));

    // One event at a time, so "auth" followed by "chat_send" works.
    let queue = Promise.resolve();
    const enqueue = (event, task) => {
      queue = queue.then(task).catch((error) => reportError(client, event, error));
    };

    const header = request.headers.authorization;
    if (header?.startsWith("Bearer ")) {
      enqueue(null, () => signIn(client, header.slice(7)));
    }

    let windowStart = 0;
    let count = 0;
    ws.on("message", (raw) => {
      let event;
      try {
        event = JSON.parse(raw.toString());
      } catch {
        return; // server.js already replies to invalid JSON
      }
      if (!CHAT_TYPES.includes(event?.type)) return;

      if (Date.now() - windowStart >= WINDOW_MS) {
        windowStart = Date.now();
        count = 0;
      }
      if (++count > MAX_EVENTS) {
        return reportError(client, event, new ChatError(429, "rate_limited", "Too many requests."));
      }
      enqueue(event, () => handleEvent(client, event));
    });
  });
};

module.exports = { attachLiveChat };

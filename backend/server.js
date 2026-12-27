require("dotenv").config();

const http = require("node:http");
const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const { WebSocketServer, WebSocket } = require("ws");

const {
  authenticateToken,
  requireAdmin,
} = require("./middleware/authMiddleware");

const Match = require("./models/match");
const Ball = require("./models/ball");
const Prediction = require("./models/prediction");
const OverPrediction = require("./models/overPrediction");
const ChatMessage = require("./models/chatMessage");
const ChatCounter = require("./models/chatCounter");
const Commentary = require("./models/commentary");
const PushSubscription = require("./models/pushSubscription");

const app = express();
const server = http.createServer(app);

const authRoutes = require("./routes/auth");
const matchRoutes = require("./routes/matches");
const predictionRoutes = require("./routes/predictions");
const leaderboardRoutes = require("./routes/leaderboard");
const chatRoutes = require("./routes/chat");
const adminRoutes = require("./routes/admin");
const askRoutes = require("./routes/ask");
const pushRoutes = require("./routes/push");
const summaryRoutes = require("./routes/summaries");
const bus = require("./services/bus");
const InningsSummary = require("./models/inningsSummary");
const { handleInningsSummary } = require("./services/summaryService");
const { handleWicketPush } = require("./services/pushService");
const { attachLiveChat } = require("./services/liveChat");
const { handleCommentary } = require("./services/commentaryService");

const {
  handlePredictionSettlement,
  reconcilePredictions,
} = require("./services/predictionScoring");

const { handleOverSettlement } = require("./services/overPredictions");
const realPersistence = require("./services/realPersistence");
const RealMatch = require("./models/realMatch");
const RealBall = require("./models/realBall");
const RealCommentary = require("./models/realCommentary");
const RealInningsSummary = require("./models/realInningsSummary");
let realPersistenceTimer = null;
let realHistoryTimer = null;
let realPersistenceBusy = false;

const {
  simulatorEvents,
  BALL_COMMITTED,
} = require("./services/simulatorEvents");

// WebSocket server
const wss = new WebSocketServer({
  server,
  path: "/ws",
  // Client events are tiny; the library default would accept 100 MB.
  maxPayload: 16 * 1024,
});

// Connected WebSocket clients
const clients = new Set();

// Common middleware
app.use(helmet());
app.use(cors());
app.use(express.json({ limit: "10kb" }));
app.use(morgan("dev"));

// Health check
app.get("/api/health", (req, res) => {
  res.status(200).json({
    status: "ok",
    instance: process.env.PORT || "5000",
    redis: bus.isClustered(),
  });
});

// API routes
app.use("/api/auth", authRoutes);
app.use("/api/matches", matchRoutes);
app.use("/api/predictions", predictionRoutes);
app.use("/api/leaderboard", leaderboardRoutes);
app.use("/api/chat", chatRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/ask", askRoutes);
app.use("/api/push", pushRoutes);
app.use("/api/summaries", summaryRoutes);
app.use("/api/live-scores", require("./routes/liveScores"));
app.use("/api/real", require("./routes/real"));
app.use("/api/real-history", require("./routes/realHistory"));

// Admin test route
app.get("/api/admin/test", authenticateToken, requireAdmin, (req, res) => {
  res.status(200).json({
    message: "Welcome Admin! Access granted.",
    user: {
      id: req.user._id,
      name: req.user.name,
      role: req.user.role,
    },
  });
});

// Send JSON through WebSocket
function sendMessage(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

// Send a ball only if its sequence number is newer
function sendBall(client, ball) {
  const seq = Number(ball.seq);

  if (!Number.isSafeInteger(seq) || seq <= client.lastSentSeq) {
    return;
  }

  sendMessage(client.ws, {
    type: "ball",
    seq,
    data: ball,
  });

  client.lastSentSeq = seq;
}

// Listen for committed simulator balls
function handleBallCommitted(event) {
  if (!event || !event.matchId || !event.seq) {
    return;
  }

  for (const client of clients) {
    if (client.matchId !== event.matchId) {
      continue;
    }

    // Buffer events while replaying historical balls.
    if (client.replaying) {
      client.buffer.push(event);
      continue;
    }

    sendBall(client, event);
  }
}

// Balls go to every instance; the listeners below run only where bowled.
bus.on("ball", handleBallCommitted);
const publishBall = (event) => bus.publish("ball", event);
simulatorEvents.on(BALL_COMMITTED, publishBall);
// Registered after the WebSocket listener; runs asynchronously.
simulatorEvents.on(BALL_COMMITTED, handlePredictionSettlement);
simulatorEvents.on(BALL_COMMITTED, handleOverSettlement);
simulatorEvents.on(BALL_COMMITTED, handleCommentary);
simulatorEvents.on(BALL_COMMITTED, handleWicketPush);
simulatorEvents.on(BALL_COMMITTED, handleInningsSummary);

// WebSocket connection
wss.on("connection", async (ws, request) => {
  const requestUrl = new URL(
    request.url,
    `http://${request.headers.host || "localhost"}`,
  );

  const matchId = requestUrl.searchParams.get("matchId") || "demo";
  const sinceParam = requestUrl.searchParams.get("since") || "0";
  const since = Number(sinceParam);

  // Validate replay sequence
  if (
    !/^[a-zA-Z0-9_-]{1,50}$/.test(matchId) ||
    !/^\d+$/.test(sinceParam) ||
    !Number.isSafeInteger(since) ||
    since < 0
  ) {
    ws.close(1008, "Invalid matchId or since parameter");
    return;
  }

  const client = {
    ws,
    matchId,
    lastSentSeq: since,
    replaying: true,
    buffer: [],
  };

  // Subscribe before reading history to avoid missing new balls.
  clients.add(client);

  ws.on("close", () => {
    clients.delete(client);
  });

  ws.on("error", (error) => {
    console.error("WebSocket client error:", error.message);
    clients.delete(client);
  });

  // Application-level ping/pong
  ws.on("message", (message) => {
    try {
      const data = JSON.parse(message.toString());

      if (data.type === "ping") {
        sendMessage(ws, {
          type: "pong",
          timestamp: Date.now(),
        });
      }
    } catch {
      sendMessage(ws, {
        type: "error",
        message: "Invalid WebSocket message",
      });
    }
  });

  try {
    const match = await Match.findOne({ matchId }).lean();

    if (!match) {
      clients.delete(client);
      ws.close(4404, "Match not found");
      return;
    }

    // Fetch missed balls in sequence order.
    const history = await Ball.find({
      matchId: match._id,
      seq: { $gt: since },
    })
      .sort({ seq: 1 })
      .lean();

    if (ws.readyState !== WebSocket.OPEN) {
      clients.delete(client);
      return;
    }

    // Initial connection information
    sendMessage(ws, {
      type: "connected",
      data: {
        matchId,
        lastSeq: match.lastSeq,
        scoreboard: match.score,
        innings: match.currentInnings,
        phase: match.phase,
        status: match.status,
        target: match.target,
      },
    });

    // Replay historical balls
    for (const ball of history) {
      if (ws.readyState !== WebSocket.OPEN) {
        clients.delete(client);
        return;
      }

      sendBall(client, ball);
    }

    // Flush live events received during replay.
    client.buffer.sort((a, b) => Number(a.seq) - Number(b.seq));

    for (const event of client.buffer) {
      sendBall(client, event);
    }

    client.buffer = [];
    client.replaying = false;

    sendMessage(ws, {
      type: "replay_complete",
      data: {
        matchId,
        lastSeq: client.lastSentSeq,
      },
    });
  } catch (error) {
    console.error("WebSocket initialization error:", error);

    clients.delete(client);

    sendMessage(ws, {
      type: "error",
      message: "Unable to initialize live match connection",
    });

    if (ws.readyState === WebSocket.OPEN) {
      ws.close(1011, "Internal server error");
    }
  }
});

// Live fan chat and match rooms, on the same WebSocket server.
attachLiveChat(wss);

// WebSocket heartbeat
const heartbeatInterval = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }

    ws.isAlive = false;
    ws.ping();
  }
}, 30000);
// The listening server keeps the process alive; this timer alone should not.
heartbeatInterval.unref();

wss.on("connection", (ws) => {
  ws.isAlive = true;

  ws.on("pong", () => {
    ws.isAlive = true;
  });
});

// Error handling
app.use((error, req, res, next) => {
  if (res.headersSent) {
    return next(error);
  }

  if (error.type === "entity.parse.failed") {
    return res.status(400).json({
      message: "Invalid JSON in request body",
    });
  }

  if (error.type === "entity.too.large") {
    return res.status(413).json({
      message: "Request body is too large",
    });
  }

  console.error("Unhandled error:", error);

  return res.status(500).json({
    message: "Server error",
  });
});

// Server configuration
const PORT = process.env.PORT || 5000;

async function startServer() {
  const mongoUri = process.env.MONGO_URI || process.env.MONGODB_URI;

  if (!mongoUri) {
    throw new Error("MONGO_URI is not configured");
  }

  if (!process.env.JWT_SECRET) {
    throw new Error("JWT_SECRET is not configured");
  }

  await mongoose.connect(mongoUri);

  console.log("MongoDB connected successfully");

  // The unique index must exist before the first prediction is accepted.
  await Prediction.init();
  // Unique indexes for chat numbering and real-cricket persistence.
  await Promise.all([ChatMessage.init(), ChatCounter.init(), Commentary.init(), PushSubscription.init(), InningsSummary.init(), OverPrediction.init(), RealMatch.init(), RealBall.init(), RealCommentary.init(), RealInningsSummary.init()]);

  // Remove only the old simulator match and its dependent simulator records.
  // Real cricket data lives in realMatches/realBalls/realCommentaries/realInningsSummaries
  // and is deliberately not touched.
  const oldDemo = await Match.findOne({ matchId: "demo" }).select("_id").lean();
  if (oldDemo) {
    await Promise.all([
      Ball.deleteMany({ matchId: oldDemo._id }),
      Commentary.deleteMany({ match: oldDemo._id }),
      InningsSummary.deleteMany({ match: oldDemo._id }),
    ]);
    await Match.deleteOne({ _id: oldDemo._id, matchId: "demo" });
    console.log("Removed legacy demo simulator data from MongoDB.");
  }

  // Settle cycles that finished while settlement was missed.
  try {
    await reconcilePredictions();
  } catch (error) {
    console.error("Prediction reconciliation error:", error.message);
  }

  // After a Redis outage, clients reconnect and replay the balls they missed.
  await bus.connect({
    onResync: () => wss.clients.forEach((ws) => ws.close(1012, "Resync")),
  });

  server.on("error", (error) => {
    console.error("Server error:", error.message);
  });

  server.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
    console.log(`WebSocket endpoint: ws://localhost:${PORT}/ws`);

    // The demo ball simulator is intentionally disabled in production.
    // Persist genuine scraper data independently from simulator collections.
    const syncRealData = async () => {
      if (realPersistenceBusy || mongoose.connection.readyState !== 1 || !process.env.SCRAPER_URL) return;
      realPersistenceBusy = true;
      try {
        const result = await realPersistence.syncLiveMatches();
        if (result.length) console.log(`Real cricket persistence: synced ${result.length} live matches`);
      } catch (error) {
        console.error("Real cricket persistence error:", error.message);
      } finally {
        realPersistenceBusy = false;
      }
    };
    syncRealData();
    realPersistenceTimer = setInterval(syncRealData, 30000);
    realPersistenceTimer.unref();

    const archiveRecentMatches = async () => {
      if (realPersistenceBusy || mongoose.connection.readyState !== 1 || !process.env.SCRAPER_URL) return;
      realPersistenceBusy = true;
      try {
        const archived = await realPersistence.syncRecentMatches();
        if (archived.length) console.log(`Real cricket history: archived ${archived.length} matches`);
      } catch (error) {
        console.error("Real cricket history archive error:", error.message);
      } finally {
        realPersistenceBusy = false;
      }
    };
    archiveRecentMatches();
    realHistoryTimer = setInterval(archiveRecentMatches, 10 * 60 * 1000);
    realHistoryTimer.unref();
  });
}

// Graceful shutdown
async function shutdown() {
  console.log("Shutting down server...");

  clearInterval(heartbeatInterval);
  if (realPersistenceTimer) clearInterval(realPersistenceTimer);
  if (realHistoryTimer) clearInterval(realHistoryTimer);

  simulatorEvents.off(BALL_COMMITTED, publishBall);
  simulatorEvents.off(BALL_COMMITTED, handlePredictionSettlement);
  simulatorEvents.off(BALL_COMMITTED, handleOverSettlement);
  simulatorEvents.off(BALL_COMMITTED, handleCommentary);
  simulatorEvents.off(BALL_COMMITTED, handleWicketPush);
  simulatorEvents.off(BALL_COMMITTED, handleInningsSummary);

  for (const ws of wss.clients) {
    ws.close(1001, "Server shutting down");
  }

  wss.close();

  server.close(async () => {
    await bus.close();
    await mongoose.disconnect();
    console.log("Server stopped");
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

// Start server
if (require.main === module) {
  startServer().catch((error) => {
    console.error("Server startup failed:", error.message);
    process.exit(1);
  });
}

module.exports = {
  app,
  server,
  wss,
  startServer,
};

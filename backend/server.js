require("dotenv").config();

const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");

const {
  authenticateToken,
  requireAdmin,
} = require("./middleware/authMiddleware");

const app = express();
const authRoutes = require("./routes/auth");
const matchRoutes = require("./routes/matches");
const { startBallSimulator } = require("./services/ballSimulator");

// Common middleware must run before the API routes.
app.use(helmet());
app.use(cors());
app.use(express.json({ limit: "10kb" }));
app.use(morgan("dev"));
app.use("/api/matches", matchRoutes);

// Required health-check endpoint.
app.get("/api/health", (req, res) => {
  res.status(200).json({ status: "ok" });
});

// Authentication endpoints: /api/auth/signup and /api/auth/login
app.use("/api/auth", authRoutes);

// Temporary endpoint to verify admin authorization.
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

// Return JSON (never a stack trace) for bad request bodies and unhandled errors.
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);

  if (error.type === "entity.parse.failed") {
    return res.status(400).json({ message: "Invalid JSON in request body" });
  }
  if (error.type === "entity.too.large") {
    return res.status(413).json({ message: "Request body is too large" });
  }

  console.error("Unhandled error:", error);
  return res.status(500).json({ message: "Server error" });
});

const PORT = process.env.PORT || 5000;

async function startServer() {
  const mongoUri = process.env.MONGO_URI || process.env.MONGODB_URI;

  if (!mongoUri) {
    throw new Error("MONGO_URI is not configured in the environment");
  }

  if (!process.env.JWT_SECRET) {
    throw new Error("JWT_SECRET is not configured in the environment");
  }

  await mongoose.connect(mongoUri);
  console.log("mongodb connected successfully");

  app.listen(PORT, (error) => {
    // Express 5 reports errors such as "port in use" here.
    if (error) {
      console.error("server startup failed:", error.message);
      process.exit(1);
    }

    console.log(`server running on port ${PORT}`);

    startBallSimulator();
  });
}

if (require.main === module) {
  startServer().catch((error) => {
    console.error("server startup failed:", error.message);
    process.exit(1);
  });
}

module.exports = { app, startServer };

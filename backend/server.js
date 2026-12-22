require("dotenv").config();

const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");

const app = express();
const authRoutes = require("./routes/auth");

// Common middleware must run before the API routes.
app.use(helmet());
app.use(cors());
app.use(express.json({ limit: "10kb" }));
app.use(morgan("dev"));

// Required health-check endpoint.
app.get("/api/health", (req, res) => {
  res.status(200).json({ status: "ok" });
});

// Authentication endpoints: /api/auth/signup
app.use("/api/auth", authRoutes);

const PORT = process.env.PORT || 5000;

async function startServer() {
  if (!process.env.MONGO_URI) {
    throw new Error("MONGO_URI is not configured in the environment");
  }

  if (!process.env.JWT_SECRET) {
    throw new Error("JWT_SECRET is not configured in the environment");
  }

  await mongoose.connect(process.env.MONGO_URI);
  console.log("mongodb connected successfully");

  app.listen(PORT, () => {
    console.log(`server running on port ${PORT}`);
  });
}

if (require.main === module) {
  startServer().catch((error) => {
    console.error("server startup failed:", error.message);
    process.exit(1);
  });
}

module.exports = { app, startServer };

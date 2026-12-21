require("dotenv").config();

const express = require("express");
const mongoose = require("mongoose");
const app = express();

//Health check
app.get("/api/health", (req, res) => {
  res.status(200).json({ status: "ok" });
});

//MongoDB connection
mongoose
  .connect(process.env.MONGO_URI)
  .then(() => {
    console.log("mongodb connected successfully");

    app.listen(process.env.PORT || 5000, () => {
      console.log("server running");
    });
  })
  .catch((err) => {
    console.log("mongodb connection failed", err);
  });

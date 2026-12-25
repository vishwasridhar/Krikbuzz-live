const express = require("express");
const router = express.Router();

const Prediction = require("../models/prediction");
const OverPrediction = require("../models/overPrediction");
const User = require("../models/user");

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

// Public: it exposes only rank, username and total points.
router.get("/", async (req, res, next) => {
  try {
    const raw = req.query.limit ?? String(DEFAULT_LIMIT);
    if (typeof raw !== "string" || !/^\d+$/.test(raw) || Number(raw) < 1) {
      return res.status(400).json({
        success: false,
        message: "limit must be a positive integer.",
      });
    }

    const rows = await Prediction.aggregate([
      { $match: { status: "settled" } },
      { $unionWith: { coll: OverPrediction.collection.name, pipeline: [{ $match: { status: "settled" } }] } },
      { $group: { _id: "$user", totalPoints: { $sum: "$points" } } },
      {
        $lookup: {
          from: User.collection.name,
          localField: "_id",
          foreignField: "_id",
          as: "user",
          // Never pull email or password into the pipeline.
          pipeline: [{ $project: { _id: 0, name: 1 } }],
        },
      },
      { $unwind: "$user" },
      // Ties: username A-Z, then user id, so the order never changes.
      { $sort: { totalPoints: -1, "user.name": 1, _id: 1 } },
      { $limit: Math.min(Number(raw), MAX_LIMIT) },
      { $project: { _id: 0, username: "$user.name", totalPoints: 1 } },
    ]);

    return res.status(200).json({
      success: true,
      count: rows.length,
      leaderboard: rows.map(({ username, totalPoints }, index) => ({
        rank: index + 1,
        username,
        totalPoints,
      })),
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;

const express = require("express");
const InningsSummary = require("../models/inningsSummary");

const router = express.Router();

// Public, like the scoreboard: the two newest innings summaries.
router.get("/:matchId", async (req, res, next) => {
  try {
    const summaries = await InningsSummary.find({ matchId: String(req.params.matchId) })
      .sort({ cycle: -1, innings: -1 })
      .limit(2)
      .select("-_id cycle innings team score summary highlights source")
      .lean();
    return res.json({ success: true, summaries });
  } catch (error) {
    next(error);
  }
});

module.exports = router;

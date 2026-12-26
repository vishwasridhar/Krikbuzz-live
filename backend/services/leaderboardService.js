const Prediction = require("../models/prediction");
const OverPrediction = require("../models/overPrediction");
const User = require("../models/user");

// Total points = winner-prediction points + over-prediction points.
const getLeaderboard = async (limit) => {
  const totals = new Map();
  for (const Model of [Prediction, OverPrediction]) {
    const rows = await Model.aggregate([
      { $match: { status: "settled" } },
      { $group: { _id: "$user", totalPoints: { $sum: "$points" } } },
    ]);
    for (const row of rows) {
      const key = String(row._id);
      totals.set(key, (totals.get(key) || 0) + row.totalPoints);
    }
  }
  const users = await User.find({ _id: { $in: [...totals.keys()] } })
    .select("name").lean();
  const names = new Map(users.map((u) => [String(u._id), u.name]));
  return [...totals.entries()]
    .filter(([id]) => names.has(id))
    .map(([id, totalPoints]) => ({ id, username: names.get(id), totalPoints }))
    .sort((a, b) => b.totalPoints - a.totalPoints ||
      a.username.localeCompare(b.username) || a.id.localeCompare(b.id))
    .slice(0, limit)
    .map(({ username, totalPoints }, index) => ({ rank: index + 1, username, totalPoints }));
};

module.exports = { getLeaderboard };

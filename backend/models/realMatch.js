const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  externalMatchId: { type: String, required: true, unique: true, index: true },
  description: String, series: String, format: String, status: String,
  statusCategory: String, isComplete: { type: Boolean, default: false }, historyBackfilled: { type: Boolean, default: false },
  team1: mongoose.Schema.Types.Mixed, team2: mongoose.Schema.Types.Mixed,
  live: mongoose.Schema.Types.Mixed, result: mongoose.Schema.Types.Mixed,
  venue: mongoose.Schema.Types.Mixed, rawMatch: mongoose.Schema.Types.Mixed,
  sourceUpdatedAt: Date, lastSyncedAt: { type: Date, default: Date.now }
}, { timestamps: true, strict: false });
module.exports = mongoose.model('RealMatch', schema);

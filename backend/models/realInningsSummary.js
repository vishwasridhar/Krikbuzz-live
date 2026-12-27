const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  externalMatchId: { type: String, required: true }, inningsId: { type: Number, required: true },
  battingTeam: String, runs: Number, wickets: Number, overs: Number, balls: Number,
  target: Number, raw: mongoose.Schema.Types.Mixed, lastSyncedAt: { type: Date, default: Date.now }
}, { timestamps: true, strict: false });
schema.index({ externalMatchId: 1, inningsId: 1 }, { unique: true });
module.exports = mongoose.model('RealInningsSummary', schema);

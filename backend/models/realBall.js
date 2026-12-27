const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  externalMatchId: { type: String, required: true },
  inningsId: { type: Number, required: true },
  ballKey: { type: String, required: true },
  over: Number, ballNumber: Number, timestamp: Date,
  batter: mongoose.Schema.Types.Mixed, bowler: mongoose.Schema.Types.Mixed,
  battingTeam: String, text: String, runs: Number, legalRuns: Number,
  teamScore: Number, events: [mongoose.Schema.Types.Mixed],
  isWicket: { type: Boolean, default: false }, raw: mongoose.Schema.Types.Mixed
}, { timestamps: true, strict: false });
schema.index({ externalMatchId: 1, inningsId: 1, ballKey: 1 }, { unique: true });
module.exports = mongoose.model('RealBall', schema);

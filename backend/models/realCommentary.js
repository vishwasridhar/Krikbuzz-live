const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  externalMatchId: { type: String, required: true }, inningsId: { type: Number, required: true },
  ballKey: { type: String, required: true }, timestamp: Date, over: Number,
  ballNumber: Number, text: String, batter: mongoose.Schema.Types.Mixed,
  bowler: mongoose.Schema.Types.Mixed, battingTeam: String, events: [mongoose.Schema.Types.Mixed],
  isWicket: Boolean, raw: mongoose.Schema.Types.Mixed
}, { timestamps: true, strict: false });
schema.index({ externalMatchId: 1, inningsId: 1, ballKey: 1 }, { unique: true });
module.exports = mongoose.model('RealCommentary', schema);

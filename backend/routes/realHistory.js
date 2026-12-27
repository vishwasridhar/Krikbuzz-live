const express = require('express');
const RealMatch = require('../models/realMatch');
const RealBall = require('../models/realBall');
const RealCommentary = require('../models/realCommentary');
const RealInningsSummary = require('../models/realInningsSummary');
const router = express.Router();
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
router.get('/matches', wrap(async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
  const matches = await RealMatch.find().sort({ lastSyncedAt: -1 }).limit(limit).lean();
  res.json({ success: true, count: matches.length, matches });
}));
router.get('/:matchId/balls', wrap(async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 500, 1), 2000);
  const inningsId = req.query.innings ? Number(req.query.innings) : null;
  const filter = { externalMatchId: req.params.matchId };
  if (Number.isInteger(inningsId)) filter.inningsId = inningsId;
  const balls = await RealBall.find(filter).sort({ inningsId: 1, over: 1, ballNumber: 1, timestamp: 1 }).limit(limit).lean();
  res.json({ success: true, count: balls.length, balls });
}));
router.get('/:matchId/commentary', wrap(async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 200, 1), 1000);
  const commentary = await RealCommentary.find({ externalMatchId: req.params.matchId }).sort({ timestamp: -1 }).limit(limit).lean();
  res.json({ success: true, count: commentary.length, commentary });
}));
router.get('/:matchId/innings', wrap(async (req, res) => {
  const innings = await RealInningsSummary.find({ externalMatchId: req.params.matchId }).sort({ inningsId: 1 }).lean();
  res.json({ success: true, count: innings.length, innings });
}));
router.use((err, req, res, next) => {
  console.error('Real history API:', err.message);
  res.status(500).json({ success: false, message: 'Unable to read real cricket history.' });
});
module.exports = router;

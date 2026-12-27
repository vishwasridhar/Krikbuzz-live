// Express router: GET /api/live-scores
// Needs Node 18+ and SCRAPER_URL (your deployed cricbuzz-scraper).
const express = require('express');
const router = express.Router();

const SCRAPER_URL = (process.env.SCRAPER_URL || '').replace(/\/+$/, '');
const TTL_MS = 15000;
let cache = { at: 0, matches: null };
let pending = null;

const team = (t = {}) => ({
  name: t.short_name || t.name || 'TBA',
  innings: (t.innings || []).map(i => ({ runs: i.runs ?? 0, wickets: i.wickets ?? 0, overs: i.overs ?? 0 })),
});

async function refresh() {
  const res = await fetch(`${SCRAPER_URL}/matches/live`, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Scraper returned ${res.status}`);
  const data = await res.json();
  const matches = (data.groups || []).flatMap(g => (g.series || []).flatMap(s =>
    (s.matches || []).map(m => ({
      id: m.id,
      series: s.name,
      title: m.description,
      status: m.status,
      team1: team(m.team1),
      team2: team(m.team2),
    }))));
  cache = { at: Date.now(), matches };
}

router.get('/', async (req, res) => {
  if (!SCRAPER_URL) return res.status(503).json({ error: 'Live scores are not configured' });
  if (Date.now() - cache.at > TTL_MS) {
    pending = pending || refresh().finally(() => { pending = null; });
    try { await pending; } catch (err) { console.error('Live scores:', err.message); }
  }
  if (!cache.matches) return res.status(503).json({ error: 'Live scores unavailable' });
  res.json({ updatedAt: cache.at, stale: Date.now() - cache.at > TTL_MS, matches: cache.matches });
});

module.exports = router;

// Express router: GET /api/live-scores
// Needs Node 18+ and SCRAPER_URL (your deployed cricbuzz-scraper).
const express = require('express');
const router = express.Router();

const SCRAPER_URL = (process.env.SCRAPER_URL || '').replace(/\/+$/, '');
const TTL_MS = 15000;
let cache = { at: 0, matches: null };
let pending = null;
let lastError = '';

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
  if (!SCRAPER_URL) return res.status(503).json({ message: 'SCRAPER_URL is missing in backend/.env' });
  if (Date.now() - cache.at > TTL_MS) {
    pending = pending || refresh().finally(() => { pending = null; });
    try { await pending; } catch (err) {
      lastError = err.cause?.code || err.message;
      console.error('Live scores:', lastError);
    }
  }
  if (!cache.matches) return res.status(503).json({ message: `Scraper failed at ${SCRAPER_URL}: ${lastError}` });
  res.json({ updatedAt: cache.at, stale: Date.now() - cache.at > TTL_MS, matches: cache.matches });
});

// One match: score, batters, bowler and ball-by-ball commentary.
const details = new Map();
router.get('/:id', async (req, res) => {
  const { id } = req.params;
  if (!/^\d{1,10}$/.test(id)) return res.status(400).json({ message: 'Invalid match id' });
  if (!SCRAPER_URL) return res.status(503).json({ message: 'SCRAPER_URL is missing in backend/.env' });
  let entry = details.get(id);
  if (!entry || Date.now() - entry.at > 10000) {
    const request = fetch(`${SCRAPER_URL}/matches/commentary?match=${id}`, { signal: AbortSignal.timeout(8000) })
      .then(r => { if (!r.ok) throw new Error(`Scraper returned ${r.status}`); return r.json(); });
    entry = { at: Date.now(), request };
    if (details.size >= 50) details.clear();
    details.set(id, entry);
  }
  try {
    const { live, commentary = [] } = await entry.request;
    res.json({ live, commentary: commentary.slice(0, 60) });
  } catch (err) {
    if (details.get(id) === entry) details.delete(id);
    console.error('Live match:', err.message);
    res.status(503).json({ message: 'Ball by ball is unavailable right now' });
  }
});

module.exports = router;

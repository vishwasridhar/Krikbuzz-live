const RealMatch = require('../models/realMatch');
const RealBall = require('../models/realBall');
const RealCommentary = require('../models/realCommentary');
const RealInningsSummary = require('../models/realInningsSummary');

const scraperBase = () => (process.env.SCRAPER_URL || '').replace(/\/+$/, '');
async function scraper(path) {
  if (!scraperBase()) throw new Error('SCRAPER_URL is not configured');
  const response = await fetch(`${scraperBase()}${path}`, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`Scraper returned ${response.status} for ${path}`);
  return response.json();
}
const clean = (v) => typeof v === 'string' ? v.replace(/<[^>]*>/g, '').trim() : v;
const isWicket = (entry) => (entry.events || []).some(e => /wicket|out/i.test(typeof e === 'string' ? e : JSON.stringify(e))) || /\bout\b|\bbowled\b|\bcaught\b|\blbw\b|\bstumped\b|\brun out\b/i.test(entry.text || '');
function identity(entry) {
  // ball_number is the most stable key. Fall back to over + timestamp for non-delivery commentary.
  if (Number.isFinite(Number(entry.ball_number)) && entry.ball_number > 0) return `ball:${entry.ball_number}`;
  const stamp = entry.time ? new Date(entry.time).getTime() : NaN;
  return Number.isFinite(stamp) ? `time:${stamp}:over:${entry.over ?? 'na'}` : null;
}
async function saveEntries(matchId, entries = []) {
  const ballOps = [], commentaryOps = [];
  for (const entry of entries) {
    if (!entry || !entry.text || !Number.isFinite(Number(entry.innings_id))) continue;
    const ballKey = identity(entry);
    if (!ballKey) continue;
    const timestamp = entry.time ? new Date(entry.time) : null;
    const document = {
      externalMatchId: String(matchId), inningsId: Number(entry.innings_id), ballKey,
      over: Number.isFinite(Number(entry.over)) ? Number(entry.over) : undefined,
      ballNumber: Number.isFinite(Number(entry.ball_number)) ? Number(entry.ball_number) : undefined,
      timestamp: timestamp && !Number.isNaN(timestamp.getTime()) ? timestamp : undefined,
      batter: entry.batter || undefined, bowler: entry.bowler || undefined,
      battingTeam: entry.batting_team || undefined, text: clean(entry.text),
      runs: entry.runs, legalRuns: entry.legal_runs, teamScore: entry.team_score,
      events: entry.events || [], isWicket: isWicket(entry), raw: entry
    };
    const filter = { externalMatchId: String(matchId), inningsId: document.inningsId, ballKey };
    ballOps.push({ updateOne: { filter, update: { $set: document }, upsert: true } });
    commentaryOps.push({ updateOne: { filter, update: { $set: document }, upsert: true } });
  }
  if (ballOps.length) await RealBall.bulkWrite(ballOps, { ordered: false });
  if (commentaryOps.length) await RealCommentary.bulkWrite(commentaryOps, { ordered: false });
  return ballOps.length;
}
async function saveMatch(matchData, liveData) {
  const match = matchData || {};
  if (!match.id) return;
  const id = String(match.id);
  await RealMatch.updateOne({ externalMatchId: id }, { $set: {
    externalMatchId: id, description: match.description, series: match.series?.name || match.series,
    format: match.format, ...((liveData?.status || match.status) && { status: liveData?.status || match.status }),
    statusCategory: match.status_category, isComplete: Boolean(match.is_complete),
    team1: match.team1, team2: match.team2,
    // A sync without live data must not erase the live data already stored.
    ...(liveData && { live: liveData }),
    result: match.result, venue: match.venue, rawMatch: match,
    sourceUpdatedAt: new Date(), lastSyncedAt: new Date()
  } }, { upsert: true });
  for (const innings of liveData?.innings || []) {
    if (!Number.isFinite(Number(innings.innings_id))) continue;
    await RealInningsSummary.updateOne(
      { externalMatchId: id, inningsId: Number(innings.innings_id) },
      { $set: { externalMatchId: id, inningsId: Number(innings.innings_id), battingTeam: innings.batting_team, runs: innings.runs, wickets: innings.wickets, overs: innings.overs, balls: innings.balls, target: liveData.target, raw: innings, lastSyncedAt: new Date() } },
      { upsert: true }
    );
  }
}
async function syncOne(matchId) {
  const data = await scraper(`/matches/commentary?match=${encodeURIComponent(matchId)}`);
  await saveMatch(data.match, data.live);
  const count = await saveEntries(matchId, data.commentary || []);
  if (data.match?.is_complete) {
    const existing = await RealMatch.findOne({ externalMatchId: String(matchId) }).select('historyBackfilled').lean();
    if (!existing?.historyBackfilled) {
      await backfillMatch(matchId);
      await RealMatch.updateOne({ externalMatchId: String(matchId) }, { $set: { historyBackfilled: true, lastSyncedAt: new Date() } });
    }
  }
  return { matchId: String(matchId), entriesSaved: count };
}
async function syncLiveMatches() {
  const data = await scraper('/matches/live');
  const matches = (data.groups || []).flatMap(g => (g.series || []).flatMap(s => (s.matches || []).map(m => ({ ...m, series: s.name }))));
  const results = [];
  for (const match of matches) {
    if (!match.id) continue;
    try { results.push(await syncOne(match.id)); }
    catch (error) { console.error(`Real cricket persistence ${match.id}:`, error.message); }
  }
  return results;
}
async function syncRecentMatches() {
  const data = await scraper('/matches/recent');
  const matches = (data.groups || []).flatMap(g => (g.series || []).flatMap(s => (s.matches || []).map(m => ({ ...m, series: s.name }))));
  const results = [];
  for (const match of matches) {
    if (!match.id) continue;
    const existing = await RealMatch.findOne({ externalMatchId: String(match.id) }).select('historyBackfilled').lean();
    if (existing?.historyBackfilled) continue;
    try {
      await saveMatch(match, null);
      const result = await backfillMatch(match.id);
      // Nothing fetched: leave it unmarked so a later run tries again.
      if (!result.inningsFound) continue;
      await RealMatch.updateOne({ externalMatchId: String(match.id) }, { $set: { historyBackfilled: true, isComplete: true, lastSyncedAt: new Date() } });
      results.push(result);
    } catch (error) { console.warn(`Recent match archive ${match.id}:`, error.message); }
  }
  return results;
}
async function backfillMatch(matchId) {
  // The scraper's full-commentary endpoint is innings-specific. Try innings 1-4;
  // a missing innings is not treated as fatal because formats have different innings counts.
  let inningsFound = 0;
  let entriesSaved = 0;
  for (let innings = 1; innings <= 4; innings += 1) {
    try {
      const data = await scraper(`/matches/full-commentary?match=${encodeURIComponent(matchId)}&innings=${innings}`);
      const block = (data.innings || []).find(item => Number(item.innings_id) === innings);
      if (!block || !(block.commentary || []).length) continue;
      inningsFound += 1;
      entriesSaved += await saveEntries(matchId, block.commentary);
    } catch (error) {
      // Keep trying later innings; scraper responses may omit innings not yet played.
      console.warn(`Historical innings ${innings} unavailable for ${matchId}:`, error.message);
    }
  }
  return { matchId: String(matchId), inningsFound, entriesSaved };
}
module.exports = { syncLiveMatches, syncRecentMatches, syncOne, backfillMatch, saveEntries };

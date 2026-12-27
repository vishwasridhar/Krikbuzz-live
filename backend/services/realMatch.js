// Real match data from the scraper, plus the rules that turn it into points.
const RANGES = { "0-5": [0, 5], "6-10": [6, 10], "11+": [11, Infinity] };
const POINTS = { over: 10, winner: 50 };

const base = () => (process.env.SCRAPER_URL || "").replace(/\/+$/, "");
const cache = new Map();

const scrape = (path, ttl = 10000) => {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < ttl) return hit.request;
  const request = fetch(base() + path, { signal: AbortSignal.timeout(8000) }).then((r) => {
    if (!r.ok) throw new Error(`Scraper returned ${r.status}`);
    return r.json();
  });
  if (cache.size >= 200) cache.clear();
  cache.set(path, { at: Date.now(), request });
  request.catch(() => cache.delete(path));
  return request;
};

const getMatch = (id) => scrape(`/matches/commentary?match=${id}`);
const getOvers = (id, innings) => scrape(`/matches/overs?match=${id}&innings=${innings}`);

// Cricket overs: 28.3 is 28 complete overs and 3 balls; 49.6 is 50 complete.
const completedOvers = (overs = 0) => Math.floor(overs) + (Math.round((overs % 1) * 10) >= 6 ? 1 : 0);

// The next over that has not started, or null when nothing is in play.
const nextOver = ({ match, live }) => {
  if (!live || match?.is_complete || live.state !== "In Progress") return null;
  const balls = Math.round(((live.overs || 0) % 1) * 10);
  const started = completedOvers(live.overs) + (balls > 0 && balls < 6 ? 1 : 0);
  return { innings: live.innings_id, over: started + 1 };
};

const winnerOpen = ({ match, live }) => !match?.is_complete && (!live || live.innings_id === 1);

const choices = ({ match }) => [
  match?.team1?.name,
  match?.team2?.name,
  ...(match?.format === "TEST" ? ["Draw"] : []),
].filter(Boolean);

// null: the match has no outcome to score (abandoned and the like).
const outcome = (match) => {
  const result = match?.result;
  if (result?.type === "win") return result.winning_team;
  if (result?.type === "draw") return "Draw";
  return null;
};

// Returns { status, points } once a prediction can be decided, else null.
const judge = (prediction, data, overs) => {
  const { match, live } = data;
  if (prediction.kind === "winner") {
    if (!match?.is_complete) return null;
    const winner = outcome(match);
    if (!winner) return { status: "void", points: 0 };
    return { status: "settled", points: winner === prediction.pick ? POINTS.winner : 0 };
  }
  const [innings, number] = prediction.key.split(":").map(Number);
  const current = live?.innings?.find((i) => i.innings_id === innings);
  const finished = match?.is_complete || (live?.innings_id ?? 0) > innings;
  if (!finished && completedOvers(current?.overs) < number) return null;
  // An over cut short by the end of the innings does not count.
  if (completedOvers(current?.overs) < number) return { status: "void", points: 0 };
  const over = overs?.overs?.find((o) => o.over === number);
  if (!over || over.runs == null) return null;
  const [low, high] = RANGES[prediction.pick];
  return { status: "settled", points: over.runs >= low && over.runs <= high ? POINTS.over : 0 };
};

const facts = ({ match, live, commentary = [] }) => ({
  teams: [match?.team1?.name, match?.team2?.name],
  format: match?.format,
  status: live?.status || match?.status,
  innings: (live?.innings || []).map((i) => ({ team: i.batting_team, runs: i.runs, wickets: i.wickets, overs: i.overs })),
  target: live?.target,
  currentRunRate: live?.current_run_rate,
  requiredRunRate: live?.required_run_rate,
  batters: [live?.striker, live?.non_striker].filter(Boolean).map((b) => ({ name: b.name, runs: b.runs, balls: b.balls })),
  bowler: live?.bowler && { name: live.bowler.name, wickets: live.bowler.wickets, runs: live.bowler.runs, overs: live.bowler.overs },
  lastWicket: live?.last_wicket,
  recent: commentary.slice(0, 15).map((c) => `${c.over ?? ""} ${(c.text || "").replace(/<[^>]*>/g, "")}`.trim()),
});

// Used when the AI is off, slow, or states a number that is not in the data.
const plainSummary = (f) =>
  [
    f.innings.map((i) => `${i.team} ${i.runs}/${i.wickets} (${i.overs} ov)`).join(", "),
    f.status,
    f.batters.length && `At the crease: ${f.batters.map((b) => `${b.name} ${b.runs} (${b.balls})`).join(", ")}`,
    f.lastWicket && `Last wicket: ${f.lastWicket}`,
  ].filter(Boolean).join(". ") || "No score yet.";

module.exports = {
  RANGES, scrape, getMatch, getOvers, completedOvers, nextOver, winnerOpen, choices, judge, facts, plainSummary,
};

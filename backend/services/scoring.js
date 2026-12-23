// Pure cricket rules: no database access, so they are easy to test.
const MAX_WICKETS = 10;

// Weighted to give believable T20 totals (roughly 1.3 runs and 0.05 wickets per ball).
const OUTCOMES = [
  { runs: 0, wicket: false, weight: 32 },
  { runs: 1, wicket: false, weight: 37 },
  { runs: 2, wicket: false, weight: 9 },
  { runs: 3, wicket: false, weight: 1 },
  { runs: 4, wicket: false, weight: 11 },
  { runs: 6, wicket: false, weight: 5 },
  { runs: 0, wicket: true, weight: 5 },
];
const TOTAL_WEIGHT = OUTCOMES.reduce((sum, o) => sum + o.weight, 0);

// Only legal deliveries for now. To add extras, return a different
// extraType / extras / isLegalDelivery from here.
const generateDelivery = (random = Math.random) => {
  let pick = random() * TOTAL_WEIGHT;
  const outcome =
    OUTCOMES.find((o) => (pick -= o.weight) < 0) ||
    OUTCOMES[OUTCOMES.length - 1];

  return {
    runs: outcome.runs,
    extras: 0,
    extraType: "none",
    isLegalDelivery: true,
    wicket: outcome.wicket,
  };
};

const formatOvers = (legalBalls) =>
  `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;

const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "S"}`;

// 300000 -> "5 MINUTES", 200000 -> "3 MINUTES 20 SECONDS".
const formatDuration = (ms) => {
  const totalSeconds = Math.ceil(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  const parts = [];
  if (minutes) parts.push(plural(minutes, "MINUTE"));
  if (seconds || !minutes) parts.push(plural(seconds, "SECOND"));
  return parts.join(" ");
};

const isInningsOver = ({ score, totalOvers, innings, target }) =>
  score.wickets >= MAX_WICKETS ||
  score.legalBalls >= totalOvers * 6 ||
  (innings === 2 && target != null && score.runs >= target);

// first / second are { runs, wickets }; teams is { home, away }.
const calculateResult = ({ first, second, teams }) => {
  if (second.runs > first.runs) {
    const margin = MAX_WICKETS - second.wickets;
    return {
      winner: teams.away.shortName,
      resultType: "wickets",
      result: `${teams.away.name.toUpperCase()} WON BY ${plural(margin, "WICKET")}`,
    };
  }

  if (first.runs > second.runs) {
    const margin = first.runs - second.runs;
    return {
      winner: teams.home.shortName,
      resultType: "runs",
      result: `${teams.home.name.toUpperCase()} WON BY ${plural(margin, "RUN")}`,
    };
  }

  return { winner: "TIE", resultType: "tie", result: "MATCH TIED" };
};

module.exports = {
  MAX_WICKETS,
  generateDelivery,
  formatOvers,
  formatDuration,
  plural,
  isInningsOver,
  calculateResult,
};

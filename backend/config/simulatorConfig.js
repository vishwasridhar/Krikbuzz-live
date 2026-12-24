// The demo must show a ball at least every 3 seconds, including across innings
// and matches, so larger values from the environment are capped.
const DEFAULTS = {
  intervalMs: 1400,
  inningsBreakMs: 0,
  matchResetDelayMs: 0,
};
const MAX = { intervalMs: 1400, inningsBreakMs: 500, matchResetDelayMs: 500 };

const readMs = (name, fallback, minimum) => {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;

  const value = Number(raw);
  // setTimeout cannot represent delays above 2^31 - 1 milliseconds.
  if (!Number.isInteger(value) || value < minimum || value > 2147483647) {
    console.warn(`Invalid ${name}="${raw}". Using ${fallback}.`);
    return fallback;
  }
  return value;
};

const getSimulatorConfig = () => ({
  // Two ways to start the next match: the admin's Start button at once, or
  // automatically after matchResetDelayMs. "false" leaves only the admin.
  autoRestart: process.env.SIMULATOR_AUTO_RESTART !== "false",
  intervalMs: Math.min(
    readMs("SIMULATOR_INTERVAL_MS", DEFAULTS.intervalMs, 100),
    MAX.intervalMs,
  ),
  inningsBreakMs: Math.min(
    readMs("INNINGS_BREAK_MS", DEFAULTS.inningsBreakMs, 0),
    MAX.inningsBreakMs,
  ),
  matchResetDelayMs: Math.min(
    readMs("MATCH_RESET_DELAY_MS", DEFAULTS.matchResetDelayMs, 0),
    MAX.matchResetDelayMs,
  ),
});

module.exports = { getSimulatorConfig };

const DEFAULTS = {
  intervalMs: 3000,
  inningsBreakMs: 300000, // 5 minutes
  matchResetDelayMs: 10000,
};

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
  intervalMs: readMs("SIMULATOR_INTERVAL_MS", DEFAULTS.intervalMs, 100),
  inningsBreakMs: readMs("INNINGS_BREAK_MS", DEFAULTS.inningsBreakMs, 0),
  matchResetDelayMs: readMs(
    "MATCH_RESET_DELAY_MS",
    DEFAULTS.matchResetDelayMs,
    0,
  ),
});

module.exports = { getSimulatorConfig };

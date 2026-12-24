// Basic per-user spam protection, held in memory (per server process).
// take() is synchronous, so parallel requests cannot slip past the limit.
const createChatRateLimiter = ({
  maxMessages = 5,
  windowMs = 10000,
  duplicateMs = 30000,
  now = Date.now,
} = {}) => {
  const history = new Map(); // userId -> [{ at, message }]
  const keepMs = Math.max(windowMs, duplicateMs);
  let lastSweep = now();

  // Drop users who have gone quiet, so the map does not grow forever.
  const sweep = (time) => {
    if (time - lastSweep < keepMs) return;
    lastSweep = time;
    for (const [userId, entries] of history) {
      if (time - entries.at(-1).at >= keepMs) history.delete(userId);
    }
  };

  return {
    take(userId, text) {
      // Changing only case or spacing does not make a message new.
      const message = text.toLowerCase().replace(/\s+/g, " ");
      const time = now();
      sweep(time);

      const entries = (history.get(userId) || []).filter(
        (entry) => time - entry.at < keepMs,
      );
      const refuse = (reason, waitMs) => ({
        allowed: false,
        reason,
        retryAfterSeconds: Math.max(Math.ceil(waitMs / 1000), 1),
      });

      const repeat = entries.findLast(
        (entry) => entry.message === message && time - entry.at < duplicateMs,
      );
      if (repeat) {
        return refuse(
          "You already sent that message.",
          repeat.at + duplicateMs - time,
        );
      }

      const recent = entries.filter((entry) => time - entry.at < windowMs);
      if (recent.length >= maxMessages) {
        return refuse(
          "You are sending messages too quickly.",
          recent[0].at + windowMs - time,
        );
      }

      history.set(userId, [...entries, { at: time, message }]);
      return { allowed: true };
    },
  };
};

module.exports = { createChatRateLimiter };

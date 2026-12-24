// Fan-out between server instances. With REDIS_URL, every message is published
// to Redis and each instance (including the sender) delivers it to its own
// sockets. Without it, delivery is direct, as for a single server.
const Redis = require("ioredis");

const CHANNEL = "krikbuzz:fanout";
const handlers = new Map(); // kind -> function
let publisher = null;
let subscriber = null;

const deliver = (kind, payload) => handlers.get(kind)?.(payload);
const on = (kind, handler) => handlers.set(kind, handler);
const isClustered = () => publisher !== null;

const publish = (kind, payload) => {
  if (publisher?.status !== "ready" || subscriber?.status !== "ready") {
    return deliver(kind, payload);
  }
  publisher
    .publish(CHANNEL, JSON.stringify({ kind, payload }))
    // Redis failed: at least the people on this instance still get it.
    .catch(() => deliver(kind, payload));
};

// onResync runs when the subscription comes back after an outage.
const connect = async ({ url = process.env.REDIS_URL, onResync } = {}) => {
  if (!url) return false;
  publisher = new Redis(url, { enableOfflineQueue: false, maxRetriesPerRequest: 1, lazyConnect: true });
  subscriber = new Redis(url, { lazyConnect: true });
  for (const client of [publisher, subscriber]) {
    client.on("error", (error) => console.error("Redis error:", error.message));
  }
  subscriber.on("message", (channel, raw) => {
    try {
      const { kind, payload } = JSON.parse(raw);
      deliver(kind, payload);
    } catch (error) {
      console.error("Redis message error:", error.message);
    }
  });
  // Fail at startup rather than silently run two unconnected hubs.
  await Promise.all([publisher.connect(), subscriber.connect()]);
  await subscriber.subscribe(CHANNEL);
  let lost = false;
  subscriber.on("close", () => (lost = true));
  subscriber.on("ready", () => {
    // ioredis resubscribes by itself.
    if (lost) onResync?.();
    lost = false;
  });
  console.log("Redis pub/sub connected.");
  return true;
};

const close = async () => {
  const clients = [publisher, subscriber].filter(Boolean);
  publisher = null;
  subscriber = null;
  await Promise.all(clients.map((client) => client.quit().catch(() => client.disconnect())));
};

module.exports = { on, publish, connect, close, isClustered };

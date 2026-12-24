const { WebSocket } = require("ws");

// Who is watching which match, on the existing WebSocket server.
const rooms = new Map(); // matchId -> Set<client>

const send = (ws, type, data) => {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type, data }));
};

const join = (client) => {
  if (!rooms.has(client.matchId)) rooms.set(client.matchId, new Set());
  rooms.get(client.matchId).add(client);
};

const leave = (client) => {
  const room = rooms.get(client.matchId);
  room?.delete(client);
  if (room?.size === 0) rooms.delete(client.matchId);
};

const size = (matchId) => rooms.get(matchId)?.size ?? 0;

// Commentary is public, like the ball feed.
const broadcast = (matchId, type, data) => {
  for (const client of rooms.get(matchId) ?? []) send(client.ws, type, data);
};

// Chat reaches only signed-in members, the same rule as the REST history.
const broadcastChat = (matchId, message) => {
  for (const client of rooms.get(matchId) ?? []) {
    if (!client.user || client.expiresAt <= Date.now()) continue;
    // Held back while this client's history is still loading.
    if (client.buffer) client.buffer.push(message);
    else send(client.ws, "chat_message", message);
  }
};

module.exports = { send, join, leave, size, broadcast, broadcastChat };

const { EventEmitter } = require("node:events");

// A future WebSocket layer subscribes here:
//   simulatorEvents.on(BALL_COMMITTED, (payload) => broadcast(payload));
// Events are emitted only after the MongoDB transaction has committed.
const simulatorEvents = new EventEmitter();
const BALL_COMMITTED = "ball:committed";

module.exports = { simulatorEvents, BALL_COMMITTED };

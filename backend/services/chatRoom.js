// Where chat messages live: a stored match, or the general fan lounge. The
// lounge is not a match, so no record is ever written to the matches collection.
const Match = require("../models/match");

const LOUNGE_ID = "lounge";
const LOUNGE = Object.freeze({ _id: "000000000000000000000001", matchId: LOUNGE_ID });

const findRoom = async (matchId) =>
  matchId === LOUNGE_ID ? LOUNGE : Match.findOne({ matchId }).lean();

module.exports = { LOUNGE_ID, findRoom };

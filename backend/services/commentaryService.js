const Commentary = require("../models/commentary");
const ai = require("./aiClient");
const rooms = require("./matchRooms");
const bus = require("./bus");

// Beyond this, the provider is falling behind the game: use templates.
const MAX_AI_IN_FLIGHT = 3;
let aiInFlight = 0;
const pending = new Set();

const PHRASES = {
  0: ["no run", "dot ball, well bowled", "defended, nothing there"],
  1: ["a single", "they rotate the strike with one", "pushed for one"],
  2: ["two runs", "good running brings two"],
  3: ["three runs", "excellent running, three"],
  4: ["FOUR", "FOUR, that races away", "FOUR, beautifully struck"],
  6: ["SIX", "SIX, that's huge", "SIX, into the stands"],
  wicket: ["OUT! Bowled him", "WICKET! The stumps are shattered"],
};

const fallbackCommentary = (event) => {
  const options = event.wicket.isWicket
    ? PHRASES.wicket
    : (PHRASES[event.runs.total] ?? [`${event.runs.total} runs`]);
  const { runs, wickets, overs } = event.scoreboard;

  let text = `${event.over}.${event.ball} ${event.bowler} to ${event.batsman}: ${options[event.seq % options.length]}. ${runs}/${wickets} after ${overs} overs.`;
  if (event.result) text += ` ${event.result}.`;
  else if (event.phase === "innings_break") text += " That ends the first innings.";
  else if (event.innings === 2) {
    text += ` ${event.runsRequired} needed from ${event.ballsRemaining} balls.`;
  }
  return text;
};

const SYSTEM_PROMPT = `You are a live cricket commentator. Write one or two lively sentences (under 40 words) about this delivery.
Use only the facts in the JSON. Do not invent players, shots' direction, fielders, records or statistics.`;

// "all" (default), "highlights" (boundaries, wickets, results) or "off".
// AI is only paid for while somebody is watching the match.
const shouldUseAi = (event) => {
  const mode = process.env.AI_COMMENTARY?.trim().toLowerCase() || "all";
  const highlight =
    event.wicket.isWicket || event.runs.total >= 4 || Boolean(event.result);
  return (
    ai.isAiEnabled() &&
    mode !== "off" &&
    (mode !== "highlights" || highlight) &&
    (bus.isClustered() || rooms.size(event.matchId) > 0) &&
    aiInFlight < MAX_AI_IN_FLIGHT
  );
};

const writeText = async (event) => {
  if (shouldUseAi(event)) {
    aiInFlight += 1;
    try {
      const { matchObjectId, ...facts } = event;
      const text = await ai.complete({
        system: SYSTEM_PROMPT,
        user: JSON.stringify(facts),
      });
      if (text.length <= 500 && ai.usesOnlyKnownNumbers(text, facts)) {
        return { text, source: "ai" };
      }
    } catch (error) {
      console.error("AI commentary unavailable:", error.message);
    } finally {
      aiInFlight -= 1;
    }
  }
  return { text: fallbackCommentary(event), source: "fallback" };
};

// BALL_COMMITTED listener. Runs on its own and never rejects, so neither a
// slow provider nor a database error can delay or stop the simulator.
const handleCommentary = async (event) => {
  if (!event?.matchObjectId || !event.seq) return;

  const key = `${event.matchObjectId}:${event.seq}`;
  if (pending.has(key)) return;
  pending.add(key);

  try {
    const match = event.matchObjectId;
    if (await Commentary.exists({ match, seq: event.seq })) return;

    const data = {
      matchId: event.matchId,
      cycle: event.cycle,
      seq: event.seq,
      innings: event.innings,
      over: event.over,
      ball: event.ball,
      ...(await writeText(event)),
    };
    await Commentary.create({ match, ...data });
    rooms.broadcast(event.matchId, "commentary", data);
  } catch (error) {
    // 11000: another process saved it first, and it broadcasts it.
    if (error.code !== 11000) console.error("Commentary error:", error.message);
  } finally {
    pending.delete(key);
  }
};

module.exports = { handleCommentary, fallbackCommentary };

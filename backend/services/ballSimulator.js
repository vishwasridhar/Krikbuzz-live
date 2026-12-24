const mongoose = require("mongoose");

const Match = require("../models/match");
const Ball = require("../models/ball");
const { getSimulatorConfig } = require("../config/simulatorConfig");
const { ensureDemoMatch } = require("./demoMatch");
const { simulatorEvents, BALL_COMMITTED } = require("./simulatorEvents");
const {
  generateDelivery,
  formatOvers,
  formatDuration,
  plural,
  isInningsOver,
  calculateResult,
} = require("./scoring");

/*
 * Match lifecycle (stored in Match.phase, so a restart resumes where it was):
 *
 *   first_innings -> innings_break -> second_innings -> match_break
 *        ^                                                  |
 *        +------------------- next cycle -------------------+
 *
 * Match.nextActionAt is the earliest time the next step may happen.
 */

const EMPTY_SCORE = { runs: 0, wickets: 0, legalBalls: 0 };

let timer = null;
let running = false;
let generation = 0; // Invalidates timer loops from before a stop.
let isSimulating = false;

const delayFrom = (now, ms) => new Date(now.getTime() + ms);

const plainScore = (score) => ({
  runs: score.runs,
  wickets: score.wickets,
  legalBalls: score.legalBalls,
});

const updateMatch = async (match, update, session) => {
  const updated = await Match.findOneAndUpdate(
    { _id: match._id, status: match.status, lastSeq: match.lastSeq },
    update,
    { returnDocument: "after", session, runValidators: true },
  );
  if (!updated) throw new Error("Demo match changed during the update.");
  return updated;
};

// ---- Transitions (each runs inside the caller's transaction) ----

const startNewCycle = async (match, session, now, config) => {
  const updated = await updateMatch(
    match,
    {
      $set: {
        status: "live",
        phase: "first_innings",
        stopped: false,
        startRequested: false,
        cycle: match.cycle + 1,
        currentInnings: 1,
        score: EMPTY_SCORE,
        innings: { first: EMPTY_SCORE, second: EMPTY_SCORE },
        target: null,
        winner: null,
        resultType: null,
        result: null,
        nextActionAt: delayFrom(now, config.intervalMs),
      },
      // lastSeq is deliberately never reset.
    },
    session,
  );

  return {
    nextActionAt: updated.nextActionAt,
    logs: [
      `NEW DEMO MATCH (cycle ${updated.cycle}): ${updated.teams.home.shortName} vs ${updated.teams.away.shortName}`,
    ],
  };
};

const startSecondInnings = async (match, session, now, config) => {
  const target = match.target ?? match.innings.first.runs + 1;

  const updated = await updateMatch(
    match,
    {
      $set: {
        phase: "second_innings",
        currentInnings: 2,
        score: EMPTY_SCORE,
        "innings.second": EMPTY_SCORE,
        target,
        nextActionAt: delayFrom(now, config.intervalMs),
      },
    },
    session,
  );

  return {
    nextActionAt: updated.nextActionAt,
    logs: [
      `SECOND INNINGS STARTED: ${updated.teams.away.shortName} TARGET ${target}`,
    ],
  };
};

// Builds the update that closes the current innings.
const closeInnings = (match, now, config) => {
  const score = plainScore(match.score);
  const { home, away } = match.teams;

  if (match.currentInnings === 1) {
    return {
      set: {
        phase: "innings_break",
        "innings.first": score,
        target: score.runs + 1,
        nextActionAt: delayFrom(now, config.inningsBreakMs),
      },
      logs: [
        `FIRST INNINGS COMPLETED: ${home.shortName} ${score.runs}/${score.wickets}`,
        `TARGET: ${score.runs + 1}`,
        "INNINGS BREAK STARTED",
        `NEXT INNINGS IN ${formatDuration(config.inningsBreakMs)}`,
      ],
    };
  }

  const first = plainScore(match.innings.first);
  const outcome = calculateResult({
    first,
    second: score,
    teams: match.teams,
  });
  const completed = {
    cycle: match.cycle,
    first,
    second: score,
    target: match.target,
    ...outcome,
    completedAt: now,
  };

  return {
    set: {
      status: "completed",
      phase: "match_break",
      "innings.second": score,
      ...outcome,
      nextActionAt: delayFrom(now, config.matchResetDelayMs),
    },
    push: { recentResults: { $each: [completed], $slice: -20 } },
    logs: [
      `SECOND INNINGS COMPLETED: ${away.shortName} ${score.runs}/${score.wickets}`,
      `MATCH RESULT: ${outcome.result}`,
      config.autoRestart === false
        ? "WAITING FOR ADMIN TO START THE NEXT MATCH"
        : `NEXT MATCH IN ${formatDuration(config.matchResetDelayMs)}`,
    ],
  };
};

const toUpdate = ({ set, push }) =>
  push ? { $set: set, $push: push } : { $set: set };

const bowlDelivery = async (match, session, now, config, generate) => {
  const delivery = generate();
  const total = delivery.runs + delivery.extras;

  const updated = await updateMatch(
    match,
    {
      $inc: {
        lastSeq: 1,
        "score.runs": total,
        "score.wickets": delivery.wicket ? 1 : 0,
        "score.legalBalls": delivery.isLegalDelivery ? 1 : 0,
      },
      $set: { nextActionAt: delayFrom(now, config.intervalMs) },
    },
    session,
  );

  const innings = updated.currentInnings;
  const inningsKey = innings === 1 ? "first" : "second";
  const [battingTeam, bowlingTeam] =
    innings === 1
      ? [updated.teams.home, updated.teams.away]
      : [updated.teams.away, updated.teams.home];

  // Derived from legal balls *before* this delivery, so it stays right with extras.
  const over = Math.floor(match.score.legalBalls / 6);
  const ball = (match.score.legalBalls % 6) + 1;
  const batsman = `${battingTeam.shortName} Batter ${match.score.wickets + 1}`;
  const bowler = `${bowlingTeam.shortName} Bowler ${(over % 5) + 1}`;

  const [ballDoc] = await Ball.create(
    [
      {
        matchId: updated._id,
        cycle: updated.cycle,
        innings,
        seq: updated.lastSeq,
        over,
        ball,
        batsman,
        bowler,
        runs: { batter: delivery.runs, extras: delivery.extras, total },
        extraType: delivery.extraType,
        isLegalDelivery: delivery.isLegalDelivery,
        wicket: {
          isWicket: delivery.wicket,
          playerOut: delivery.wicket ? batsman : null,
          dismissalType: delivery.wicket ? "bowled" : null,
        },
      },
    ],
    { session },
  );

  const score = plainScore(updated.score);
  const ballsRemaining = updated.totalOvers * 6 - score.legalBalls;
  const runsRequired =
    innings === 2 ? Math.max(updated.target - score.runs, 0) : null;

  const what = delivery.wicket ? "WICKET" : `${total} run${total === 1 ? "" : "s"}`;
  const logs = [
    `Ball ${updated.lastSeq} [${over}.${ball}] ${what} | ${battingTeam.shortName} ${score.runs}/${score.wickets} (${formatOvers(score.legalBalls)} ov)`,
  ];
  let finalMatch = updated;
  let nextActionAt = updated.nextActionAt;
  const inningsOver = isInningsOver({
    score,
    totalOvers: updated.totalOvers,
    innings,
    target: updated.target,
  });

  if (innings === 2 && !inningsOver) {
    logs.push(
      `${battingTeam.shortName} NEED ${plural(runsRequired, "RUN")} FROM ${plural(ballsRemaining, "BALL")}`,
    );
  }

  if (inningsOver) {
    const closing = closeInnings(updated, now, config);
    finalMatch = await updateMatch(updated, toUpdate(closing), session);
    nextActionAt = finalMatch.nextActionAt;
    logs.push(...closing.logs);
  } else {
    finalMatch = await updateMatch(
      updated,
      { $set: { [`innings.${inningsKey}`]: score } },
      session,
    );
  }

  return {
    nextActionAt,
    logs,
    event: {
      matchId: finalMatch.matchId,
      matchObjectId: String(finalMatch._id),
      cycle: finalMatch.cycle,
      seq: ballDoc.seq,
      innings,
      over,
      ball,
      batsman,
      bowler,
      runs: { batter: delivery.runs, extras: delivery.extras, total },
      extraType: delivery.extraType,
      wicket: ballDoc.toObject().wicket,
      scoreboard: { ...score, overs: formatOvers(score.legalBalls) },
      target: innings === 2 ? finalMatch.target : null,
      runsRequired,
      ballsRemaining,
      status: finalMatch.status,
      phase: finalMatch.phase,
      result: finalMatch.result,
    },
  };
};

// Decides what the demo match needs next and does it.
const advanceMatch = async (session, config, generate) => {
  const match = await Match.findOne({ matchId: "demo" }).session(session);
  if (!match) return { missing: true, logs: [] };

  if (match.stopped) return { logs: [] };

  const now = new Date();
  // Also protects against a second server process bowling too early.
  if (match.nextActionAt && match.nextActionAt > now) {
    return { nextActionAt: match.nextActionAt, logs: [] };
  }

  // match_break, or a match left "completed" by the previous simulator.
  if (match.phase === "match_break" || match.status !== "live") {
    // A finished match stays finished until an admin starts the next one.
    if (config.autoRestart === false && !match.startRequested) return { logs: [] };
    return startNewCycle(match, session, now, config);
  }

  if (match.phase === "innings_break") {
    return startSecondInnings(match, session, now, config);
  }

  const alreadyOver = isInningsOver({
    score: match.score,
    totalOvers: match.totalOvers,
    innings: match.currentInnings,
    target: match.target,
  });
  if (alreadyOver) {
    const closing = closeInnings(match, now, config);
    const updated = await updateMatch(match, toUpdate(closing), session);
    return { nextActionAt: updated.nextActionAt, logs: closing.logs };
  }

  return bowlDelivery(match, session, now, config, generate);
};

const publish = (event) => {
  // A faulty subscriber must not stop the simulator.
  try {
    simulatorEvents.emit(BALL_COMMITTED, event);
  } catch (error) {
    console.error("Ball event listener error:", error.message);
  }
};

// Runs exactly one step (delivery or transition) in one transaction.
const runSimulatorStep = async ({
  config = getSimulatorConfig(),
  generate = generateDelivery,
} = {}) => {
  if (isSimulating) return { skipped: true };
  isSimulating = true;

  let session;
  try {
    session = await mongoose.startSession();
    let outcome;
    // The callback may be retried, so it has no side effects outside MongoDB.
    await session.withTransaction(async () => {
      outcome = await advanceMatch(session, config, generate);
    });

    // Committed: it is now safe to log and broadcast.
    outcome.logs.forEach((line) => console.log(line));
    if (outcome.event) publish(outcome.event);
    return outcome;
  } finally {
    try {
      if (session) await session.endSession();
    } finally {
      isSimulating = false;
    }
  }
};

// Makes sure the match exists and its counters are not behind stored history.
const prepareDemoMatch = async () => {
  await Promise.all([Match.init(), Ball.init()]); // Collections and indexes.
  const match = await ensureDemoMatch();
  const latest = await Ball.findOne({ matchId: match._id })
    .sort({ seq: -1 })
    .select("seq cycle");
  if (latest) {
    await Match.updateOne(
      { _id: match._id },
      // Balls from the previous simulator have no cycle.
      { $max: { lastSeq: latest.seq, cycle: latest.cycle ?? 1 } },
    );
  }

  // Say so when a restart lands in a break, otherwise the terminal looks stuck.
  const remaining = match.nextActionAt ? match.nextActionAt - Date.now() : 0;
  if (remaining > 0 && match.phase === "innings_break") {
    console.log(
      `INNINGS BREAK RESUMED: TARGET ${match.target}, NEXT INNINGS IN ${formatDuration(remaining)}`,
    );
  } else if (remaining > 0 && match.phase === "match_break" && getSimulatorConfig().autoRestart) {
    console.log(`MATCH BREAK RESUMED: NEXT MATCH IN ${formatDuration(remaining)}`);
  }
};

// One self-scheduling timer: the next step is only queued after this one ends.
const scheduleNext = (delayMs, loop, prepared) => {
  timer = setTimeout(async () => {
    const config = getSimulatorConfig();
    let nextDelay = config.intervalMs;
    let ready = prepared;

    try {
      if (!ready) {
        await prepareDemoMatch();
        ready = true;
      }
      if (loop !== generation) return;

      const outcome = await runSimulatorStep({ config });
      if (outcome.missing) ready = false;
      if (outcome.nextActionAt) {
        nextDelay = Math.max(outcome.nextActionAt.getTime() - Date.now(), 0);
      }
    } catch (error) {
      console.error("Ball simulator error:", error.message);
    }

    if (loop === generation) scheduleNext(nextDelay, loop, ready);
  }, delayMs);
};

const startBallSimulator = () => {
  if (running) return;
  running = true;
  generation += 1;
  console.log("Cricket ball simulator started.");
  scheduleNext(0, generation, false);
};

const stopBallSimulator = () => {
  running = false;
  generation += 1;
  clearTimeout(timer);
  timer = null;
};

module.exports = {
  startBallSimulator,
  stopBallSimulator,
  runSimulatorStep,
  prepareDemoMatch,
};

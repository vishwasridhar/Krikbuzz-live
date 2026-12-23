const mongoose = require("mongoose");

const Match = require("../models/match");
const Ball = require("../models/ball");

let simulatorInterval = null;
let isSimulating = false;

const ensureLiveDemoMatch = async () => {
  const existingMatch = await Match.findOne({ matchId: "demo" });

  if (!existingMatch) {
    await Match.create({
      matchId: "demo",
      teams: {
        home: {
          name: "Chennai Super Kings",
          shortName: "CSK",
        },
        away: {
          name: "Mumbai Indians",
          shortName: "MI",
        },
      },
      format: "T20",
      totalOvers: 20,
      status: "live",
    });
    return;
  }

  // Reset a previously completed demo match so the simulator can run on startup.
  if (existingMatch.status !== "live") {
    await Ball.deleteMany({ matchId: existingMatch._id });
    await Match.updateOne(
      { _id: existingMatch._id },
      {
        $set: {
          status: "live",
          currentInnings: 1,
          lastSeq: 0,
          "score.runs": 0,
          "score.wickets": 0,
          "score.legalBalls": 0,
        },
      },
    );
  }
};

const generateDelivery = () => {
  const outcomes = [
    { runs: 0, wicket: false },
    { runs: 1, wicket: false },
    { runs: 2, wicket: false },
    { runs: 3, wicket: false },
    { runs: 4, wicket: false },
    { runs: 6, wicket: false },
    { runs: 0, wicket: true },
  ];

  return outcomes[Math.floor(Math.random() * outcomes.length)];
};

const simulateBall = async () => {
  if (isSimulating) return;
  isSimulating = true;

  const session = await mongoose.startSession();
  let inningsCompleted = false;

  try {
    await session.withTransaction(async () => {
      const currentMatch = await Match.findOne({
        matchId: "demo",
        status: "live",
      }).session(session);

      if (!currentMatch) {
        inningsCompleted = true;
        return;
      }

      const maxLegalBalls = currentMatch.totalOvers * 6;

      // Stop if the innings has reached 10 wickets or its over limit.
      if (
        currentMatch.score.wickets >= 10 ||
        currentMatch.score.legalBalls >= maxLegalBalls
      ) {
        await Match.updateOne(
          { _id: currentMatch._id, status: "live" },
          { $set: { status: "completed" } },
          { session },
        );

        inningsCompleted = true;
        return;
      }

      const delivery = generateDelivery();

      const match = await Match.findOneAndUpdate(
        {
          _id: currentMatch._id,
          status: "live",
          "score.wickets": { $lt: 10 },
          "score.legalBalls": { $lt: maxLegalBalls },
        },
        {
          $inc: {
            lastSeq: 1,
            "score.runs": delivery.runs,
            "score.wickets": delivery.wicket ? 1 : 0,
            "score.legalBalls": 1,
          },
        },
        {
          returnDocument: "after",
          session,
        },
      );

      if (!match) {
        throw new Error("Could not update the live match.");
      }

      const legalBalls = match.score.legalBalls;

      const ballData = {
        matchId: match._id,
        innings: match.currentInnings,
        seq: match.lastSeq,
        over: Math.floor((legalBalls - 1) / 6),
        ball: ((legalBalls - 1) % 6) + 1,
        batsman: "Demo Batsman",
        bowler: "Demo Bowler",
        runs: {
          batter: delivery.runs,
          extras: 0,
          total: delivery.runs,
        },
        extraType: "none",
        isLegalDelivery: true,
        wicket: {
          isWicket: delivery.wicket,
          playerOut: delivery.wicket ? "Demo Batsman" : null,
          dismissalType: delivery.wicket ? "bowled" : null,
        },
      };

      await Ball.create([ballData], { session });

      console.log(
        `Ball ${match.lastSeq}: ${delivery.runs} runs | Score: ${match.score.runs}/${match.score.wickets}`,
      );

      // Complete the match when the innings ends.
      if (
        match.score.wickets >= 10 ||
        match.score.legalBalls >= maxLegalBalls
      ) {
        await Match.updateOne(
          { _id: match._id, status: "live" },
          { $set: { status: "completed" } },
          { session },
        );

        inningsCompleted = true;
      }
    });

    if (inningsCompleted) {
      stopBallSimulator();
      console.log("Demo match completed. Simulator stopped.");
    }
  } catch (error) {
    console.error("Ball simulator error:", error.message);
  } finally {
    await session.endSession();
    isSimulating = false;
  }
};

const startBallSimulator = async () => {
  if (simulatorInterval) return;

  try {
    await ensureLiveDemoMatch();
    if (simulatorInterval) return;

    console.log("Cricket ball simulator started.");
    simulatorInterval = setInterval(simulateBall, 3000);
  } catch (error) {
    console.error("Failed to start ball simulator:", error.message);
  }
};

const stopBallSimulator = () => {
  if (simulatorInterval) {
    clearInterval(simulatorInterval);
    simulatorInterval = null;
  }
};

module.exports = {
  startBallSimulator,
  stopBallSimulator,
};

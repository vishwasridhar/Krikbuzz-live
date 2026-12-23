const Match = require("../models/match");

// Creates the demo match only if it is missing. The upsert plus the unique
// index on matchId means concurrent callers cannot create duplicates.
const ensureDemoMatch = async () => {
  const upsert = () =>
    Match.findOneAndUpdate(
      { matchId: "demo" },
      {
        $setOnInsert: {
          matchId: "demo",
          teams: {
            home: { name: "Chennai Super Kings", shortName: "CSK" },
            away: { name: "Mumbai Indians", shortName: "MI" },
          },
          format: "T20",
          totalOvers: 20,
          status: "live",
        },
      },
      { upsert: true, returnDocument: "after" },
    );

  try {
    return await upsert();
  } catch (error) {
    // Another caller inserted it first.
    if (error.code === 11000) return upsert();
    throw error;
  }
};

module.exports = { ensureDemoMatch };

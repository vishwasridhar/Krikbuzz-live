// Deletes the old simulator records. Dry run by default; --apply deletes.
//   node scripts/cleanupSimulatorData.js
//   node scripts/cleanupSimulatorData.js --apply
// It never writes to any real* collection.
const path = require("node:path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env"), quiet: true });
const mongoose = require("mongoose");

const REAL = ["realmatches", "realballs", "realcommentaries", "realinningssummaries", "realpredictions"];
// Collections that can hold demo records, and the field that points at Match._id.
const DEPENDENTS = {
  balls: "matchId",
  commentaries: "match",
  inningssummaries: "match",
  predictions: "match",
  overpredictions: "match",
};

async function run({ db, apply = false, watchMs = 6000, log = console.log }) {
  const count = (name, filter = {}) => db.collection(name).countDocuments(filter);
  const realCounts = async () =>
    Object.fromEntries(await Promise.all(REAL.map(async (name) => [name, await count(name)])));
  const readDemo = () => db.collection("matches").findOne({ matchId: "demo" });

  log(apply ? "MODE: APPLY (deleting)" : "MODE: DRY RUN (nothing is deleted)");
  log(`Database: ${db.databaseName}`);
  const before = await realCounts();
  log("Real collections (read only):", before);

  const demo = await readDemo();
  // If something is still bowling, deleting now would be undone at once.
  if (demo && watchMs) {
    await new Promise((resolve) => setTimeout(resolve, watchMs));
    const later = await readDemo();
    if (later && Number(later.updatedAt) !== Number(demo.updatedAt)) {
      log(`The demo match is still being updated (last: ${later.updatedAt?.toISOString?.()}).`);
      log("Stop or redeploy the old server that uses this database, then run again.");
      return { aborted: true, deleted: {} };
    }
  }

  const deleted = {};
  for (const [name, ref] of Object.entries(DEPENDENTS)) {
    // Linked to the demo match, or labelled "demo" (covers leftovers of an earlier one).
    const or = [];
    if (demo) or.push({ [ref]: demo._id });
    if (name !== "balls") or.push({ matchId: "demo" });
    // Balls have no "demo" label. Orphans count only with the simulator's placeholder names.
    if (name === "balls") {
      const matchIds = (await db.collection("matches").find({}, { projection: { _id: 1 } }).toArray()).map((m) => m._id);
      or.push({ matchId: { $nin: matchIds }, batsman: /^(CSK|MI) Batter \d+$/, bowler: /^(CSK|MI) Bowler \d+$/ });
    }
    const filter = { $or: or };
    const found = await count(name, filter);
    log(`${name}: ${found} simulator of ${await count(name)} total`);
    deleted[name] = apply && found ? (await db.collection(name).deleteMany(filter)).deletedCount : 0;
  }
  log(`matches: ${demo ? 1 : 0} simulator of ${await count("matches")} total`);
  // Last, so a run that stops half way can simply be repeated.
  deleted.matches = apply && demo
    ? (await db.collection("matches").deleteOne({ _id: demo._id, matchId: "demo" })).deletedCount
    : 0;

  const after = await realCounts();
  log("Deleted:", deleted);
  log("Real collections after:", after);
  return { aborted: false, deleted, before, after };
}

async function main() {
  const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGO_URI is not configured");
  // Plain driver calls only: no models are loaded, so no index is created.
  await mongoose.connect(uri, { autoIndex: false });
  try {
    const result = await run({ db: mongoose.connection.db, apply: process.argv.includes("--apply") });
    if (result.aborted) process.exitCode = 2;
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error("Cleanup failed:", error.message);
    process.exit(1);
  });
}

module.exports = { run };

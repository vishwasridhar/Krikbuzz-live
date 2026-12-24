// npm run make-admin -- you@example.com  (uses MONGO_URI from .env)
require("dotenv").config({ quiet: true });
const mongoose = require("mongoose");
const User = require("../models/user");

(async () => {
  const email = process.argv[2]?.trim().toLowerCase();
  const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!email || !uri) {
    console.log("Usage: npm run make-admin -- you@example.com (with MONGO_URI in .env)");
    process.exitCode = 1;
    return;
  }
  try {
    await mongoose.connect(uri);
    const { matchedCount } = await User.updateOne({ email }, { $set: { role: "admin" } });
    console.log(matchedCount
      ? `${email} is now an admin. Log out and log in again.`
      : `No account for ${email}. Sign up in the app first.`);
    if (!matchedCount) process.exitCode = 1;
  } catch (error) {
    console.log("Failed:", error.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
})();

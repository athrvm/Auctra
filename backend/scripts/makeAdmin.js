const mongoose = require("mongoose");
const connectDatabase = require("../config/database");
const User = require("../models/User");

async function makeAdmin() {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email || process.argv.length !== 3) {
    console.error("Provide one verified buyer email.");
    process.exitCode = 1;
    return;
  }
  await connectDatabase(process.env.MONGODB_URI);
  const result = await User.updateOne(
    {
      email,
      role: "buyer",
      emailVerified: true,
      suspended: false,
      "application.status": { $ne: "pending" },
    },
    {
      $set: { role: "admin" },
      $inc: { passwordVersion: 1 },
      $unset: { resetHash: 1, resetExpires: 1 },
    },
  );
  if (!result.modifiedCount) {
    console.error(
      "Use an active verified buyer without a pending application.",
    );
    process.exitCode = 1;
    return;
  }
  console.log("Admin role assigned. Sign in again.");
}

makeAdmin()
  .catch(() => {
    console.error("Cannot promote user. Check your database settings.");
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());

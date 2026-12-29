const { randomUUID } = require("node:crypto");
const User = require("../models/User");
const { startSession } = require("../services/sessionService");

async function createAccount(role = "buyer") {
  const user = await User.create({
    email: randomUUID() + "@example.test",
    name: "Test " + role,
    role,
    googleId: randomUUID(),
    emailVerified: true,
  });
  const session = await startSession(user);
  return { id: user.id, token: session.accessToken };
}
module.exports = createAccount;

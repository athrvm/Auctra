const argon2 = require("argon2");
const crypto = require("node:crypto");
const User = require("../models/User");
const { startSession } = require("./sessionService");

// Check a real hash even for unknown emails to reduce login timing differences.
const dummyHash = argon2.hash(crypto.randomBytes(32));

const account = require("./accountService");

async function register(name, email, password, sendMail) {
  const passwordHash = await argon2.hash(password, { type: argon2.argon2id });

  try {
    await User.create({ name, email, passwordHash });
  } catch (error) {
    // MongoDB enforces uniqueness even if two requests arrive together.
    // Give the same response for a duplicate to keep registrations private.
    if (error.code !== 11000) throw error;
    return;
  }
  await account.sendVerification(email, sendMail);
}

async function login(email, password) {
  const user = await User.findOne({ email }).select("+passwordHash");
  const hash = user?.passwordHash || (await dummyHash);
  const matches = await argon2.verify(hash, password);

  if (!user || !matches || user.suspended || !user.emailVerified) return null;

  return startSession(user);
}

module.exports = { register, login };

const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");
const Session = require("../models/Session");

function sessionKey(name) {
  const value = process.env[name];
  if (!value && process.env.REALTIME_CLUSTER !== "true") return crypto.randomBytes(32);
  if (!/^[a-f0-9]{64}$/i.test(value || "")) throw new Error(name + " must contain 64 hexadecimal characters.");
  return Buffer.from(value, "hex");
}

const signingKey = sessionKey("SESSION_SIGNING_KEY");
const refreshKey = sessionKey("SESSION_REFRESH_KEY");
if (signingKey.equals(refreshKey)) throw new Error("Use separate session signing and refresh keys.");
const sessionMs = 7 * 24 * 60 * 60 * 1000;
const userFields = "name email role suspended emailVerified passwordVersion";

function refreshHash(token) {
  return crypto.createHmac("sha256", refreshKey).update(token).digest("hex");
}

function tokens(session, refreshToken) {
  const accessToken = jwt.sign(
    { sessionId: session.id, passwordVersion: session.passwordVersion },
    signingKey,
    {
      algorithm: "HS256",
      expiresIn: "15m",
      issuer: "auctra",
      audience: "auctra-api",
      jwtid: crypto.randomUUID(),
    },
  );
  return { accessToken, refreshToken, expiresAt: session.expiresAt };
}

async function startSession(user) {
  const refreshToken = crypto.randomBytes(32).toString("hex");
  const session = await Session.create({
    userId: user._id,
    passwordVersion: user.passwordVersion,
    refreshHash: refreshHash(refreshToken),
    expiresAt: new Date(Date.now() + sessionMs),
  });
  return tokens(session, refreshToken);
}

function isActive(session) {
  const user = session?.userId;
  return (
    user &&
    !user.suspended &&
    user.emailVerified &&
    user.passwordVersion === session.passwordVersion
  );
}

async function findSession(token) {
  let payload;
  try {
    payload = jwt.verify(token, signingKey, {
      algorithms: ["HS256"],
      issuer: "auctra",
      audience: "auctra-api",
    });
  } catch {
    return null;
  }

  const session = await Session.findOne({
    _id: payload.sessionId,
    expiresAt: { $gt: new Date() },
  }).populate("userId", userFields);
  if (!isActive(session) || session.passwordVersion !== payload.passwordVersion)
    return null;
  return session;
}

async function rotateSession(token) {
  const nextToken = crypto.randomBytes(32).toString("hex");
  // Matching and replacing the hash together prevents two successful refreshes.
  const session = await Session.findOneAndUpdate(
    { refreshHash: refreshHash(token), expiresAt: { $gt: new Date() } },
    { $set: { refreshHash: refreshHash(nextToken) } },
    { returnDocument: "after" },
  ).populate("userId", userFields);
  if (!isActive(session)) return null;
  return tokens(session, nextToken);
}

async function logout(sessionId) {
  await Session.deleteOne({ _id: sessionId });
}

async function logoutAll(userId) {
  await Session.deleteMany({ userId });
}

module.exports = {
  startSession,
  findSession,
  rotateSession,
  logout,
  logoutAll,
};

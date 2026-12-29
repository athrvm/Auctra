const crypto = require("node:crypto");
const argon2 = require("argon2");
const User = require("../models/User");

function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

async function sendVerification(email, sendMail) {
  const token = crypto.randomBytes(32).toString("hex");
  const result = await User.updateOne(
    { email, emailVerified: { $ne: true }, suspended: false },
    {
      $set: {
        verificationHash: hashToken(token),
        verificationExpires: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    },
  );
  if (result.matchedCount) await sendMail(email, "verify-email", token);
}

async function verifyEmail(token) {
  const result = await User.updateOne(
    {
      verificationHash: hashToken(token),
      verificationExpires: { $gt: new Date() },
      suspended: false,
    },
    {
      $set: { emailVerified: true },
      $unset: { verificationHash: 1, verificationExpires: 1 },
    },
  );
  return result.modifiedCount === 1;
}

async function forgotPassword(email, sendMail) {
  const token = crypto.randomBytes(32).toString("hex");
  const result = await User.updateOne(
    { email, suspended: false },
    {
      $set: {
        resetHash: hashToken(token),
        resetExpires: new Date(Date.now() + 15 * 60 * 1000),
      },
    },
  );
  if (result.matchedCount) await sendMail(email, "reset-password", token);
}

// One MongoDB update changes the password, invalidates sessions and consumes
// outstanding codes. A reset code also proves access to the email address.
function passwordUpdate(passwordHash) {
  return {
    $set: { passwordHash, emailVerified: true },
    $inc: { passwordVersion: 1 },
    $unset: {
      resetHash: 1,
      resetExpires: 1,
      verificationHash: 1,
      verificationExpires: 1,
    },
  };
}

async function resetPassword(token, newPassword) {
  const resetHash = hashToken(token);
  if (
    !(await User.exists({
      resetHash,
      resetExpires: { $gt: new Date() },
      suspended: false,
    }))
  )
    return false;
  const hash = await argon2.hash(newPassword, { type: argon2.argon2id });
  // Check again after hashing so only one simultaneous request can win.
  const result = await User.updateOne(
    { resetHash, resetExpires: { $gt: new Date() }, suspended: false },
    passwordUpdate(hash),
  );
  return result.modifiedCount === 1;
}

async function changePassword(user, currentPassword, newPassword) {
  const saved = await User.findById(user.id).select("+passwordHash");
  if (
    !saved?.passwordHash ||
    !(await argon2.verify(saved.passwordHash, currentPassword))
  )
    return false;
  const hash = await argon2.hash(newPassword, { type: argon2.argon2id });
  const result = await User.updateOne(
    {
      _id: user.id,
      passwordHash: saved.passwordHash,
      passwordVersion:
        user.passwordVersion === 0 ? { $in: [0, null] } : user.passwordVersion,
      suspended: false,
    },
    passwordUpdate(hash),
  );
  return result.modifiedCount === 1;
}

module.exports = {
  sendVerification,
  verifyEmail,
  forgotPassword,
  resetPassword,
  changePassword,
};

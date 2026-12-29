const { OAuth2Client } = require("google-auth-library");
const { z } = require("zod");
const User = require("../models/User");
const { startSession } = require("./sessionService");

const client = new OAuth2Client();

async function verifyGoogleToken(credential) {
  const ticket = await client.verifyIdToken({
    idToken: credential,
    audience: process.env.GOOGLE_CLIENT_ID,
  });
  return ticket.getPayload();
}

const identity = z.object({
  sub: z.string().min(1).max(255),
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  email_verified: z.literal(true),
  name: z.string().trim().min(2).max(80).optional(),
});

async function googleLogin(credential, verify) {
  let claims;
  try {
    claims = await verify(credential);
  } catch {
    return null;
  }
  const result = identity.safeParse(claims);
  if (!result.success) return null;
  const { sub, email, name } = result.data;
  // Never link an existing password account based on an email match.
  let user = await User.findOne({ googleId: sub });
  if (!user) {
    try {
      user = await User.create({
        googleId: sub,
        email,
        name: name || "Google buyer",
        emailVerified: true,
      });
    } catch (error) {
      if (error.code !== 11000) throw error;
      user = await User.findOne({ googleId: sub });
    }
  }
  if (!user || user.email !== email || !user.emailVerified || user.suspended)
    return null;
  return startSession(user);
}

module.exports = { googleLogin, verifyGoogleToken };

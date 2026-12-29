const crypto = require("node:crypto");
const { z } = require("zod");
const sessions = require("../services/sessionService");
const { googleLogin } = require("../services/googleService");

const cookieOptions = {
  httpOnly: true,
  sameSite: "strict",
  secure: process.env.NODE_ENV === "production",
  path: "/api/v1/auth",
};

// The browser can read the CSRF cookie, but only the server sees the refresh cookie.
function csrfToken(refreshToken) {
  return crypto.createHash("sha256").update(refreshToken).digest("hex");
}

function sendSession(res, session) {
  const { accessToken, refreshToken, expiresAt } = session;
  const options = { ...cookieOptions, expires: expiresAt };
  res.cookie("auctraRefresh", refreshToken, options);
  res.cookie("auctraCsrf", csrfToken(refreshToken), {
    ...options,
    httpOnly: false,
    path: "/",
  });
  res.json({ accessToken });
}

function clearCookies(res) {
  res.clearCookie("auctraRefresh", cookieOptions);
  res.clearCookie("auctraCsrf", {
    ...cookieOptions,
    httpOnly: false,
    path: "/",
  });
}

async function refresh(req, res) {
  const token = req.cookies.auctraRefresh;
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) {
    return res.status(401).json({ error: "Sign in again." });
  }
  if (req.get("X-CSRF-Token") !== csrfToken(token)) {
    return res.status(403).json({ error: "Invalid CSRF token." });
  }
  const session = await sessions.rotateSession(token);
  if (!session) return res.status(401).json({ error: "Sign in again." });
  sendSession(res, session);
}

async function logout(req, res) {
  await sessions.logout(req.sessionId);
  clearCookies(res);
  res.sendStatus(204);
}

async function logoutAll(req, res) {
  await sessions.logoutAll(req.user.id);
  clearCookies(res);
  res.sendStatus(204);
}

async function revokeUserSessions(req, res) {
  if (!/^[a-f0-9]{24}$/i.test(req.params.userId)) {
    return res.status(422).json({ error: "Invalid user ID." });
  }
  await sessions.logoutAll(req.params.userId);
  res.sendStatus(204);
}

const googleForm = z.strictObject({ credential: z.string().min(1).max(8192) });

async function google(req, res) {
  const result = googleForm.safeParse(req.body);
  if (!result.success)
    return res.status(422).json({ error: "Provide a Google ID token." });
  if (!req.app.locals.verifyGoogleToken) {
    return res.status(503).json({ error: "Google sign-in is not configured." });
  }
  const session = await googleLogin(
    result.data.credential,
    req.app.locals.verifyGoogleToken,
  );
  if (!session)
    return res.status(401).json({ error: "Google sign-in failed." });
  sendSession(res, session);
}

module.exports = {
  sendSession,
  clearCookies,
  refresh,
  logout,
  logoutAll,
  revokeUserSessions,
  google,
};

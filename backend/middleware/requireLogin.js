const sessionService = require("../services/sessionService");

async function requireLogin(req, res, next) {
  const authorization = req.get("Authorization") || "";
  const [scheme, token, extra] = authorization.split(" ");

  if (scheme !== "Bearer" || !token || extra !== undefined) {
    return res.status(401).json({ code: "AUTH_REQUIRED", error: "Sign in first." });
  }

  const session = await sessionService.findSession(token);
  if (!session) {
    return res.status(401).json({ code: "AUTH_REQUIRED", error: "Please sign in again." });
  }

  // Only the verified session can tell us who made this request.
  req.user = session.userId;
  req.sessionId = session.id;
  next();
}

module.exports = requireLogin;

const express = require("express");
const { rateLimit, ipKeyGenerator } = require("express-rate-limit");
const auth = require("../controllers/authController");
const requireLogin = require("../middleware/requireLogin");

const requireRole = require("../middleware/requireRole");
const cookieParser = require("cookie-parser");
const session = require("../controllers/sessionController");

const router = express.Router();

const limits = {
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many attempts. Try again in a minute." },
};

const redis = require("../config/redis");
function limiter(group) {
  const local = rateLimit(limits);
  return async (req, res, next) => {
    if (!redis.clustered) return local(req, res, next);
    try {
      const [hits, ttl] = await redis.hit("auth:" + group + ":" + ipKeyGenerator(req.ip), limits.windowMs);
      const retry = Math.ceil(ttl / 1000);
      res.set("RateLimit-Limit", String(limits.limit));
      res.set("RateLimit-Remaining", String(Math.max(0, limits.limit - hits)));
      res.set("RateLimit-Reset", String(retry));
      if (hits > limits.limit)
        return res.set("Retry-After", String(retry)).status(429).json(limits.message);
      next();
    } catch {
      res.status(503).json({ error: "Sign-in protection is temporarily unavailable." });
    }
  };
}
const limitAttempts = limiter("attempts");
const limitRecovery = limiter("recovery");
const limitSessions = limiter("sessions");
router.use(cookieParser());
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  // Only same-origin browser requests can set or replace authentication cookies.
  const origin = req.get("Origin");
  const localOrigin = "http://127.0.0.1:" + req.socket.localPort;
  if (req.method === "POST" && origin && origin !== localOrigin && origin !== process.env.APP_ORIGIN) {
    return res.status(403).json({ error: "Unexpected request origin." });
  }
  next();
});

router.post("/register", limitAttempts, auth.register);
router.post("/login", limitAttempts, auth.login);
router.get("/me", requireLogin, auth.me);
router.post("/google", limitSessions, session.google);
router.post("/refresh", limitSessions, session.refresh);
router.post("/logout", requireLogin, session.logout);
router.post("/logout-all", requireLogin, session.logoutAll);
router.post(
  "/admin/users/:userId/logout-all",
  requireLogin,
  requireRole("admin"),
  session.revokeUserSessions,
);

router.post("/resend-verification", limitRecovery, auth.resendVerification);
router.post("/verify-email", limitRecovery, auth.verifyEmail);
router.post("/forgot-password", limitRecovery, auth.forgotPassword);
router.post("/reset-password", limitRecovery, auth.resetPassword);
router.post(
  "/change-password",
  limitRecovery,
  requireLogin,
  auth.changePassword,
);

module.exports = router;

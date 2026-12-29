const mongoose = require("mongoose");
const router = require("express").Router();
const redis = require("../config/redis");
const metrics = require("../config/metrics");

async function database() {
  const end = metrics.mongo.startTimer();
  let outcome = "unreachable";
  try {
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.db.admin().ping({ timeoutMS: 2000 });
      outcome = "connected";
    }
  } catch {
    // Probe results expose component state only.
  } finally {
    end({ outcome });
  }
  return outcome;
}
router.use("/api/v1/health", (req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
router.get("/api/v1/health/live", (req, res) => res.json({ status: "alive" }));
router.get("/api/v1/health", async (req, res) => {
  const state = await database();
  const ready = state === "connected";
  res.status(ready ? 200 : 503).json({ status: ready ? "ready" : "unavailable", database: state });
});
router.get("/api/v1/health/ready", async (req, res) => {
  const state = await database();
  const redisReady = Boolean(redis.ready());
  const ready = state === "connected" && (!redis.clustered || redisReady);
  res.status(ready ? 200 : 503).json({
    status: ready ? "ready" : "unavailable", database: state,
    redis: redisReady ? "connected" : "unavailable",
    realtime: redis.clustered ? "clustered" : "local",
  });
});
router.get("/metrics", async (req, res) => {
  if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress))
    return res.sendStatus(404);
  res.set("Cache-Control", "no-store").type(metrics.registry.contentType).send(await metrics.registry.metrics());
});
module.exports = router;

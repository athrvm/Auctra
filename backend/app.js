const express = require("express");
const helmet = require("helmet");
const mongoose = require("mongoose");
const authRoutes = require("./routes/authRoutes");

const app = express();
const { randomUUID } = require("node:crypto");
const logger = require("./config/logger");
const metrics = require("./config/metrics");
metrics.registerRealtime(app);
app.use(metrics.observeRequest);
app.use((req, res, next) => {
  req.id = randomUUID();
  res.set("X-Request-Id", req.id);
  const started = process.hrtime.bigint();
  res.once("finish", () => {
    if (req.path === "/metrics") return;
    const level = res.statusCode >= 500 ? "warn" : "debug";
    logger[level]({ requestId: req.id, method: req.method, status: res.statusCode,
      durationMs: Number(process.hrtime.bigint() - started) / 1e6 }, "HTTP request");
  });
  next();
});
app.locals.storage = require("./config/cloudinary");
app.locals.sendMail = require("./services/localMail");

app.locals.verifyGoogleToken = process.env.GOOGLE_CLIENT_ID
  ? require("./services/googleService").verifyGoogleToken
  : null;
app.use(helmet());
app.use(require("./routes/streamRoutes"));
const paymentRoutes = require("./routes/paymentRoutes");
app.use(express.json({ limit: "16kb" }));

app.get("/", (req, res) => {
  res.json({ message: "Auctra API", health: "/api/v1/health" });
});

app.use(require("./routes/healthRoutes"));

app.use("/api/v1/auth", authRoutes);
app.use("/api/v1/notifications", require("./routes/notificationRoutes"));
app.use("/api/v1/analytics", require("./routes/analyticsRoutes"));
app.use("/api/v1", paymentRoutes);
app.use("/api/v1", require("./routes/feedbackRoutes"));

app.use("/api/v1", require("./routes/categoryRoutes").router);
app.use("/api/v1/products", require("./routes/productRoutes"));
app.use("/api/v1", require("./routes/auctionRoutes"));
app.use("/api/v1/users", require("./routes/userRoutes"));
app.use("/api/v1/admin", require("./routes/adminRoutes"));

app.use((req, res) => {
  res.status(404).json({ error: "Route not found." });
});

// Express sends errors from async route handlers here.
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);

  if (error.paymentStatus)
    return res.status(error.paymentStatus).json({ error: error.message });
  if (error.auctionStatus)
    return res.status(error.auctionStatus).json({ error: error.message });
  if (error.mediaStatus)
    return res.status(error.mediaStatus).json({ error: error.message });
  if (error.name === "MulterError")
    return res
      .status(error.code === "LIMIT_FILE_SIZE" ? 413 : 422)
      .json({ error: "Use up to eight images, each at most 5 MiB." });
  if (
    error.code === 11000 ||
    error.name === "VersionError" ||
    error.name === "DocumentNotFoundError"
  )
    return res
      .status(409)
      .json({ error: "Duplicate or changed record. Reload and retry." });
  if (error.status === 409)
    return res.status(409).json({ error: error.message });
  if (error.status === 400) {
    return res.status(400).json({ error: "Invalid request body." });
  }
  if (error.status === 413) {
    return res.status(413).json({
      error:
        error.limit === 20971520
          ? "Video exceeds 20 MiB."
          : error.limit === 2097152
            ? "Photo exceeds 2 MiB."
            : "Request body exceeds 16 KiB.",
    });
  }
  if (error.status === 415) {
    return res.status(415).json({ error: "Unsupported request encoding." });
  }
  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({ error: "Database unavailable." });
  }
  logger.error({ requestId: req.id, method: req.method, errorType: error.name }, "Request failed");
  res.status(500).json({ error: "Unexpected server error." });
});

module.exports = app;

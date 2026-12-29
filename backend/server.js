const mongoose = require("mongoose");
const app = require("./app");
const connectDatabase = require("./config/database");
const User = require("./models/User");
const Session = require("./models/Session");
const logger = require("./config/logger");
const redis = require("./config/redis");

async function startServer() {
  const port = Number(process.env.PORT || 4000);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error("Invalid port");
  }

  await connectDatabase(process.env.MONGODB_URI);
  // Make sure the unique email index exists before the first registration.
  await User.init();
  await Session.init();
  await require("./models/Category").init();
  await require("./models/Product").init();
  await require("./models/Asset").init();
  await require("./models/Auction").init();
  await require("./models/Bid").init();
  await require("./models/ProxyBid").init();
  await require("./models/Order").init();
  await require("./services/paymentService").initialize();
  await require("./models/Watchlist").init();
  await require("./models/ChatMessage").init();
  await Promise.all([
    require("./models/Notification").init(),
    require("./models/Review").init(),
    require("./models/Dispute").init(),
    require("./models/ListingReport").init(),
  ]);

  const redisUrl = process.env.REDIS_URL || "redis://127.0.0.1:6379";
  redis.start(redisUrl, mongoose.connection.name, process.env.REALTIME_CLUSTER === "true");
  let stopPayments;
  const server = app.listen(port, "127.0.0.1", (error) => {
    if (error) {
      logger.error({ port }, "Cannot start the API. Check whether the port is in use.");
      redis.stop();
      mongoose.disconnect();
      process.exitCode = 1;
      return;
    }
    app.locals.notificationWorker = require("./workers/notificationWorker").start(
      redisUrl,
      (email, type, id) => app.locals.sendMail(email, type + " " + id),
      (userId, notification) => realtime.io.to("user:" + userId).emit("notification:new", notification),
      "auctra-notifications-" + mongoose.connection.name.replace(/[^a-z0-9_-]/gi, "-"),
    );
    stopPayments = require("./workers/paymentWorker").start();
    app.locals.auctionWorker = require("./workers/auctionWorker").startWorker();
    logger.info({ host: "127.0.0.1", port: server.address().port, clustered: redis.clustered }, "Auctra ready");
  });
  const realtime = require("./realtime/socketServer")(server);

  app.locals.media = realtime.media;
  app.locals.realtime = realtime.io;
  app.locals.realtimeStats = realtime;

  let stopping = false;
  async function stopServer() {
    if (stopping) return;
    stopping = true;
    await app.locals.notificationWorker?.close();
    await realtime.close();
    await stopPayments?.();
    await app.locals.auctionWorker?.close();
    redis.stop();
    await mongoose.disconnect();
  }

  process.once("SIGINT", stopServer);
  process.once("SIGTERM", stopServer);
}

startServer().catch(async () => {
  // Connection errors can contain database credentials.
  console.error(
    "Startup failed. Check PORT, MONGODB_URI and the MongoDB service.",
  );
  redis.stop();
  await mongoose.disconnect();
  process.exitCode = 1;
});

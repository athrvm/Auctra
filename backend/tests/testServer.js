const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const mongoose = require("mongoose");
const app = require("../app");
const connectDatabase = require("../config/database");
const User = require("../models/User");
const Session = require("../models/Session");

// Tests never use the application database or read its connection string.
const database = "auctra_test_" + randomUUID();
let server;
let realtime;
const mail = new Map();

function readMail(email, purpose) {
  return mail.get(email + ":" + purpose);
}

async function startTestServer(options = {}) {
  await connectDatabase(
    "mongodb://127.0.0.1:27017/" + database + "?directConnection=true",
  );
  await User.init();
  await Session.init();
  await require("../models/Category").init();
  await require("../models/Product").init();
  await require("../models/Asset").init();
  await require("../models/Auction").init();
  await require("../models/Bid").init();
  await require("../models/ProxyBid").init();
  await require("../models/Order").init();
  await require("../services/paymentService").initialize();
  await require("../models/Watchlist").init();
  await require("../models/ChatMessage").init();
  await Promise.all([
    require("../models/Notification").init(),
    require("../models/Review").init(),
    require("../models/Dispute").init(),
    require("../models/ListingReport").init(),
  ]);

  if (options.redis) require("../config/redis").start("redis://127.0.0.1:6379", database);
  app.locals.storage = require("./mediaStore");
  // Only the isolated test server exposes this in-memory mailbox to Newman.
  app.locals.sendMail = (email, purpose, token) =>
    mail.set(email + ":" + purpose, token);
  const testApp = require("express")();
  testApp.get("/test/mail/:purpose", (req, res) => {
    const token = readMail(req.query.email, req.params.purpose);
    if (!token) return res.sendStatus(404);
    res.json({ token });
  });
  testApp.use(app);
  server = testApp.listen(0, "127.0.0.1");
  if (options.realtime) realtime = require("../realtime/socketServer")(server);
  app.locals.media = realtime?.media;
  app.locals.realtime = realtime?.io;
  app.locals.realtimeStats = realtime;
  await once(server, "listening");
  return "http://127.0.0.1:" + server.address().port;
}

async function stopTestServer() {
  if (realtime) {
    await realtime.close();
    realtime = null;
  } else if (server) server.close();
  try {
    if (
      mongoose.connection.name === database &&
      mongoose.connection.readyState === 1
    ) {
      await mongoose.connection.dropDatabase();
    }
  } finally {
    require("../config/redis").stop();
    await mongoose.disconnect();
  }
}

module.exports = { readMail, startTestServer, stopTestServer };

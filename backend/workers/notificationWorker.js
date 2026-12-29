const { Queue, Worker } = require("bullmq");
const Redis = require("ioredis");
const logger = require("../config/logger");
const metrics = require("../config/metrics");
const Auction = require("../models/Auction");
const Notification = require("../models/Notification");
const User = require("../models/User");
const { notify, watchers, present } = require("../services/notifications");

const defaultQueueName = "auctra-notifications";

async function reminders(now = new Date()) {
  const soon = new Date(now.getTime() + 5 * 60000);
  const auctions = Auction.find({ status: "SCHEDULED", startTime: { $gt: now, $lte: soon } }).cursor();
  for await (const auction of auctions) {
    await notify(await watchers(auction.id), "AUCTION_STARTING_SOON", auction.id,
      auction.id + "-" + auction.startTime.getTime());
  }
}

function start(url, sendMail, emit, queueName = defaultQueueName) {
  if (!url) return { close: async () => {} };
  const connection = new Redis(url, { maxRetriesPerRequest: null, enableOfflineQueue: false });
  const report = () => logger.warn("Notification queue unavailable. Pending notifications remain saved");
  connection.on("error", report);
  let queue, worker, pending;
  let stopping = false;

  async function scan() {
    await reminders();
    if (!queue || connection.status !== "ready") return;
    const rows = await Notification.find({ delivery: "pending" }).sort({ createdAt: 1 }).limit(100);
    if (rows.length) await queue.addBulk(rows.map(row => ({
      name: "deliver", data: { id: row.id }, opts: { jobId: row.id },
    })));
  }

  function poll() {
    if (pending) return;
    pending = scan().catch(report).finally(() => { pending = null; });
  }

  connection.on("ready", () => {
    if (stopping || queue) return;
    queue = new Queue(queueName, { connection, defaultJobOptions: {
      attempts: 5, backoff: { type: "exponential", delay: 1000 },
      removeOnComplete: 100, removeOnFail: false,
    } });
    worker = new Worker(queueName, async job => {
      const row = await Notification.findOne({ _id: job.data.id, delivery: { $ne: "sent" } });
      if (!row) return;
      const user = await User.findById(row.userId).select("email emailVerified suspended notificationPreferences");
      if (user?.emailVerified && !user.suspended && user.notificationPreferences?.email !== false)
        await sendMail(user.email, row.type, String(row.referenceId));
      await Notification.updateOne({ _id: row.id }, { delivery: "sent" });
      if (user && !user.suspended && user.notificationPreferences?.realtime !== false)
        emit(String(row.userId), present(row));
    }, { connection });
    queue.on("error", report);
    worker.on("error", report);
    worker.on("failed", (job, error) => {
      if (job && job.attemptsMade >= job.opts.attempts)
        Notification.updateOne({ _id: job.data.id, delivery: "pending" }, { delivery: "failed" }).catch(report);
      metrics.failures.inc({ worker: "notification" });
      logger.warn({ jobId: job?.id, errorType: error.name }, "Notification delivery failed");
    });
    poll();
  });
  const timer = setInterval(poll, 3000);
  return {
    ready: () => Boolean(queue && connection.status === "ready"),
    async failed() {
      if (!queue || connection.status !== "ready") return null;
      return (await queue.getFailed(0, 49)).map(job => ({
        id: job.id, attempts: job.attemptsMade, failedAt: job.finishedOn,
      }));
    },
    async close() {
      stopping = true;
      clearInterval(timer);
      await pending;
      await worker?.close();
      await queue?.close();
      connection.disconnect();
    },
  };
}

module.exports = { start, reminders };

const mongoose = require("mongoose");
const Redis = require("ioredis");
const { Queue, Worker } = require("bullmq");
const logger = require("../config/logger");
const metrics = require("../config/metrics");
const Auction = require("../models/Auction");
const { advance } = require("../services/auctionService");

function due(now = new Date()) {
  return {
    $or: [
      { status: "SCHEDULED", startTime: { $lte: now } },
      { status: "LIVE", endTime: { $lte: now } },
    ],
  };
}

// MongoDB is authoritative. Repeating a check after a crash is safe.
async function recover() {
  for await (const auction of Auction.find(due())
    .select("_id")
    .lean()
    .cursor()) {
    try {
      await advance(auction._id);
    } catch (error) {
      metrics.finalizations.inc();
      logger.error({ auctionId: auction.id, errorType: error.name }, "Auction recovery failed");
    }
  }
}

function startWorker(options = {}) {
  const name =
    "auctra-" + mongoose.connection.name.replace(/[^A-Za-z0-9_-]/g, "-");
  const connection = new Redis(
    options.url || process.env.REDIS_URL || "redis://127.0.0.1:6379",
    { maxRetriesPerRequest: null },
  );
  let stopping = false,
    warned = false;
  function report() {
    if (!warned && !stopping)
      logger.warn("Auction queue unavailable. MongoDB recovery remains active");
    warned = true;
  }
  connection.on("error", report);
  let queue, worker;
  async function schedule(auction) {
    if (
      stopping ||
      !queue ||
      connection.status !== "ready" ||
      !auction ||
      !["SCHEDULED", "LIVE"].includes(auction.status)
    )
      return;
    const start = auction.status === "SCHEDULED";
    const time = (start ? auction.startTime : auction.endTime).getTime();
    const action = start ? "start" : "close";
    const jobId = action + "-" + auction.id + "-" + time;
    await queue.add(
      action,
      { id: auction.id },
      { jobId, delay: Math.max(0, time - Date.now()) },
    );
  }
  async function rebuild() {
    warned = false;
    for await (const auction of Auction.find({
      status: { $in: ["SCHEDULED", "LIVE"] },
    })
      .select("status startTime endTime")
      .cursor()) {
      if (stopping) return;
      await schedule(auction);
    }
  }
  // Don't start BullMQ's blocking consumer until Redis accepts connections.
  connection.on("ready", () => {
    if (stopping) return;
    if (!worker) {
      queue = new Queue(name, {
        connection,
        defaultJobOptions: {
          attempts: 5,
          backoff: { type: "exponential", delay: 1000 },
          removeOnComplete: 100,
          removeOnFail: 200,
        },
      });
      queue.on("error", report);

      worker = new Worker(
        name,
        async (job) => {
          const auction = await advance(job.data.id);
          await schedule(auction);
        },
        { connection, concurrency: 4 },
      );
      worker.on("error", report);
      worker.on("failed", (job, error) => {
        metrics.failures.inc({ worker: "auction" });
        if (job?.name === "close") metrics.finalizations.inc();
        logger.warn({ jobId: job?.id, errorType: error.name }, "Auction job failed");
      });
    }
    rebuild().catch(report);
  });
  let recovery;
  function scan() {
    if (!recovery && !stopping)
      recovery = recover()
        .catch(report)
        .finally(() => {
          recovery = null;
        });
  }
  const { events } = require("../services/auctionEvents");
  const reschedule = auction => schedule(auction).catch(report);
  events.on("extended", reschedule);
  scan();
  const timer = setInterval(scan, options.recoveryMs || 5000);
  return {
    schedule: (auction) => schedule(auction).catch(report),
    get queue() {
      return queue;
    },
    async waitUntilReady() {
      if (!worker) await require("node:events").once(connection, "ready");
      await worker.waitUntilReady();
    },
    async close() {
      stopping = true;
      events.off("extended", reschedule);
      clearInterval(timer);
      await recovery;
      try {
        await worker?.close(connection.status !== "ready");
        await queue?.close();
      } finally {
        connection.disconnect();
      }
    },
  };
}
module.exports = { startWorker, recover };

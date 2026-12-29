const Auction = require("../models/Auction");
const Bid = require("../models/Bid");
const { accepted } = require("../services/bidService");
const redis = require("../config/redis");
const logger = require("../config/logger");
const { events } = require("../services/auctionEvents");

// Each committed bid doubles as its own pending delivery record.
// A crash after emit can repeat an event, so clients compare versions.
function start(io) {
  let running;
  let stopped = false;
  function available() {
    return !stopped && (!redis.clustered || redis.ready());
  }
  function unclaimed(field) {
    return { $or: [{ [field]: null }, { [field]: { $lte: new Date() } }] };
  }
  async function claim(Model, row, pending, field) {
    const expires = new Date(Date.now() + 5000);
    const result = await Model.updateOne({ _id: row._id, [pending]: true, ...unclaimed(field) },
      { $set: { [field]: expires } }, { timestamps: false });
    return result.modifiedCount ? { _id: row._id, [field]: expires } : null;
  }
  async function deliver() {
    if (!available()) return;
    const rows = await Bid.find({ pending: true, ...unclaimed("deliveryClaimUntil") }).sort({ _id: 1 }).limit(100);
    for (const bid of rows) {
      if (!available()) return;
      const owned = await claim(Bid, bid, "pending", "deliveryClaimUntil");
      if (!owned) continue;
      if (!available()) return;
      const data = accepted(bid);
      io.to("auction:" + bid.auctionId).emit("bid:accepted", data);
      if (bid.extended) io.to("auction:" + bid.auctionId).emit("auction:extended", data);
      if (bid.proxy) io.to("user:" + bid.bidderId).emit("proxy:updated", data);
      const winner = bid.leaderId ?? bid.bidderId;
      const loser = winner.equals(bid.bidderId) ? bid.previousLeader : bid.bidderId;
      if (loser && !loser.equals(winner)) io.to("user:" + loser).emit("bid:outbid", data);
      if (available()) await Bid.updateOne(owned, {
        $set: { pending: false }, $unset: { deliveryClaimUntil: 1 },
      });
    }
    const results = await Auction.find({ resultPending: true, ...unclaimed("resultClaimUntil") }).limit(50);
    for (const auction of results) {
      if (!available()) return;
      const owned = await claim(Auction, auction, "resultPending", "resultClaimUntil");
      if (!owned) continue;
      const result = {
        auctionId: auction.id, version: auction.__v, outcome: auction.outcome,
        winningPrice: auction.winningPrice, endedAt: auction.endedAt,
      };
      const participants = await Bid.distinct("bidderId", { auctionId: auction.id });
      if (!available()) return;
      const rooms = participants.map(id => "user:" + id);
      rooms.push("auction:" + auction.id, "user:" + auction.sellerId);
      if (auction.winnerId) {
        const winner = "user:" + auction.winnerId;
        rooms.push(winner);
        io.to(winner).emit("auction:won", result);
      }
      io.to(rooms).emit("auction:ended", result);
      if (available()) await Auction.updateOne(owned, { $unset: { resultPending: 1, resultClaimUntil: 1 } },
        { timestamps: false });
    }
  }
  function flush() {
    if (running || stopped) return;
    running = deliver()
      .catch(error => logger.warn({ errorType: error.name }, "Pending auction events will be retried"))
      .finally(() => { running = null; });
  }
  events.on("bidReady", flush);
  events.on("status", flush);
  const timer = setInterval(flush, 1000);
  flush();
  return async function stop() {
    stopped = true;
    clearInterval(timer);
    events.off("bidReady", flush);
    events.off("status", flush);
    await running;
  };
}

module.exports = start;

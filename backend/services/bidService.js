const mongoose = require("mongoose");
const { z } = require("zod");
const Auction = require("../models/Auction");
const Bid = require("../models/Bid");
const { notify, watchers } = require("./notifications");
const redis = require("../config/redis");
const metrics = require("../config/metrics");
const { events } = require("./auctionEvents");

const ProxyBid = require("../models/ProxyBid");
const User = require("../models/User");
const calculate = require("./proxyPricing");
const input = z.strictObject({
  amount: z.number().int().positive().max(1000000000000),
  clientRequestId: z.uuid().toLowerCase(),
});

const proxyInput = z.strictObject({
  maximum: input.shape.amount,
  clientRequestId: input.shape.clientRequestId,
});

// HTTP and Socket.IO share the same account limit, including across tabs.
const attempts = new Map();
function allowed(id) {
  if (!attempts.has(id)) {
    attempts.set(id, 0);
    setTimeout(() => attempts.delete(id), 10000).unref();
  }
  attempts.set(id, attempts.get(id) + 1);
  return attempts.get(id) <= 20;
}

function state(auction) {
  return {
    version: auction.__v,
    totalBids: auction.totalBids,
    currentPrice: auction.currentPrice ?? auction.startingPrice,
    minimumBid: auction.totalBids
      ? auction.currentPrice + auction.minimumIncrement
      : auction.startingPrice,
  };
}

function publicBid(bid) {
  return {
    id: bid.id,
    auctionId: String(bid.auctionId),
    amount: bid.amount,
    bidderName: bid.bidderName || "Bidder",
    sequenceNumber: bid.sequenceNumber,
    version: bid.version,
    createdAt: bid.createdAt,
  };
}

function accepted(bid) {
  return {
    bid: publicBid(bid),
    currentPrice: bid.amount,
    totalBids: bid.sequenceNumber,
    version: bid.version,
    endTime: bid.endTime,
    serverTime: bid.createdAt,
    extended: Boolean(bid.extended),
  };
}

function reject(status, code, error, details = {}) {
  return { status, body: { code, error, ...details } };
}

function replay(bid, amount, proxy) {
  if ((bid.submitted ?? bid.amount) !== amount || Boolean(bid.proxy) !== proxy)
    return reject(409, "IDEMPOTENCY_CONFLICT", "Use a new request ID for a different amount.");
  return { status: 200, body: accepted(bid) };
}

async function record(session, key, amount, proxy) {
  const prior = await Bid.findOne(key).select("+submitted").session(session);
  if (prior) return replay(prior, amount, proxy);

  const auction = await Auction.findById(key.auctionId).session(session);
  if (!auction) return reject(404, "AUCTION_NOT_FOUND", "Auction unavailable.");
  if (auction.sellerId.equals(key.bidderId))
    return reject(403, "OWN_AUCTION", "You cannot bid on your own auction.");
  if (auction.status === "ENDED")
    return reject(409, "AUCTION_ENDED", "Auction ended.");
  if (auction.status !== "LIVE")
    return reject(409, "AUCTION_NOT_LIVE", "Auction is not live.");

  const prices = state(auction);
  const sameLeader = auction.highestBidderId?.equals(key.bidderId);
  const leader = auction.highestBidderId && await ProxyBid.findOne({
    auctionId: auction._id, bidderId: auction.highestBidderId,
  }).select("+maximum").session(session);
  const previous = proxy && !sameLeader
    ? await ProxyBid.findOne({ auctionId: auction._id, bidderId: key.bidderId })
        .select("+maximum").session(session)
    : leader;
  if (proxy && previous && amount <= previous.maximum)
    return reject(409, "LIMIT_NOT_INCREASED", "A committed maximum can only increase.");
  const raising = proxy && sameLeader && leader && amount > leader.maximum &&
    amount > prices.currentPrice;
  if (!raising && amount < prices.minimumBid)
    return reject(409, "BID_TOO_LOW", "Increase your bid.", prices);

  // A version match keeps the minimum we checked valid. MongoDB checks
  // the time at the write, even if the request waited for another bidder.
  let leaderMaximum = leader?.maximum;
  if (leader && !sameLeader) {
    const eligible = await User.exists({
      _id: leader.bidderId, suspended: false, emailVerified: true,
      role: { $in: ["buyer", "seller"] },
    }).session(session);
    if (!eligible) leaderMaximum = undefined;
  }
  const { winner, price } = calculate(auction, key.bidderId, amount, proxy, leaderMaximum);
  const rules = auction.antiSniping;
  const deadline = rules.enabled ? {
    $cond: [
      { $lte: [{ $subtract: ["$endTime", "$$NOW"] }, rules.windowSeconds * 1000] },
      { $add: ["$endTime", rules.extensionSeconds * 1000] },
      "$endTime",
    ],
  } : "$endTime";
  // A pipeline uses the same database clock for acceptance and extension.
  const updated = await Auction.collection.findOneAndUpdate(
    {
      _id: auction._id, __v: auction.__v, status: "LIVE",
      $expr: { $and: [
        { $lte: ["$startTime", "$$NOW"] },
        { $gt: ["$endTime", "$$NOW"] },
      ] },
    },
    [{ $set: {
      currentPrice: price,
      highestBidderId: new mongoose.Types.ObjectId(winner),
      totalBids: { $add: ["$totalBids", 1] },
      __v: { $add: ["$__v", 1] },
      lastBidAt: "$$NOW", updatedAt: "$$NOW", endTime: deadline,
    } }],
    { session, returnDocument: "after" },
  );
  if (!updated) {
    if (auction.startTime > new Date())
      return reject(409, "AUCTION_NOT_LIVE", "Auction has not started.");
    return reject(409, "AUCTION_ENDED", "Auction ended.");
  }

  if (proxy) {
    await ProxyBid.updateOne(
      { auctionId: auction._id, bidderId: key.bidderId },
      { $set: { maximum: amount, version: updated.__v } },
      { upsert: true, session },
    );
  }
  const bidder = await User.findById(winner).select("name").session(session);
  const bid = new Bid({
    ...key, bidderName: bidder?.name || "Bidder", amount: price, submitted: amount, proxy, leaderId: winner,
    extended: updated.endTime > auction.endTime,
    previousLeader: auction.highestBidderId,
    sequenceNumber: updated.totalBids, version: updated.__v,
    createdAt: updated.lastBidAt, endTime: updated.endTime,
  });
  await bid.save({ session });
  const outbid = [auction.highestBidderId, key.bidderId].filter(id => id && String(id) !== String(winner));
  await notify(outbid, "OUTBID", auction.id, bid.id, session);
  if (bid.extended) {
    const subscribed = await watchers(auction.id, session);
    await notify([...subscribed, ...outbid, winner], "AUCTION_EXTENDED", auction.id, bid.id, session);
  }
  return { status: 201, body: accepted(bid) };
}

async function submit(user, auctionId, data, proxy = false) {
  if (!user || user.role === "admin" || user.suspended || !user.emailVerified)
    return reject(403, "ACCOUNT_RESTRICTED", "This account cannot bid.");
  let permitted;
  try {
    permitted = redis.clustered ? (await redis.hit("bid:" + user.id, 10000))[0] <= 20 : allowed(user.id);
  } catch {
    return reject(503, "BID_LIMIT_UNAVAILABLE", "Retry with the same request ID.");
  }
  if (!permitted) return reject(429, "RATE_LIMITED", "Try again in ten seconds.");
  const parsed = (proxy ? proxyInput : input).safeParse(data);
  if (!parsed.success) {
    const invalidAmount = parsed.error.issues.some(issue => issue.path[0] === (proxy ? "maximum" : "amount"));
    return invalidAmount
      ? reject(422, "INVALID_AMOUNT", "Use positive whole paise up to 1000000000000.")
      : reject(422, "INVALID_REQUEST", "Check the bid fields and UUID clientRequestId.");
  }
  const { clientRequestId } = parsed.data;
  const amount = proxy ? parsed.data.maximum : parsed.data.amount;
  const key = { auctionId, bidderId: user.id, clientRequestId };
  let tries = 0;
  const conflict = reject(409, "BID_CONFLICT", "Retry with the same request ID.");
  try {
    const result = await mongoose.connection.transaction(async session => {
      if (++tries > 8) return conflict;
      return record(session, key, amount, proxy);
    }, { timeoutMS: 5000, writeConcern: { w: "majority" } });
    if (result.status === 201) {
      events.emit("bidReady");
      if (result.body.extended) events.emit("extended", {
        id: result.body.bid.auctionId, status: "LIVE", endTime: result.body.endTime,
      });
    }
    return result;
  } catch (error) {
    if (error.code !== 11000 && error.name !== "MongoOperationTimeoutError" &&
        !error.hasErrorLabel?.("UnknownTransactionCommitResult")) throw error;
    const prior = await Bid.findOne(key).select("+submitted");
    return prior ? replay(prior, amount, proxy) : conflict;
  }
}

async function place(...args) {
  const end = metrics.bids.startTimer();
  let outcome = "error";
  try {
    const result = await submit(...args);
    outcome = result.status === 201 ? "accepted" : result.status === 200 ? "replayed" : "rejected";
    return result;
  } finally {
    metrics.bidCount.inc({ outcome });
    end({ outcome });
  }
}

module.exports = { place, state, publicBid, accepted };

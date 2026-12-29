const mongoose = require("mongoose");
const Auction = require("../models/Auction");
const Product = require("../models/Product");
const inventory = require("./inventoryService");
const { visible } = require("./catalog");
const { conflict } = inventory;
const { notify, watchers } = require("./notifications");
const Bid = require("../models/Bid");
const { publish } = require("./auctionEvents");

const transitions = {
  DRAFT: ["SCHEDULED", "LIVE", "CANCELLED"],
  SCHEDULED: ["LIVE", "CANCELLED"],
  LIVE: ["ENDED", "CANCELLED"],
  ENDED: [],
  CANCELLED: [],
};

function fail(status, message) {
  const error = new Error(message);
  error.auctionStatus = status;
  throw error;
}

function move(auction, status, actor, reason) {
  if (!transitions[auction.status].includes(status))
    conflict("Invalid auction transition.");
  auction.status = status;
  const at = new Date();
  auction.history.push({ status, at, actor, reason });
  if (status === "ENDED" || status === "CANCELLED") auction.endedAt = at;
}

function checkPrices(auction) {
  if (
    auction.reservePrice != null &&
    auction.reservePrice < auction.startingPrice
  )
    fail(422, "Reserve cannot be below the starting price.");
  if (
    auction.buyNowPrice != null &&
    auction.buyNowPrice < (auction.reservePrice ?? auction.startingPrice)
  )
    fail(422, "Buy now must meet the starting and reserve prices.");
}

async function validProduct(auction, session) {
  const product = await Product.findById(auction.productId).session(session);
  if (!product || !product.seller.equals(auction.sellerId))
    fail(404, "Product unavailable.");
  if (!(await visible(product, session)) || !product.images.length)
    conflict("Use an active published product with photos.");
  auction.thumbnailId ??= product.images[0]._id;
  if (!product.images.id(auction.thumbnailId))
    fail(422, "Choose a photo belonging to the product.");
  return product;
}

async function create(user, data) {
  const auction = new Auction({
    ...data,
    sellerId: user.id,
    history: [{ status: "DRAFT", at: new Date(), actor: user.id }],
  });
  checkPrices(auction);
  await validProduct(auction, null);
  return auction.save();
}

async function edit(user, id, data) {
  const auction = await Auction.findOne({ _id: id, sellerId: user.id });
  if (!auction) fail(404, "Auction unavailable.");
  if (auction.status !== "DRAFT") conflict("Only drafts can be edited.");
  auction.set(data);
  checkPrices(auction);
  await validProduct(auction, null);
  return auction.save();
}

async function release(auction, sold, session) {
  await inventory.finish(auction.productId, auction.id, sold, session);
}

async function cancel(auction, actor, reason, session) {
  if (["SCHEDULED", "LIVE"].includes(auction.status))
    await release(auction, false, session);
  move(auction, "CANCELLED", actor, reason);
}

async function activate(auction, session, actor) {
  const product = await Product.findById(auction.productId).session(session);
  if (!(await visible(product, session))) {
    await cancel(auction, null, "Product or seller unavailable", session);
    return;
  }
  move(auction, "LIVE", actor);
}

// Inventory, the result and the winning order commit or roll back together.
async function finish(auction, session) {
  auction.resultPending = true;
  const bidders = await Bid.distinct("bidderId", { auctionId: auction.id }).session(session);
  await notify(bidders.filter(id => !id.equals(auction.winnerId)), "AUCTION_LOST", auction.id, auction.id, session);
  await notify([auction.winnerId], "AUCTION_WON", auction.id, auction.id, session);
  const sold = auction.outcome === "PAYMENT_PENDING";
  await release(auction, sold, session);
  if (sold) {
    const Order = require("../models/Order");
    const order = await new Order({
      auctionId: auction.id, productId: auction.productId,
      sellerId: auction.sellerId, buyerId: auction.winnerId,
      quantity: auction.quantity, price: auction.winningPrice,
      shippingCharges: auction.shippingCharges, currency: auction.currency,
      paymentDeadline: new Date(Date.now() + require("./paymentPolicy").paymentWindowMs()),
    }).save({ session });
    await notify([order.buyerId], "PAYMENT_PENDING", order.id, order.id, session);
  }
}

// Called by delayed jobs and recovery. Read the current deadline inside the
// transaction so an old job cannot close an extended or cancelled auction.
async function advance(id) {
  let changed = false;
  const result = await mongoose.connection.transaction(async (session) => {
    changed = false;
    const auction = await Auction.findById(id).session(session);
    if (!auction) return null;
    const [clock] = await Auction.aggregate([
      { $match: { _id: auction._id } }, { $project: { now: "$$NOW" } },
    ]).session(session);
    const now = clock.now;
    if (auction.status === "SCHEDULED" && auction.startTime <= now) {
      await activate(auction, session);
      if (auction.status === "LIVE")
        await notify(await watchers(id, session), "AUCTION_STARTED", id, id, session);
    }
    if (auction.status === "LIVE" && auction.endTime <= now) {
      const sold = auction.totalBids > 0 &&
        auction.currentPrice >= (auction.reservePrice ?? auction.startingPrice);
      move(auction, "ENDED");
      auction.outcome = sold ? "PAYMENT_PENDING" : "UNSOLD";
      if (sold) {
        auction.winnerId = auction.highestBidderId;
        auction.winningPrice = auction.currentPrice;
      }
      auction.$where = { $expr: { $lte: ["$endTime", "$$NOW"] } };
      await finish(auction, session);
    }
    changed = auction.isModified();
    if (changed) await auction.save();
    return auction;
  });
  if (changed) publish(result);
  return result;
}

async function change(user, id, action, body = {}) {
  const result = await mongoose.connection.transaction(async (session) => {
    const auction = await Auction.findById(id).session(session);
    if (!auction) fail(404, "Auction unavailable.");
    const owner = auction.sellerId.equals(user.id);
    const admin = user.role === "admin";
    const now = new Date();
    if (action === "buy-now") {
      if (owner || admin) fail(403, "Only another buyer can purchase.");
      if (
        auction.status !== "LIVE" ||
        !auction.buyNowPrice ||
        auction.totalBids ||
        auction.startTime > now ||
        auction.endTime <= now
      )
        conflict("Instant purchase unavailable.");
      await validProduct(auction, session);
      move(auction, "ENDED", user.id);
      auction.outcome = "PAYMENT_PENDING";
      auction.winnerId = user.id;
      auction.winningPrice = auction.buyNowPrice;
      auction.currentPrice = auction.buyNowPrice;
      await finish(auction, session);
      // Check the deadline again at write time, after the inventory work.
      auction.$where = {
        status: "LIVE",
        totalBids: 0,
        $expr: { $gt: ["$endTime", "$$NOW"] },
      };
    } else if (action === "cancel") {
      if (!owner && !admin)
        fail(403, "Only the seller or an administrator can cancel.");
      if (admin && !body.reason)
        fail(422, "Provide an administrative cancellation reason.");
      if (auction.status === "LIVE" && !admin)
        fail(403, "Only an administrator can cancel a live auction.");
      if (auction.endTime && auction.endTime <= now)
        conflict("The auction deadline has passed.");
      if (auction.status === "SCHEDULED" && !admin && auction.startTime <= now)
        conflict("Auction is due to start.");
      if (auction.status === "SCHEDULED" || auction.status === "LIVE")
        auction.$where = {
          $expr: { $gt: [admin ? "$endTime" : "$startTime", "$$NOW"] },
        };
      await cancel(auction, user.id, body.reason, session);
    } else {
      if (!owner || user.role !== "seller")
        fail(403, "Only the owning seller can start or schedule.");
      if (auction.status === "SCHEDULED" && action === "start") {
        if (auction.startTime > now || auction.endTime <= now)
          conflict("Outside the scheduled start window.");
        await activate(auction, session, user.id);
      } else {
        if (auction.status !== "DRAFT")
          conflict("Only a draft can be scheduled or started.");
        if (action === "schedule") {
          auction.startTime = body.startTime || auction.startTime;
          if (!auction.startTime || auction.startTime <= now)
            fail(422, "Schedule a future start time with a time zone.");
        } else auction.startTime = now;
        auction.endTime = new Date(
          auction.startTime.getTime() + auction.durationSeconds * 1000,
        );
        await validProduct(auction, session);
        await inventory.reserve(
          auction.productId,
          auction.id,
          auction.quantity,
          session,
        );
        move(auction, action === "schedule" ? "SCHEDULED" : "LIVE", user.id);
      }
    }
    if (action === "start" && auction.status === "LIVE")
      await notify(await watchers(id, session), "AUCTION_STARTED", id, id, session);
    await auction.save();
    return auction;
  });
  publish(result);
  return result;
}
module.exports = { create, edit, change, advance, fail };

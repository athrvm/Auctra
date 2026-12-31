const mongoose = require("mongoose");
const router = require("express").Router();
const requireLogin = require("../middleware/requireLogin");
const requireRole = require("../middleware/requireRole");
const Auction = require("../models/Auction");
const Bid = require("../models/Bid");
const Order = require("../models/Order");
const Product = require("../models/Product");
const Watchlist = require("../models/Watchlist");
const Payment = require("../models/Payment");
const User = require("../models/User");
const Review = require("../models/Review");
const Dispute = require("../models/Dispute");
const ListingReport = require("../models/ListingReport");
const Notification = require("../models/Notification");

const recent = 10;
const paid = ["PAID", "SHIPPED", "DELIVERED"];
const auctionView = "title status currentPrice startingPrice startTime endTime thumbnailId";
const orderView = "auctionId productId status price shippingCharges currency paymentDeadline shipment createdAt";
router.use(requireLogin, (req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

function activities(userId) {
  return Notification.find({ userId }).sort({ createdAt: -1, _id: -1 }).limit(recent)
    .select("type referenceId createdAt");
}
function orderStats(filter) {
  return Order.aggregate([
    { $match: { ...filter, status: { $in: paid } } },
    { $group: { _id: "$currency", orders: { $sum: 1 }, units: { $sum: "$quantity" },
      value: { $sum: "$price" }, total: { $sum: { $add: ["$price", "$shippingCharges"] } },
      averageSellingPrice: { $avg: "$price" } } },
    { $sort: { _id: 1 } },
  ]);
}

async function labelOrders(orders) {
  const auctions = await Auction.find({ _id: { $in: orders.map(order => order.auctionId) } }).select("title").lean();
  const titles = new Map(auctions.map(auction => [String(auction._id), auction.title]));
  return orders.map(order => ({ ...order, title: titles.get(String(order.auctionId)) }));
}

router.get("/buyer", requireRole("buyer", "seller"), async (req, res) => {
  const buyerId = req.user._id;
  const participated = await Bid.aggregate([
    { $match: { bidderId: buyerId } },
    { $group: { _id: "$auctionId", lastBidAt: { $max: "$createdAt" } } },
    { $lookup: { from: Auction.collection.name, localField: "_id", foreignField: "_id", as: "auction" } },
    { $unwind: "$auction" },
    { $match: { "auction.status": { $in: ["LIVE", "ENDED"] } } },
    { $facet: {
      lost: [{ $match: { "auction.status": "ENDED", "auction.winnerId": { $ne: buyerId } } }, { $count: "total" }],
      active: [{ $match: { "auction.status": "LIVE", "auction.endTime": { $gt: new Date() } } },
        { $sort: { lastBidAt: -1, _id: -1 } }, { $limit: recent },
        { $project: { title: "$auction.title", endTime: "$auction.endTime", amount: "$auction.currentPrice",
          leading: { $eq: ["$auction.highestBidderId", buyerId] } } }],
    } },
  ]);
  const [won, leadingCount, spending, pendingPayments, purchaseHistory, watchlist, recommended, activity] = await Promise.all([
    Auction.countDocuments({ winnerId: buyerId, status: "ENDED" }),
    Auction.countDocuments({ highestBidderId: buyerId, status: "LIVE", endTime: { $gt: new Date() } }),
    orderStats({ buyerId }),
    Order.countDocuments({ buyerId, status: "PAYMENT_PENDING", paymentDeadline: { $gt: new Date() } }),
    Order.find({ buyerId }).select(orderView).sort({ createdAt: -1, _id: -1 }).limit(recent).lean(),
    Watchlist.find({ userId: buyerId }).select("auctionId").sort({ createdAt: -1, _id: -1 }).limit(recent)
      .populate({ path: "auctionId", select: auctionView, match: { status: { $in: ["SCHEDULED", "LIVE", "ENDED"] } } }),
    Auction.find({ visibility: "public", status: "SCHEDULED", startTime: { $gt: new Date() },
      sellerId: { $ne: buyerId } }).select(auctionView).sort({ startTime: 1, _id: 1 }).limit(recent),
    activities(buyerId),
  ]);
  const pendingOrders = await Order.find({ buyerId, status: "PAYMENT_PENDING", paymentDeadline: { $gt: new Date() } })
    .select(orderView).sort({ paymentDeadline: 1, _id: 1 }).limit(recent).lean();
  const [purchases, paymentsDue] = await Promise.all([labelOrders(purchaseHistory), labelOrders(pendingOrders)]);
  res.json({ won, lost: participated[0]?.lost[0]?.total ?? 0, leadingCount, spending, pendingPayments,
    activeBids: participated[0]?.active ?? [], purchaseHistory: purchases, paymentsDue,
    watchlist: watchlist.map(row => row.auctionId).filter(Boolean), recommended, activity });
});

router.get("/seller", requireRole("seller"), async (req, res) => {
  const sellerId = req.user._id;
  const now = new Date();
  const [statuses, sales, pendingShipments, unsoldProducts, revenueTrend, products, ratings, activity, orders] = await Promise.all([
    Auction.aggregate([{ $match: { sellerId } }, { $group: { _id: "$status", count: { $sum: 1 },
      bids: { $sum: "$totalBids" }, peakViewers: { $max: "$peakViewers" },
      stillLive: { $sum: { $cond: [{ $gt: ["$endTime", now] }, 1, 0] } },
      stillUpcoming: { $sum: { $cond: [{ $gt: ["$startTime", now] }, 1, 0] } },
      sold: { $sum: { $cond: [{ $ne: [{ $ifNull: ["$winnerId", null] }, null] }, 1, 0] } } } }]),
    orderStats({ sellerId }),
    Order.countDocuments({ sellerId, status: "PAID" }),
    Product.countDocuments({ seller: sellerId, status: { $ne: "archived" }, $expr: { $lt: ["$sold", "$quantity"] } }),
    Order.aggregate([
      { $match: { sellerId, status: { $in: paid }, paidAt: { $gte: new Date(Date.now() - 365 * 86400000) } } },
      { $group: { _id: { month: { $dateToString: { date: "$paidAt", format: "%Y-%m" } },
        currency: "$currency" }, revenue: { $sum: "$price" } } },
      { $sort: { "_id.month": 1, "_id.currency": 1 } },
    ]),
    Order.aggregate([
      { $match: { sellerId, status: { $in: paid } } },
      { $group: { _id: { productId: "$productId", currency: "$currency" },
        units: { $sum: "$quantity" }, revenue: { $sum: "$price" } } },
      { $sort: { revenue: -1, "_id.productId": 1 } }, { $limit: recent },
    ]),
    Review.aggregate([{ $match: { sellerId } }, { $group: { _id: null, average: { $avg: "$rating" }, total: { $sum: 1 } } }]),
    activities(sellerId),
    Order.find({ sellerId, status: "PAID" }).select(orderView).sort({ paidAt: 1, _id: 1 }).limit(recent).lean(),
  ]);
  const [stock, shipmentsDue] = await Promise.all([
    Product.find({ seller: sellerId, _id: { $in: products.map(product => product._id.productId) } }).select("title").lean(),
    labelOrders(orders),
  ]);
  const titles = new Map(stock.map(product => [String(product._id), product.title]));
  const stats = Object.fromEntries(statuses.map(row => [row._id, row]));
  res.json({ sales, unsoldProducts, pendingShipments, revenueTrend, shipmentsDue, activity,
    products: products.map(product => ({ ...product, title: titles.get(String(product._id.productId)) })),
    ratings: { average: ratings[0]?.average ?? null, total: ratings[0]?.total ?? 0 },
    activeAuctions: stats.LIVE?.stillLive ?? 0, upcomingAuctions: stats.SCHEDULED?.stillUpcoming ?? 0,
    completedAuctions: stats.ENDED?.count ?? 0,
    auctionSuccessRate: stats.ENDED?.count ? stats.ENDED.sold / stats.ENDED.count : null,
    totalBids: statuses.reduce((total, row) => total + row.bids, 0),
    peakViewers: Math.max(0, ...statuses.map(row => row.peakViewers ?? 0)),
  });
});

router.get("/admin", requireRole("admin"), async (req, res) => {
  const [users, activeSellers, liveAuctions, completedAuctions, transactions, reports, suspendedAccounts,
    paymentFailures, openDisputes, pendingApplications, openReports, activity, database] = await Promise.all([
    User.countDocuments(), User.countDocuments({ role: "seller", suspended: false, emailVerified: true }),
    Auction.countDocuments({ status: "LIVE", endTime: { $gt: new Date() } }),
    Auction.countDocuments({ status: "ENDED" }), orderStats({}),
    ListingReport.aggregate([{ $group: { _id: "$productId" } }, { $count: "total" }]), User.countDocuments({ suspended: true }),
    Payment.countDocuments({ status: "FAILED" }), Dispute.countDocuments({ status: "OPEN" }),
    User.countDocuments({ "application.status": "pending", suspended: false }),
    ListingReport.countDocuments({ status: { $in: ["OPEN", null] } }),
    Notification.find().sort({ createdAt: -1, _id: -1 }).limit(recent).select("type referenceId createdAt"),
    mongoose.connection.db.admin().ping({ timeoutMS: 2000 }).then(() => "connected", () => "unavailable"),
  ]);
  res.json({ users, activeSellers, liveAuctions, completedAuctions, transactions, reportedListings: reports[0]?.total ?? 0,
    suspendedAccounts, paymentFailures, openDisputes, pendingApplications, openReports, activity, health: { database,
      notificationQueue: req.app.locals.notificationWorker?.ready?.() ? "connected" : "unavailable" },
    concurrentConnections: req.app.locals.realtime?.engine.clientsCount ?? 0,
  });
});
module.exports = router;

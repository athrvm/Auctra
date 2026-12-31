const Auction = require("../models/Auction");
const Bid = require("../models/Bid");
const bids = require("../services/bidService");
const { pagination } = require("../middleware/auctionInput");

async function place(req, res) {
  const result = await bids.place(req.user, req.params.auctionId, req.body);
  res.status(result.status).json(result.body);
}

async function setProxy(req, res) {
  const result = await bids.place(req.user, req.params.auctionId, req.body, true);
  res.status(result.status).json(result.body);
}

async function myProxy(req, res) {
  const proxy = await require("../models/ProxyBid").findOne({
    auctionId: req.params.auctionId, bidderId: req.user.id,
  }).select("+maximum");
  res.json({ maximum: proxy?.maximum ?? null });
}

async function history(req, res) {
  const parsed = pagination.safeParse(req.query);
  if (!parsed.success) return res.status(422).json({ error: "Check page and limit." });
  const { page, limit } = parsed.data;
  const auctionId = req.params.auctionId;
  const auction = await Auction.findOne({ _id: auctionId, status: { $ne: "DRAFT" } });
  if (!auction) return res.status(404).json({ error: "Auction unavailable." });
  const rows = await Bid.find({ auctionId, sequenceNumber: { $lte: auction.totalBids } })
    .sort({ sequenceNumber: -1 })
    .skip((page - 1) * limit)
    .limit(limit);
  // Resolve names for bids saved before name snapshots were introduced.
  const missing = rows.filter(row => !row.bidderName);
  const users = await require("../models/User").find({
    _id: { $in: missing.map(row => row.leaderId ?? row.bidderId) },
  }).select("name").lean();
  const names = new Map(users.map(user => [String(user._id), user.name]));
  res.json({ page, limit, ...bids.state(auction), bids: rows.map(row => ({
    ...bids.publicBid(row),
    bidderName: row.bidderName || names.get(String(row.leaderId ?? row.bidderId)) || "Bidder",
  })) });
}

module.exports = { place, history, setProxy, myProxy };

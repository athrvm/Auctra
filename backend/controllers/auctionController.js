const { Types } = require("mongoose");
const Auction = require("../models/Auction");
const Product = require("../models/Product");
const Watchlist = require("../models/Watchlist");
const service = require("../services/auctionService");
const { discovery, pagination } = require("../middleware/auctionInput");
const { conflict } = require("../services/inventoryService");

function present(auction, user, now) {
  const data = auction.toObject();
  Object.assign(data, require("../services/bidService").state(auction));
  delete data.resultPending;
  delete data.highestBidderId;
  delete data.__v;
  const owner = auction.sellerId.equals(user?.id);
  const admin = user?.role === "admin";
  if (!owner && !admin) delete data.reservePrice;
  if (!owner && !admin && !auction.winnerId?.equals(user?.id))
    delete data.winnerId;
  if (!owner && !admin)
    data.history = data.history.map(({ status, at }) => ({ status, at }));
  data.thumbnailUrl =
    "/api/v1/products/" +
    auction.productId +
    "/images/" +
    auction.thumbnailId +
    "/thumbnail";
  const deadline =
    auction.status === "LIVE"
      ? auction.endTime
      : auction.status === "SCHEDULED"
        ? auction.startTime
        : null;
  data.remainingMs = deadline ? Math.max(0, deadline - now) : 0;
  data.canBuyNow = Boolean(
    auction.status === "LIVE" &&
    auction.endTime > now &&
    auction.startTime <= now &&
    auction.buyNowPrice &&
    !auction.totalBids &&
    !owner &&
    !admin,
  );
  return data;
}
function send(req, res, auction, status = 200) {
  const serverTime = new Date();
  res
    .status(status)
    .json({ serverTime, auction: present(auction, req.user, serverTime) });
}
async function create(req, res) {
  send(req, res, await service.create(req.user, req.body), 201);
}
async function edit(req, res) {
  send(req, res, await service.edit(req.user, req.params.auctionId, req.body));
}
function change(action) {
  return async (req, res) => {
    const auction = await service.change(
      req.user,
      req.params.auctionId,
      action,
      req.body,
    );
    req.app.locals.auctionWorker?.schedule(auction);
    send(req, res, auction);
  };
}
async function current(id, user) {
  let auction = await Auction.findById(id);
  if (
    !auction ||
    (auction.status === "DRAFT" &&
      !auction.sellerId.equals(user?.id) &&
      user?.role !== "admin")
  )
    service.fail(404, "Auction unavailable.");
  const now = new Date();
  if (
    (auction.status === "SCHEDULED" && auction.startTime <= now) ||
    (auction.status === "LIVE" && auction.endTime <= now)
  ) {
    auction = await service.advance(id);
  }
  return auction;
}
async function detail(req, res) {
  send(req, res, await current(req.params.auctionId, req.user));
}

async function searchAuctions(filter, sort, { q, category, page, limit }) {
  const conditions = [];
  if (category) {
    const id = new Types.ObjectId(category);
    conditions.push({ $or: [{ "product.category": id }, { "product.subcategory": id }] });
  }
  if (q) {
    const pattern = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    conditions.push({
      $or: ["title", "description", "product.title", "product.brand"].map((field) => ({
        [field]: pattern,
      })),
    });
  }
  const [result] = await Auction.aggregate([
    { $match: filter },
    {
      $lookup: {
        from: Product.collection.name,
        localField: "productId",
        foreignField: "_id",
        pipeline: [{ $project: { title: 1, brand: 1, category: 1, subcategory: 1 } }],
        as: "product",
      },
    },
    { $match: { $and: conditions } },
    { $project: { product: 0 } },
    {
      $facet: {
        rows: [{ $sort: sort }, { $skip: (page - 1) * limit }, { $limit: limit }],
        count: [{ $count: "total" }],
      },
    },
  ]);
  return [result.rows.map((row) => Auction.hydrate(row)), result.count[0]?.total ?? 0];
}

function list(mode) {
  return async (req, res) => {
    const isPublic = ["all", "live", "upcoming"].includes(mode);
    const parsed = (isPublic ? discovery : pagination).safeParse(req.query);
    if (!parsed.success)
      service.fail(422, isPublic ? "Check the auction filters, page and limit (1–50)." : "Check page and limit (1–50).");
    const { page, limit, q, category, seller } = parsed.data;
    const now = new Date();
    const live = { status: "LIVE", endTime: { $gt: now } };
    const upcoming = { status: "SCHEDULED", startTime: { $gt: now } };
    let filter = { visibility: "public", $or: [live, upcoming] };
    let sort = { createdAt: -1, _id: -1 };
    if (mode === "live") {
      filter = { visibility: "public", ...live };
      sort = { endTime: 1, _id: 1 };
    }
    if (mode === "upcoming") {
      filter = { visibility: "public", ...upcoming };
      sort = { startTime: 1, _id: 1 };
    }
    if (mode === "mine") filter = { sellerId: req.user.id };
    if (mode === "history") {
      filter = {
        status: { $in: ["ENDED", "CANCELLED"] },
        $or: [{ sellerId: req.user.id }, { winnerId: req.user.id }],
      };
      sort = { endedAt: -1, _id: -1 };
    }
    const watched = mode === "watchlist";
    const Model = watched ? Watchlist : Auction;
    if (watched) filter = { userId: req.user.id };
    if (seller) filter.sellerId = new Types.ObjectId(seller);
    const query = Model.find(filter)
      .sort(sort)
      .skip((page - 1) * limit)
      .limit(limit);
    if (watched) query.populate("auctionId");
    const [rows, total] = q || category
      ? await searchAuctions(filter, sort, parsed.data)
      : await Promise.all([query, Model.countDocuments(filter)]);
    const auctions = watched
      ? rows.map((row) => row.auctionId).filter(Boolean)
      : rows;
    res.json({
      serverTime: now,
      page,
      limit,
      total,
      auctions: auctions.map((a) => present(a, req.user, now)),
    });
  };
}
async function watchStatus(req, res) {
  const membership = await Watchlist.exists({
    userId: req.user.id,
    auctionId: req.params.auctionId,
  });
  res.json({ watched: Boolean(membership) });
}
async function watch(req, res) {
  const auction = await current(req.params.auctionId, req.user);
  if (!["SCHEDULED", "LIVE"].includes(auction.status))
    conflict("Only upcoming or live auctions can be watched.");
  const membership = { userId: req.user.id, auctionId: auction.id };
  await Watchlist.updateOne(
    membership,
    { $setOnInsert: membership },
    { upsert: true },
  );
  res.sendStatus(204);
}
async function unwatch(req, res) {
  await Watchlist.deleteOne({
    userId: req.user.id,
    auctionId: req.params.auctionId,
  });
  res.sendStatus(204);
}
module.exports = { create, edit, change, list, detail, watchStatus, watch, unwatch };

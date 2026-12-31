const mongoose = require("mongoose");
const router = require("express").Router();
const { z } = require("zod");
const requireRole = require("../middleware/requireRole");
const requireLogin = require("../middleware/requireLogin");
const { checkId, validate, text } = require("../middleware/userInput");
const { pagination } = require("../middleware/auctionInput");
const Order = require("../models/Order");
const Product = require("../models/Product");
const User = require("../models/User");
const Review = require("../models/Review");
const Dispute = require("../models/Dispute");
const ListingReport = require("../models/ListingReport");
const { notify } = require("../services/notifications");
const { fail } = require("../services/paymentPolicy");

router.use(["/orders", "/reviews", "/disputes", "/listing-reports"], requireLogin, (req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
router.param("orderId", checkId);
router.param("disputeId", checkId);
router.param("sellerId", checkId);
router.param("productId", checkId);
router.param("reportId", checkId);

async function list(Model, filter, req, res, projection, states) {
  const parsed = (states ? pagination.extend({ status: z.enum(states).optional() }) : pagination).safeParse(req.query);
  if (!parsed.success) fail(422, "Check page and limit.");
  const { page, limit, status } = parsed.data;
  if (status) filter.status = Model === ListingReport && status === "OPEN" ? { $in: ["OPEN", null] } : status;
  const [items, total] = await Promise.all([
    Model.find(filter, projection).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit),
    Model.countDocuments(filter),
  ]);
  res.json({ items, total, page, limit });
}
function parties(user) {
  return user.role === "admin" ? {} : { $or: [{ buyerId: user.id }, { sellerId: user.id }] };
}

router.post("/orders/:orderId/reviews", validate(z.strictObject({
  rating: z.number().int().min(1).max(5), comment: text(1000),
})), async (req, res) => {
  const review = await mongoose.connection.transaction(async session => {
    const order = await Order.findOne({ _id: req.params.orderId, buyerId: req.user.id }).session(session);
    if (!order) fail(404, "Order not found.");
    if (order.status !== "DELIVERED") fail(409, "Only delivered orders can be reviewed.");
    const row = await new Review({ ...req.body, orderId: order.id, buyerId: order.buyerId, sellerId: order.sellerId }).save({ session });
    await notify([order.sellerId], "NEW_REVIEW", row.id, row.id, session);
    return row;
  });
  res.status(201).json({ review });
});
router.get("/reviews/sellers/:sellerId", (req, res) =>
  list(Review, { sellerId: req.params.sellerId }, req, res, "sellerId rating comment createdAt"));

router.post("/orders/:orderId/disputes", validate(z.strictObject({ reason: text(1000) })), async (req, res) => {
  const dispute = await mongoose.connection.transaction(async session => {
    const order = await Order.findOne({ _id: req.params.orderId, buyerId: req.user.id }).session(session);
    if (!order) fail(404, "Order not found.");
    if (!["PAID", "SHIPPED", "DELIVERED"].includes(order.status)) fail(409, "Only paid orders can be disputed.");
    const row = await new Dispute({ ...req.body, orderId: order.id, buyerId: order.buyerId, sellerId: order.sellerId }).save({ session });
    await notify([order.buyerId, order.sellerId], "DISPUTE_UPDATE", row.id, row.id + "-opened", session);
    return row;
  });
  res.status(201).json({ dispute });
});
router.get("/disputes", (req, res) =>
  list(Dispute, parties(req.user), req, res, undefined, ["OPEN", "RESOLVED", "DISMISSED"]));
router.get("/disputes/:disputeId", async (req, res) => {
  const dispute = await Dispute.findOne({ _id: req.params.disputeId, ...parties(req.user) });
  if (!dispute) fail(404, "Dispute not found.");
  res.json({ dispute });
});
router.patch("/disputes/:disputeId", requireRole("admin"), validate(z.strictObject({
  status: z.enum(["RESOLVED", "DISMISSED"]), resolution: text(1000),
})), async (req, res) => {
  const dispute = await mongoose.connection.transaction(async session => {
    const row = await Dispute.findById(req.params.disputeId).session(session);
    if (!row) fail(404, "Dispute not found.");
    if (row.status !== "OPEN") fail(409, "Dispute is already closed.");
    Object.assign(row, req.body, { resolvedBy: req.user.id, resolvedAt: new Date() });
    await row.save({ session });
    await notify([row.buyerId, row.sellerId], "DISPUTE_UPDATE", row.id, row.id + "-closed", session);
    return row;
  });
  res.json({ dispute });
});

router.post("/listing-reports/:productId", validate(z.strictObject({ reason: text(1000) })), async (req, res) => {
  const productId = req.params.productId;
  if (!await Product.exists({ _id: productId, seller: { $ne: req.user.id },
    status: { $in: ["published", "in-auction", "sold"] } })) fail(404, "Listing not found.");
  const report = await ListingReport.create({ productId, reporterId: req.user.id, reason: req.body.reason });
  res.status(201).json({ id: report.id });
});
router.get("/listing-reports", requireRole("admin"), (req, res) =>
  list(ListingReport, {}, req, res, undefined, ["OPEN", "REVIEWED", "DISMISSED"]));
router.get("/listing-reports/:reportId", requireRole("admin"), async (req, res) => {
  const report = await ListingReport.findById(req.params.reportId);
  if (!report) fail(404, "Report not found.");
  const [product, reporter] = await Promise.all([
    Product.findById(report.productId).select("title status seller"),
    User.findById(report.reporterId).select("name"),
  ]);
  res.json({ report, product, reporter });
});
router.patch("/listing-reports/:reportId", requireRole("admin"), validate(z.strictObject({
  status: z.enum(["REVIEWED", "DISMISSED"]),
  resolution: z.string().trim().min(1).max(1000),
})), async (req, res) => {
  const report = await ListingReport.findOneAndUpdate(
    { _id: req.params.reportId, status: { $in: ["OPEN", null] } },
    { ...req.body, reviewedBy: req.user.id, reviewedAt: new Date() },
    { returnDocument: "after" },
  );
  if (!report) {
    if (!(await ListingReport.exists({ _id: req.params.reportId }))) fail(404, "Report not found.");
    fail(409, "This report already has a decision.");
  }
  res.json({ report });
});
module.exports = router;

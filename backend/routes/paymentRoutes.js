const mongoose = require("mongoose");
const { notify } = require("../services/notifications");
const express = require("express");
const { z } = require("zod");
const requireLogin = require("../middleware/requireLogin");
const { validate, checkId, text } = require("../middleware/userInput");
const { pagination } = require("../middleware/auctionInput");
const Order = require("../models/Order");
const Auction = require("../models/Auction");
const Payment = require("../models/Payment");
const payments = require("../services/paymentService");
const { amount, fail } = require("../services/paymentPolicy");

const router = express.Router();
const id = z.string().regex(/^[a-f0-9]{24}$/i);
function privateResponse(req, res, next) {
  res.set("Cache-Control", "no-store");
  next();
}

function orderFilter(user) {
  if (user.role === "admin") return {};
  return { $or: [{ buyerId: user.id }, { sellerId: user.id }] };
}

function present(order, user, title) {
  const data = order.toObject();
  delete data.__v;
  delete data.paidPaymentId;
  delete data.providerOrderId;
  delete data.checkoutId;
  const buyer = order.buyerId.equals(user.id);
  if (!buyer && !order.paidAt)
    delete data.shippingAddress;
  return { ...data, title, amount: amount(order) };
}

async function list(Model, filter, query) {
  const parsed = pagination.safeParse(query);
  if (!parsed.success) fail(422, "Check page and limit.");
  const { page, limit } = parsed.data;
  const [items, total] = await Promise.all([
    Model.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit),
    Model.countDocuments(filter),
  ]);
  return { items, total, page, limit };
}

function authorize(action, user, order) {
  const owner = action === "ship" ? order.sellerId : order.buyerId;
  if (!owner.equals(user.id) || (action === "ship" && user.role !== "seller"))
    fail(403, "You cannot update this order.");
}

router.param("orderId", checkId);
router.use(["/orders", "/payments"], privateResponse, requireLogin);

router.post("/payments/create", validate(z.strictObject({ orderId: id, addressId: id })), async (req, res) => {
  res.json(await payments.checkout(req.user.id, req.body));
});

router.post("/payments/simulate", validate(z.strictObject({
  orderId: id, checkoutId: id, outcome: z.enum(["success", "failure"]),
})), async (req, res) => {
  res.json(await payments.simulate(req.user.id, req.body));
});

router.get("/payments/history", async (req, res) => {
  const { orderId, ...query } = req.query;
  if (orderId !== undefined && !id.safeParse(orderId).success) fail(422, "Invalid order ID.");
  const filter = { buyerId: req.user.id };
  if (orderId) filter.orderId = orderId;
  const result = await list(Payment, filter, query);
  res.json({ ...result, items: result.items.map(payment => ({
    id: payment.id, orderId: payment.orderId, amount: payment.amount, currency: payment.currency,
    status: payment.status, simulated: payment.simulated === true, refundError: Boolean(payment.refundError), createdAt: payment.createdAt,
  })) });
});

router.get("/orders", async (req, res) => {
  const { auctionId, ...query } = req.query;
  if (auctionId !== undefined && !id.safeParse(auctionId).success) fail(422, "Invalid auction ID.");
  const filter = orderFilter(req.user);
  if (auctionId) filter.auctionId = auctionId;
  const result = await list(Order, filter, query);
  const auctions = await Auction.find({ _id: { $in: result.items.map(order => order.auctionId) } }).select("title").lean();
  const titles = new Map(auctions.map(auction => [String(auction._id), auction.title]));
  res.json({ ...result, items: result.items.map(order => present(order, req.user, titles.get(String(order.auctionId)))) });
});

async function findOrder(req) {
  const order = await Order.findOne({ _id: req.params.orderId, ...orderFilter(req.user) });
  if (!order) fail(404, "Order not found.");
  return order;
}

router.get("/orders/:orderId", async (req, res) => {
  const order = await findOrder(req);
  const auction = await Auction.findById(order.auctionId).select("title").lean();
  const checkoutId = order.buyerId.equals(req.user.id) && order.status === "PAYMENT_PENDING" && !order.providerOrderId
    ? order.checkoutId : undefined;
  res.json({ order: present(order, req.user, auction?.title), checkoutId });
});

router.get("/orders/:orderId/invoice", async (req, res) => {
  const order = await findOrder(req);
  if (!["PAID", "SHIPPED", "DELIVERED"].includes(order.status))
    fail(409, "The invoice is available after payment.");
  const address = order.shippingAddress;
  const money = value => order.currency + " " + (value / 100).toFixed(2);
  res.attachment("auctra-" + order.id + ".txt").type("text").send([
    "Auctra test invoice", "Order " + order.id, "Paid " + order.paidAt.toISOString(),
    "Auction " + order.auctionId, "Quantity " + order.quantity,
    "Lot " + money(order.price), "Shipping " + money(order.shippingCharges),
    "Total " + money(amount(order)), "",
    address.recipient, address.street, address.city, address.state, address.postalCode, address.country,
  ].join("\n"));
});

router.post("/orders/:orderId/ship", validate(z.strictObject({
  carrier: text(80), trackingNumber: text(100),
})), async (req, res) => {
  const order = await findOrder(req);
  authorize("ship", req.user, order);
  const updated = await mongoose.connection.transaction(async session => {
    const shipped = await Order.findOneAndUpdate({ _id: order._id, status: "PAID" }, {
      status: "SHIPPED", shipment: { ...req.body, shippedAt: new Date() },
    }, { returnDocument: "after", session });
    if (!shipped) fail(409, "Only paid orders can be shipped.");
    await notify([shipped.buyerId], "ORDER_SHIPPED", shipped.id, shipped.id, session);
    return shipped;
  });
  res.json({ order: present(updated, req.user) });
});

router.post("/orders/:orderId/deliver", async (req, res) => {
  const order = await findOrder(req);
  authorize("deliver", req.user, order);
  const now = new Date();
  const updated = await mongoose.connection.transaction(async session => {
    const delivered = await Order.findOneAndUpdate({ _id: order._id, status: "SHIPPED" }, {
      status: "DELIVERED", deliveredAt: now,
      settlement: { amount: amount(order), currency: order.currency, recordedAt: now, simulated: true },
    }, { returnDocument: "after", session });
    if (!delivered) fail(409, "Only shipped orders can be confirmed delivered.");
    await notify([delivered.sellerId], "ORDER_DELIVERED", delivered.id, delivered.id, session);
    return delivered;
  });
  res.json({ order: present(updated, req.user) });
});

router.post("/orders/:orderId/refund", async (req, res) => {
  if (req.user.role !== "admin") fail(403, "An administrator must authorize the refund.");
  res.status(202).json({ status: await payments.requestRefund(req.params.orderId) });
});

module.exports = router;

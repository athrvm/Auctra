const mongoose = require("mongoose");
const Order = require("../models/Order");
const Payment = require("../models/Payment");
const User = require("../models/User");
const Product = require("../models/Product");
const { notify } = require("./notifications");
const { amount, fail, paymentWindowMs } = require("./paymentPolicy");

async function initialize() {
  const window = paymentWindowMs();
  await Payment.init();
  // Preserve the original start time for orders created before Phase 10.
  await Order.collection.updateMany({ status: "PAYMENT_PENDING", paymentDeadline: null }, [
    { $set: { paymentDeadline: { $add: ["$createdAt", window] } } },
  ]);
}

const open = {
  status: "PAYMENT_PENDING",
  $expr: { $gt: ["$paymentDeadline", "$$NOW"] },
};

function requireSimulation() {
  if (process.env.NODE_ENV === "production") fail(403, "Payment simulation is for development only.");
}

async function checkout(buyerId, { orderId, addressId }) {
  requireSimulation();
  const key = { _id: orderId, buyerId };
  return mongoose.connection.transaction(async session => {
    const order = await Order.findOne(key).session(session);
    if (!order) fail(404, "Order not found.");
    if (order.providerOrderId) fail(409, "This order already has an external checkout.");
    const user = await User.findById(buyerId).select("addresses").session(session);
    const address = user?.addresses.id(addressId);
    if (!address) fail(422, "Choose a saved shipping address.");
    const checkoutId = order.checkoutId || new mongoose.Types.ObjectId();
    const update = { checkoutId };
    if (!order.checkoutId) {
      const { recipient, phone, street, city, state, postalCode, country } = address;
      update.shippingAddress = { recipient, phone, street, city, state, postalCode, country };
    }
    const result = await Order.updateOne({ ...key, ...open }, update, { session });
    if (!result.matchedCount) fail(409, "Order is no longer open for payment.");
    return { simulated: true, orderId, checkoutId, amount: amount(order), currency: order.currency,
      shippingAddress: update.shippingAddress ?? order.shippingAddress,
      paymentDeadline: order.paymentDeadline };
  }, { timeoutMS: 5000 });
}

async function simulate(buyerId, { orderId, checkoutId, outcome }) {
  requireSimulation();
  const success = outcome === "success";
  return mongoose.connection.transaction(async session => {
    const order = await Order.findOne({ _id: orderId, buyerId }).session(session);
    if (!order) fail(404, "Order not found.");
    const previous = await Payment.findOne({ _id: checkoutId, orderId, buyerId, simulated: true }).session(session);
    if (previous) {
      const recordedOutcome = previous.status === "FAILED" ? "failure" : "success";
      if (recordedOutcome !== outcome) fail(409, "This checkout already has a different result.");
      return { simulated: true, orderId, paymentStatus: previous.status };
    }
    const filter = { _id: orderId, buyerId, checkoutId, providerOrderId: null, ...open };
    const paymentId = "sim_" + checkoutId;
    const update = { $unset: { checkoutId: 1 } };
    if (success) update.$set = { status: "PAID", paidPaymentId: paymentId, paidAt: new Date() };
    const result = await Order.updateOne(filter, update, { session });
    if (!result.modifiedCount) fail(409, "Checkout is closed or has expired.");
    const paymentStatus = success ? "CAPTURED" : "FAILED";
    await new Payment({ _id: checkoutId, orderId, buyerId, simulated: true, providerPaymentId: paymentId,
      amount: amount(order), currency: order.currency, status: paymentStatus }).save({ session });
    await notify([buyerId], success ? "PAYMENT_SUCCESSFUL" : "PAYMENT_FAILED", orderId, checkoutId, session);
    if (success) await notify([order.sellerId], "ORDER_READY_TO_SHIP", orderId, checkoutId, session);
    return { simulated: true, orderId, paymentStatus };
  }, { timeoutMS: 5000 });
}

async function releaseStock(order, session) {
  const product = await Product.findById(order.productId).session(session);
  if (!product || product.sold < order.quantity) fail(409, "Order inventory needs review.");
  product.sold -= order.quantity;
  if (product.status === "sold") product.status = product.reserved ? "in-auction" : "published";
  await product.save({ session });
}

async function expire(orderId) {
  await mongoose.connection.transaction(async session => {
    const order = await Order.findOneAndUpdate({
      _id: orderId, status: "PAYMENT_PENDING", $expr: { $lte: ["$paymentDeadline", "$$NOW"] },
    }, { status: "PAYMENT_EXPIRED" }, { session });
    if (order) {
      await releaseStock(order, session);
      await notify([order.buyerId, order.sellerId], "PAYMENT_EXPIRED", order.id, order.id, session);
    }
  }, { timeoutMS: 5000 });
}

async function requestRefund(orderId) {
  requireSimulation();
  return mongoose.connection.transaction(async session => {
    const order = await Order.findOne({ _id: orderId }).session(session);
    if (!order) fail(404, "Order not found.");
    if (!order.paidPaymentId?.startsWith("sim_")) fail(409, "Only simulated payments can be refunded here.");
    if (["REFUND_PENDING", "REFUNDED"].includes(order.status)) return order.status;
    if (order.status !== "PAID") fail(409, "Only paid orders awaiting shipment can be refunded.");
    const payment = await Payment.findOne({ orderId, providerPaymentId: order.paidPaymentId }).session(session);
    if (payment?.status !== "CAPTURED") fail(409, "No captured payment found.");
    order.status = payment.status = "REFUND_PENDING";
    await order.save({ session });
    await payment.save({ session });
    return order.status;
  }, { timeoutMS: 5000 });
}

async function syncRefund(payment) {
  requireSimulation();
  await mongoose.connection.transaction(async session => {
    const saved = await Payment.findOneAndUpdate({ _id: payment._id, simulated: true, status: "REFUND_PENDING" },
      { status: "REFUNDED" }, { session });
    if (!saved) return;
    const order = await Order.findOneAndUpdate({ _id: saved.orderId, status: "REFUND_PENDING",
      paidPaymentId: saved.providerPaymentId }, { status: "REFUNDED" }, { session });
    if (!order) fail(409, "Refund does not match the order.");
    await releaseStock(order, session);
    await notify([order.buyerId, order.sellerId], "ORDER_REFUNDED", order.id, saved.id, session);
  }, { timeoutMS: 5000 });
}

module.exports = { initialize, checkout, simulate, expire, requestRefund, syncRefund };

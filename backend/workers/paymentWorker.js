const logger = require("../config/logger");
const metrics = require("../config/metrics");
const Order = require("../models/Order");
const Payment = require("../models/Payment");
const { expire, syncRefund } = require("../services/paymentService");

async function recover() {
  const due = await Order.find({ status: "PAYMENT_PENDING", paymentDeadline: { $lte: new Date() } })
    .sort({ paymentDeadline: 1 }).select("_id").limit(50);
  for (const order of due) {
    try { await expire(order.id); }
    catch (error) { report(error, "Could not expire an order"); }
  }

  if (process.env.NODE_ENV === "production") return;
  const refunds = await Payment.find({ status: "REFUND_PENDING", simulated: true })
    .sort({ updatedAt: 1 }).limit(10);
  for (const payment of refunds) {
    try { await syncRefund(payment); }
    catch (error) {
      await Payment.updateOne({ _id: payment._id, status: "REFUND_PENDING" }, { updatedAt: new Date() });
      report(error, "Could not finish a simulated refund");
    }
  }
}

function report(error, message) {
  metrics.failures.inc({ worker: "payment" });
  logger.warn({ errorType: error.name }, message);
}

function start() {
  let pending;
  function scan() {
    if (pending) return;
    pending = recover().catch(error => report(error, "Payment recovery unavailable"))
      .finally(() => { pending = null; });
  }
  const timer = setInterval(scan, 15000);
  scan();
  return async () => {
    clearInterval(timer);
    await pending;
  };
}

module.exports = { start, recover };

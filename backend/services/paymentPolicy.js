function paymentWindowMs() {
  const hours = Number(process.env.PAYMENT_WINDOW_HOURS || 24);
  if (!Number.isFinite(hours) || hours <= 0 || hours > 168)
    throw new Error("PAYMENT_WINDOW_HOURS must be greater than zero and at most 168.");
  return hours * 3600000;
}

function amount(order) {
  // The winning price covers the entire lot. Shipping is charged once.
  return order.price + order.shippingCharges;
}

function fail(status, message) {
  const error = new Error(message);
  error.paymentStatus = status;
  throw error;
}

module.exports = { paymentWindowMs, amount, fail };

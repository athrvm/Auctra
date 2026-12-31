const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startTestServer, stopTestServer } = require("./testServer");
const { winningOrder } = require("./paymentFixture");
const account = require("./fixtures");
const Order = require("../models/Order");
const Product = require("../models/Product");
const Payment = require("../models/Payment");
const Notification = require("../models/Notification");
const { recover } = require("../workers/paymentWorker");

let base, seller, buyer, other, admin;
before(async () => {
  base = (await startTestServer()) + "/api/v1";
  [seller, buyer, other, admin] = await Promise.all([account("seller"), account(), account(), account("admin")]);
});
after(stopTestServer);

async function request(path, user, body, method = body ? "POST" : "GET", extra = {}) {
  const response = await fetch(base + path, { method,
    headers: { "Content-Type": "application/json", ...(user && { Authorization: "Bearer " + user.token }), ...extra },
    body: typeof body === "string" ? body : JSON.stringify(body) });
  const data = response.headers.get("content-type")?.includes("json") ? await response.json() : await response.text();
  return { status: response.status, data };
}
const checkout = (user, order, addressId) => request("/payments/create", user, { orderId: order.id, addressId });
function simulate(user, order, checkoutId, outcome) {
  return request("/payments/simulate", user, { orderId: order.id, checkoutId, outcome });
}

async function pay(order, addressId) {
  const started = await checkout(buyer, order, addressId);
  assert.equal(started.status, 200);
  assert.equal((await simulate(buyer, order, started.data.checkoutId, "success")).data.paymentStatus, "CAPTURED");
}

test("only the buyer can start checkout and the server chooses the total", async () => {
  const { order, addressId } = await winningOrder(seller, buyer);
  assert.equal((await checkout(other, order, addressId)).status, 404);
  assert.equal((await checkout(buyer, order, other.id)).status, 422);
  const results = await Promise.all([checkout(buyer, order, addressId), checkout(buyer, order, addressId)]);
  assert.deepEqual(results.map(r => r.status), [200, 200]);
  const { checkoutId, amount, simulated } = results[0].data;
  assert.equal(amount, 26500);
  assert.equal(simulated, true);
  assert.equal(checkoutId, results[1].data.checkoutId);
  assert.equal((await request("/orders/" + order.id, seller)).data.order.shippingAddress, undefined);
  assert.equal((await simulate(other, order, checkoutId, "success")).status, 404);
  assert.equal((await simulate(null, order, checkoutId, "success")).status, 401);
  assert.equal((await simulate(buyer, order, other.id, "success")).status, 409);
  assert.equal((await simulate(buyer, order, checkoutId, "anything")).status, 422);
});

test("a failed attempt can be replayed or retried with a fresh checkout", async () => {
  const { order, addressId } = await winningOrder(seller, buyer);
  const first = (await checkout(buyer, order, addressId)).data;
  assert.equal((await simulate(buyer, order, first.checkoutId, "failure")).data.paymentStatus, "FAILED");
  assert.equal((await Order.findById(order.id)).status, "PAYMENT_PENDING");
  const next = (await checkout(buyer, order, addressId)).data;
  assert.notEqual(next.checkoutId, first.checkoutId);
  assert.equal((await simulate(buyer, order, first.checkoutId, "failure")).data.paymentStatus, "FAILED");
  assert.equal((await simulate(buyer, order, first.checkoutId, "success")).status, 409);
  const results = await Promise.all([1, 2].map(() => simulate(buyer, order, next.checkoutId, "success")));
  assert.deepEqual(results.map(r => r.data.paymentStatus), ["CAPTURED", "CAPTURED"]);
  assert.equal(await Payment.countDocuments({ orderId: order.id }), 2);
  assert.equal(await Notification.countDocuments({ referenceId: order.id, userId: seller.id, type: "ORDER_READY_TO_SHIP" }), 1);
  assert.equal((await checkout(buyer, order, addressId)).status, 409);
});

test("conflicting outcomes for one checkout only commit once", async () => {
  const { order, addressId } = await winningOrder(seller, buyer);
  const { checkoutId } = (await checkout(buyer, order, addressId)).data;
  const results = await Promise.all(["success", "failure"].map(outcome => simulate(buyer, order, checkoutId, outcome)));
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  assert.equal(await Payment.countDocuments({ orderId: order.id }), 1);
});

test("shipping, delivery, invoice and settlement require the correct actors and order states", async () => {
  const { order, addressId } = await winningOrder(seller, buyer);
  const path = "/orders/" + order.id;
  assert.equal((await request(path + "/invoice", buyer)).status, 409);
  await pay(order, addressId);
  assert.match((await request(path + "/invoice", buyer)).data, /Total INR 265.00/);
  assert.equal((await request(path + "/deliver", buyer, {})).status, 409);
  const details = { carrier: "Test Courier", trackingNumber: "TEST-123" };
  assert.equal((await request(path + "/ship", buyer, details)).status, 403);
  const shipped = await request(path + "/ship", seller, details);
  assert.equal(shipped.data.order.shipment.trackingNumber, details.trackingNumber);
  assert.equal((await request(path + "/deliver", seller, {})).status, 403);
  const delivered = await request(path + "/deliver", buyer, {});
  assert.equal(delivered.data.order.status, "DELIVERED");
  assert.equal(delivered.data.order.settlement.simulated, true);
  assert.equal((await request(path + "/deliver", buyer, {})).status, 409);
  assert.equal((await request(path + "/refund", admin, {})).status, 409);
});

test("expired checkouts cannot pay and recovery returns stock once", async () => {
  const { order, addressId, product } = await winningOrder(seller, buyer);
  const { checkoutId } = (await checkout(buyer, order, addressId)).data;
  await Order.updateOne({ _id: order.id }, { paymentDeadline: new Date(Date.now() - 1000) });
  assert.equal((await simulate(buyer, order, checkoutId, "success")).status, 409);
  await Promise.all([recover(), recover()]);
  assert.equal((await Order.findById(order.id)).status, "PAYMENT_EXPIRED");
  assert.equal((await Product.findById(product.id)).sold, 0);
  assert.equal(await Payment.countDocuments({ orderId: order.id }), 0);
  assert.equal(await Notification.countDocuments({ referenceId: order.id, type: "PAYMENT_EXPIRED" }), 2);
});

test("administrator refunds a paid unshipped order and recovery restores inventory", async () => {
  const { order, addressId, product } = await winningOrder(seller, buyer);
  await pay(order, addressId);
  const path = "/orders/" + order.id + "/refund";
  assert.equal((await request(path, buyer, {})).status, 403);
  assert.equal((await request(path, admin, {})).data.status, "REFUND_PENDING");
  await Promise.all([recover(), recover()]);
  assert.equal((await request(path, admin, {})).data.status, "REFUNDED");
  assert.equal((await Product.findById(product.id)).sold, 0);
  assert.equal(await Notification.countDocuments({ referenceId: order.id, type: "ORDER_REFUNDED" }), 2);
});

test("existing external checkouts cannot be completed or refunded by the simulator", async () => {
  const { order, addressId } = await winningOrder(seller, buyer);
  await Order.updateOne({ _id: order.id }, { providerOrderId: "order_legacy" });
  assert.equal((await checkout(buyer, order, addressId)).status, 409);
  await Order.updateOne({ _id: order.id }, { status: "PAID", paidPaymentId: "pay_legacy" });
  assert.equal((await request("/orders/" + order.id + "/refund", admin, {})).status, 409);
});

test("production mode blocks simulated checkout and completion", async () => {
  const { order, addressId } = await winningOrder(seller, buyer);
  const { checkoutId } = (await checkout(buyer, order, addressId)).data;
  const previous = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = "production";
    assert.equal((await checkout(buyer, order, addressId)).status, 403);
    assert.equal((await simulate(buyer, order, checkoutId, "success")).status, 403);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
});

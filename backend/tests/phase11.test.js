const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const { startTestServer, stopTestServer } = require("./testServer");
const account = require("./fixtures");
const listing = require("./auctionFixture");
const { winningOrder } = require("./paymentFixture");
const Auction = require("../models/Auction");
const Notification = require("../models/Notification");
const { notify } = require("../services/notifications");
const { start, reminders } = require("../workers/notificationWorker");
const auctions = require("../services/auctionService");

let base, buyer, seller, other, admin;
before(async () => {
  base = (await startTestServer()) + "/api/v1";
  [buyer, seller, other, admin] = await Promise.all([account(), account("seller"), account(), account("admin")]);
});
after(stopTestServer);

async function request(path, user, method = "GET", body) {
  const response = await fetch(base + path, { method, headers: {
    ...(user && { Authorization: "Bearer " + user.token }),
    "Content-Type": "application/json",
  }, body: JSON.stringify(body) });
  return { status: response.status, data: response.status === 204 ? null : await response.json() };
}

test("watchlist reminders deduplicate, read actions and preferences are account scoped", async () => {
  const product = await listing(seller);
  const auction = await auctions.create({ ...seller, role: "seller" }, {
    productId: product.id, title: "Watched auction", description: "Reminder test",
    startingPrice: 100, minimumIncrement: 10, durationSeconds: 600,
  });
  await auctions.change({ ...seller, role: "seller" }, auction.id, "schedule",
    { startTime: new Date(Date.now() + 60000) });
  assert.ok([200, 201, 204].includes((await request("/watchlist/" + auction.id, buyer, "POST")).status));
  await reminders();
  await reminders();
  const { data } = await request("/notifications?limit=1", buyer);
  assert.equal(data.total, 1);
  assert.equal(data.items[0].type, "AUCTION_STARTING_SOON");
  const path = "/notifications/" + data.items[0].id + "/read";
  assert.equal((await request(path, other, "PATCH")).status, 404);
  assert.equal((await request(path, buyer, "PATCH")).status, 200);
  assert.equal((await request("/notifications", buyer)).data.unread, 0);
  assert.equal((await request("/notifications/preferences", buyer)).data.preferences.email, true);
  assert.equal((await request("/notifications/preferences", buyer, "PATCH", { email: false, realtime: false })).status, 200);
  assert.equal((await request("/notifications/preferences", other)).data.preferences.email, true);
  assert.equal((await request("/analytics/buyer", buyer)).data.watchlist[0]._id, auction.id);
});

test("disputes and reviews require the correct actor and order state", async () => {
  const { order, addressId, product } = await winningOrder(seller, buyer);
  const path = "/orders/" + order.id;
  const review = { rating: 5, comment: "Arrived safely." };
  assert.equal((await request(path + "/reviews", buyer, "POST", review)).status, 409);
  const checkout = await request("/payments/create", buyer, "POST", { orderId: order.id, addressId });
  assert.equal((await request("/payments/simulate", buyer, "POST",
    { orderId: order.id, checkoutId: checkout.data.checkoutId, outcome: "success" })).status, 200);
  const report = await request("/listing-reports/" + product.id, buyer, "POST", { reason: "Inaccurate listing" });
  assert.equal(report.status, 201);
  const opened = await request(path + "/disputes", buyer, "POST", { reason: "Question about the item." });
  assert.equal(opened.status, 201);
  const dispute = "/disputes/" + opened.data.dispute._id;
  assert.equal((await request(dispute, other)).status, 404);
  assert.equal((await request(dispute, seller)).status, 200);
  const resolution = { status: "RESOLVED", resolution: "The seller clarified the description." };
  assert.equal((await request(dispute, seller, "PATCH", resolution)).status, 403);
  assert.equal((await request("/analytics/admin", admin)).data.openDisputes, 1);
  const outcomes = await Promise.all([1, 2].map(() => request(dispute, admin, "PATCH", resolution)));
  assert.deepEqual(outcomes.map(r => r.status).sort(), [200, 409]);
  await request(path + "/ship", seller, "POST", { carrier: "Local", trackingNumber: "TEST" });
  await request(path + "/deliver", buyer, "POST");
  assert.equal((await request(path + "/reviews", buyer, "POST", review)).status, 201);
  assert.equal((await request(path + "/reviews", buyer, "POST", review)).status, 409);
  assert.equal((await request("/reviews/sellers/" + seller.id, other)).data.items[0].rating, 5);
  const analytics = await request("/analytics/seller", seller);
  assert.equal(analytics.data.sales[0].value, 25000);
  assert.deepEqual(analytics.data.ratings, { average: 5, total: 1 });
  assert.equal((await request("/analytics/admin", admin)).data.reportedListings, 1);
  assert.equal((await request("/analytics/admin", buyer)).status, 403);
  assert.ok((await request("/notifications", seller)).data.items.some(item => item.type === "NEW_REVIEW"));
  assert.ok((await request("/notifications/read-all", seller, "PATCH")).data.updated > 0);
});

test("BullMQ retries email and emits a single realtime notification", { timeout: 15000 }, async () => {
  const user = await account();
  const ref = user.id;
  await notify([user.id], "TEST_DELIVERY", ref, ref);
  let attempts = 0;
  const received = [];
  const worker = start("redis://127.0.0.1:6379", async (_email, type) => {
    if (type !== "TEST_DELIVERY") return;
    if (++attempts === 1) throw new Error("Simulated temporary email outage");
  }, (userId, item) => {
    if (userId === user.id) received.push(item);
  }, "auctra-notifications-test-" + randomUUID());
  try {
    for (let tries = 0; tries < 80 && !received.length; tries++) await delay(125);
    assert.equal(attempts, 2);
    assert.equal(received.length, 1);
    assert.equal(received[0].type, "TEST_DELIVERY");
    assert.equal(await Notification.countDocuments({ userId: user.id, delivery: "sent" }), 1);
    assert.deepEqual(await worker.failed(), []);
  } finally {
    await worker.close();
  }
});

test("live bidding alerts the previous leader and records the final result once", async () => {
  const product = await listing(seller);
  const auction = await auctions.create({ ...seller, role: "seller" }, {
    productId: product.id, title: "Result alerts", description: "Live auction",
    startingPrice: 100, minimumIncrement: 10, durationSeconds: 600,
  });
  await auctions.change({ ...seller, role: "seller" }, auction.id, "schedule",
    { startTime: new Date(Date.now() + 60000) });
  assert.equal((await request("/watchlist/" + auction.id, buyer, "POST")).status, 204);
  await Auction.updateOne({ _id: auction.id }, { startTime: new Date(Date.now() - 1000) });
  await auctions.advance(auction.id);
  const path = "/auctions/" + auction.id + "/bids";
  assert.equal((await request(path, buyer, "POST", { amount: 100, clientRequestId: randomUUID() })).status, 201);
  const second = { amount: 110, clientRequestId: randomUUID() };
  assert.equal((await request(path, other, "POST", second)).status, 201);
  assert.equal((await request(path, other, "POST", second)).status, 200);
  await Auction.updateOne({ _id: auction.id }, { endTime: new Date(Date.now() - 1000) });
  await Promise.all([auctions.advance(auction.id), auctions.advance(auction.id)]);
  const notifications = await Notification.find({ referenceId: auction.id });
  assert.deepEqual(notifications.filter(row => row.userId.equals(buyer.id)).map(row => row.type).sort(),
    ["AUCTION_LOST", "AUCTION_STARTED", "OUTBID"]);
  assert.deepEqual(notifications.filter(row => row.userId.equals(other.id)).map(row => row.type), ["AUCTION_WON"]);
});

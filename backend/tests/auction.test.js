const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");
const { startTestServer, stopTestServer } = require("./testServer");
const account = require("./fixtures");
const listing = require("./auctionFixture");
const Product = require("../models/Product");
const Auction = require("../models/Auction");
const { recover, startWorker } = require("../workers/auctionWorker");
const { advance } = require("../services/auctionService");

let base, seller, buyer, other, admin;
before(async () => {
  base = (await startTestServer()) + "/api/v1";
  seller = await account("seller");
  buyer = await account();
  other = await account("seller");
  admin = await account("admin");
});
after(stopTestServer);

async function request(user, path, method = "GET", body) {
  const headers = { "Content-Type": "application/json" };
  if (user) headers.Authorization = "Bearer " + user.token;
  const res = await fetch(base + path, {
    method,
    headers,
    body: JSON.stringify(body),
  });
  const result = await res.text();
  return {
    status: res.status,
    data: result.startsWith("{") ? JSON.parse(result) : result,
  };
}
async function ok(user, path, method, body) {
  const { status, data } = await request(user, path, method, body);
  assert.ok(status < 300, path + " " + status + " " + JSON.stringify(data));
  return data;
}
const terms = {
  title: "Keyboard",
  description: "Mechanical",
  durationSeconds: 120,
  startingPrice: 200000,
  minimumIncrement: 10000,
  reservePrice: 300000,
  buyNowPrice: 500000,
};
async function draft(product, options = {}) {
  const { auction } = await ok(seller, "/auctions", "POST", {
    ...terms,
    productId: product.id,
    ...options,
  });
  return { id: auction._id, path: "/auctions/" + auction._id };
}
const future = () => new Date(Date.now() + 120000).toISOString();

test("validate paise, minimums, price relationships, owner and private draft", async () => {
  const product = await listing(seller);
  const data = { ...terms, productId: product.id };
  for (const invalid of [
    { startingPrice: 0 },
    { startingPrice: 1.1 },
    { minimumIncrement: 0 },
    { reservePrice: 1 },
    { buyNowPrice: 2 },
    { sellerId: seller.id },
    { durationSeconds: 0 },
    { startTime: "2026-02-01" },
  ]) {
    assert.equal(
      (await request(seller, "/auctions", "POST", { ...data, ...invalid }))
        .status,
      422,
    );
  }
  assert.equal((await request(other, "/auctions", "POST", data)).status, 404);
  assert.equal((await request(buyer, "/auctions", "POST", data)).status, 403);
  const { path } = await draft(product);
  assert.equal((await request(null, path)).status, 404);
  assert.equal((await request(other, path + "/start", "POST")).status, 403);
  assert.equal(
    (await request(seller, path, "PATCH", { startingPrice: 330000 })).status,
    422,
  );
  await ok(seller, path, "PATCH", { title: "Updated" });
  assert.equal(
    (
      await request(seller, path + "/schedule", "POST", {
        startTime: "2020-01-01T00:00:00Z",
      })
    ).status,
    422,
  );
  await ok(seller, path + "/cancel", "POST");
  assert.equal((await request(seller, path + "/start", "POST")).status, 409);
});

test("schedule, watch privately, reject early start and cancel exactly once", async () => {
  const product = await listing(seller);
  const { path, id } = await draft(product, { visibility: "unlisted" });
  await ok(seller, path + "/schedule", "POST", { startTime: future() });
  const response = await ok(null, path);
  assert.equal(response.auction.reservePrice, undefined);
  assert.ok(response.auction.remainingMs > 0);
  assert.ok(
    !(await ok(null, "/auctions/upcoming")).auctions.some((a) => a._id === id),
  );
  assert.equal((await request(seller, path + "/start", "POST")).status, 409);
  assert.equal(
    (await request(seller, path, "PATCH", { title: "No" })).status,
    409,
  );
  await ok(buyer, "/watchlist/" + id, "POST");
  await ok(buyer, "/watchlist/" + id, "POST");
  assert.equal((await ok(buyer, "/watchlist")).total, 1);
  assert.equal((await ok(other, "/watchlist")).total, 0);
  await ok(buyer, "/watchlist/" + id, "DELETE");
  await ok(seller, path + "/cancel", "POST");
  assert.equal((await request(seller, path + "/cancel", "POST")).status, 409);
  assert.equal((await Product.findById(product.id)).available, 1);
});

test("two schedules competing for one unit have exactly one winner", async () => {
  const product = await listing(seller);
  const drafts = [await draft(product), await draft(product)];
  const results = await Promise.all(
    drafts.map((a) =>
      request(seller, a.path + "/schedule", "POST", { startTime: future() }),
    ),
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await Product.findById(product.id)).reserved, 1);
  assert.equal(
    await Auction.countDocuments({ productId: product.id, status: "DRAFT" }),
    1,
  );
});

test("instant purchase closes once, protects buyer identity and consumes exactly one unit", async () => {
  const product = await listing(seller, 2);
  const { path } = await draft(product);
  await ok(seller, path + "/start", "POST");
  assert.equal((await request(seller, path + "/buy-now", "POST")).status, 403);
  const results = await Promise.all(
    [buyer, other].map((u) => request(u, path + "/buy-now", "POST")),
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const publicResult = (await ok(null, path)).auction;
  assert.equal(publicResult.outcome, "PAYMENT_PENDING");
  assert.equal(publicResult.winningPrice, 500000);
  assert.equal(publicResult.winnerId, undefined);
  assert.equal(publicResult.history.at(-1).actor, undefined);
  const item = await Product.findById(product.id);
  assert.deepEqual([item.sold, item.reserved, item.available], [1, 0, 1]);
});

test("administrative live cancellation requires a private audit reason", async () => {
  const product = await listing(seller);
  const { path } = await draft(product);
  await ok(seller, path + "/start", "POST");
  assert.equal((await request(seller, path + "/cancel", "POST")).status, 403);
  assert.equal((await request(admin, path + "/cancel", "POST")).status, 422);
  const data = await ok(admin, path + "/cancel", "POST", { reason: "Review" });
  assert.equal(data.auction.history.at(-1).actor, admin.id);
  assert.equal(data.auction.history.at(-1).reason, "Review");
  assert.equal((await ok(null, path)).auction.history.at(-1).reason, undefined);
  assert.equal((await Product.findById(product.id)).reserved, 0);
});

test("stale jobs, overdue recovery, failed restart and relisting", async () => {
  const product = await listing(seller);
  const { id, path } = await draft(product);
  await ok(seller, path + "/schedule", "POST", { startTime: future() });
  await Auction.updateOne(
    { _id: id },
    {
      startTime: new Date(Date.now() - 60000),
      endTime: new Date(Date.now() + 60000),
    },
  );
  await recover();
  assert.equal((await advance(id)).status, "LIVE");
  await Auction.updateOne({ _id: id }, { endTime: new Date(Date.now() - 10) });
  assert.equal((await request(buyer, path + "/buy-now", "POST")).status, 409);
  await Promise.all([recover(), recover()]);
  const closed = await Auction.findById(id);
  assert.equal(closed.outcome, "UNSOLD");
  assert.equal(closed.history.filter((h) => h.status === "ENDED").length, 1);
  assert.equal((await request(seller, path + "/start", "POST")).status, 409);
  const fresh = await draft(product);
  await ok(seller, fresh.path + "/start", "POST");
});

test("real delayed jobs start and end without a read or polling trigger", async (t) => {
  const product = await listing(seller);
  const { id, path } = await draft(product);
  await ok(seller, path + "/schedule", "POST", { startTime: future() });
  const worker = startWorker({
    url: "redis://127.0.0.1:6379",
    recoveryMs: 60000,
  });
  t.after(async () => {
    try {
      await worker.queue?.obliterate({ force: true });
    } finally {
      await worker.close();
    }
  });
  await worker.waitUntilReady();
  await delay(300);
  const now = Date.now();
  const scheduled = await Auction.findByIdAndUpdate(
    id,
    { startTime: new Date(now + 1800), endTime: new Date(now + 7000) },
    { returnDocument: "after" },
  );
  await worker.schedule(scheduled);
  async function waitStatus(status) {
    for (let i = 0; i < 60; i++) {
      if ((await Auction.findById(id)).status === status) return;
      await delay(250);
    }
    assert.fail("Missing transition to " + status);
  }
  await waitStatus("LIVE");
  await waitStatus("ENDED");
  assert.equal((await Product.findById(product.id)).available, 1);
});

test("offline queue still recovers an overdue auction and shuts down", async () => {
  const product = await listing(seller);
  const { id, path } = await draft(product);
  await ok(seller, path + "/start", "POST");
  await Auction.updateOne(
    { _id: id },
    { endTime: new Date(Date.now() - 1000) },
  );
  const offline = startWorker({
    url: "redis://127.0.0.1:6399",
    recoveryMs: 200,
  });
  try {
    for (let i = 0; i < 30; i++) {
      if ((await Auction.findById(id)).status === "ENDED") break;
      await delay(100);
    }
    assert.equal((await Auction.findById(id)).outcome, "UNSOLD");
    assert.equal((await Product.findById(product.id)).available, 1);
  } finally {
    await offline.close();
  }
});

test("disabled category prevents a scheduled start and releases its reservation", async () => {
  const product = await listing(seller);
  const { id, path } = await draft(product);
  await ok(seller, path + "/schedule", "POST", { startTime: future() });
  await require("../models/Category").updateOne(
    { _id: product.category },
    { active: false },
  );
  await Auction.updateOne(
    { _id: id },
    { startTime: new Date(Date.now() - 2000) },
  );
  assert.equal((await advance(id)).status, "CANCELLED");
  assert.equal((await Product.findById(product.id)).available, 1);
});

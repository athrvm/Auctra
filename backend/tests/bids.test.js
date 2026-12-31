const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { io } = require("socket.io-client");
const { startTestServer, stopTestServer } = require("./testServer");
const account = require("./fixtures");
const listing = require("./auctionFixture");
const Auction = require("../models/Auction");
const Bid = require("../models/Bid");
const Product = require("../models/Product");
const auctions = require("../services/auctionService");

let url, seller, buyer, other;
before(async () => {
  url = await startTestServer({ realtime: true });
  seller = { ...await account("seller"), role: "seller" };
  buyer = await account();
  other = await account();
});
after(stopTestServer);

async function live(reservePrice = 100) {
  const product = await listing(seller);
  const draft = await auctions.create(seller, {
    productId: product.id, title: "Keyboard", description: "Test",
    startingPrice: 100, minimumIncrement: 10, durationSeconds: 300,
    buyNowPrice: 500, reservePrice,
  });
  return auctions.change(seller, draft.id, "start");
}

async function post(user, auction, amount, clientRequestId = randomUUID(), path = "bids") {
  const response = await fetch(url + "/api/v1/auctions/" + auction.id + "/" + path, {
    method: "POST",
    headers: { Authorization: "Bearer " + user.token, "Content-Type": "application/json" },
    body: JSON.stringify(path === "bids" ? { amount, clientRequestId } : {}),
  });
  return { status: response.status, ...await response.json() };
}

test("concurrent bids never lower the price or split history from the auction", async () => {
  const auction = await live();
  const amounts = [110, 150, 130, 150, 120, 140];
  const results = await Promise.all(amounts.map((amount, i) =>
    post(i % 2 ? buyer : other, auction, amount)));
  const rows = await Bid.find({ auctionId: auction.id }).sort({ sequenceNumber: 1 });
  const saved = await Auction.findById(auction.id);
  assert.equal(saved.currentPrice, 150);
  assert.equal(String(saved.highestBidderId), buyer.id);
  assert.equal(saved.totalBids, rows.length);
  assert.equal(results.filter(r => r.status === 201).length, rows.length);
  for (const result of results) assert.ok(result.status === 201 || result.code === "BID_TOO_LOW");
  rows.forEach((row, i) => {
    assert.equal(row.sequenceNumber, i + 1);
    assert.equal(row.version, auction.__v + i + 1);
    if (i) assert.ok(row.amount >= rows[i - 1].amount + 10);
  });
});

test("simultaneous retries create one bid and preserve its original response", async () => {
  const auction = await live();
  const id = randomUUID();
  const results = await Promise.all([1, 2, 3].map(() => post(buyer, auction, 100, id)));
  assert.deepEqual(results.map(r => r.status).sort(), [200, 200, 201]);
  assert.equal(await Bid.countDocuments({ auctionId: auction.id }), 1);
  await post(other, auction, 150);
  assert.deepEqual((await post(buyer, auction, 100, id)).bid, results[0].bid);
  assert.equal((await post(buyer, auction, 120, id)).code, "IDEMPOTENCY_CONFLICT");
});

test("buy now and first bid cannot both succeed", async () => {
  const auction = await live();
  const [bid, purchase] = await Promise.all([
    post(buyer, auction, 100), post(other, auction, null, null, "buy-now"),
  ]);
  assert.ok((bid.status === 201 && purchase.status === 409) ||
    (bid.status === 409 && purchase.status === 200));
  assert.equal(await Bid.countDocuments({ auctionId: auction.id }), bid.status === 201 ? 1 : 0);
});

test("database deadline blocks late writes and settlement handles both reserve outcomes", async () => {
  for (const reserve of [100, 200]) {
    const auction = await live(reserve);
    assert.equal((await post(buyer, auction, 100)).status, 201);
    await Auction.updateOne({ _id: auction.id }, { endTime: new Date(Date.now() - 1000) });
    assert.equal((await post(other, auction, 200)).code, "AUCTION_ENDED");
    await Promise.all([auctions.advance(auction.id), auctions.advance(auction.id)]);
    const saved = await Auction.findById(auction.id);
    const product = await Product.findById(auction.productId);
    assert.equal(saved.outcome, reserve === 100 ? "PAYMENT_PENDING" : "UNSOLD");
    assert.equal(saved.winnerId?.toString(), reserve === 100 ? buyer.id : undefined);
    assert.equal(product.sold, reserve === 100 ? 1 : 0);
    assert.equal(product.reserved, 0);
  }
});

test("room broadcasts, private outbid, HTTP retry and sync share committed state", async t => {
  const auction = await live();
  const auctionId = auction.id;
  const socket = io(url, { auth: { token: buyer.token }, reconnection: false });
  t.after(() => socket.disconnect());
  const wait = event => once(socket, event, { signal: AbortSignal.timeout(6000) });
  await wait("connect");
  const send = (event, data) => socket.timeout(5000).emitWithAck(event, data);
  const data = { auctionId, amount: 100, clientRequestId: randomUUID() };
  assert.equal((await send("bid:place", data)).code, "ROOM_REQUIRED");
  await send("auction:join", { auctionId });
  const broadcast = wait("bid:accepted");
  const result = await send("bid:place", data);
  assert.equal(result.currentPrice, 100);
  assert.deepEqual((await broadcast)[0], result);
  assert.equal((await post(buyer, auction, 100, data.clientRequestId)).status, 200);
  const notice = wait("bid:outbid");
  await post(other, auction, 110);
  assert.equal((await notice)[0].currentPrice, 110);
  const snapshot = await send("auction:sync", { auctionId });
  assert.equal(snapshot.version, result.version + 1);
  assert.equal(snapshot.minimumBid, 120);
  assert.equal(snapshot.highestBidderId, undefined);
});

test("a history insert failure rolls back the price and version", async t => {
  const auction = await live();
  const service = require("../services/bidService");
  const user = { ...buyer, emailVerified: true, role: "buyer" };
  t.mock.method(Bid.prototype, "save", async () => {
    throw new Error("Simulated insert failure");
  });
  await assert.rejects(service.place(user, auction.id, {
    amount: 100, clientRequestId: randomUUID(),
  }), /Simulated insert failure/);
  const saved = await Auction.findById(auction.id);
  assert.equal(saved.totalBids, 0);
  assert.equal(saved.__v, auction.__v);
  assert.equal(saved.highestBidderId, undefined);
});

test("a burst from one account is limited without blocking another", async () => {
  const service = require("../services/bidService");
  const user = { ...await account(), emailVerified: true, role: "buyer" };
  for (let i = 0; i < 20; i++)
    assert.equal((await service.place(user, null, {})).status, 422);
  assert.equal((await service.place(user, null, {})).status, 429);
  const second = { ...user, id: other.id };
  assert.equal((await service.place(second, null, {})).status, 422);
});

test("two different buyers offering the same price have one leader", async () => {
  const auction = await live();
  const users = [await account(), await account()];
  const results = await Promise.all(users.map(user => post(user, auction, 100)));
  assert.equal(results.filter(r => r.code === "BID_TOO_LOW").length, 1);
  const winner = results.findIndex(r => r.status === 201);
  assert.ok(winner >= 0);
  const saved = await Auction.findById(auction.id);
  assert.equal(saved.totalBids, 1);
  assert.equal(String(saved.highestBidderId), users[winner].id);
});

test("bid names match live events and history, including older records and proxy defence", async () => {
  const User = require("../models/User");
  await User.findByIdAndUpdate(buyer.id, { name: "Aarav Sharma" });
  await User.findByIdAndUpdate(other.id, { name: "Diya Patel" });
  const auction = await live();
  const requestId = randomUUID();
  const response = await fetch(url + "/api/v1/auctions/" + auction.id + "/proxy", {
    method: "PUT",
    headers: { Authorization: "Bearer " + buyer.token, "Content-Type": "application/json" },
    body: JSON.stringify({ maximum: 400, clientRequestId: requestId }),
  });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).bid.bidderName, "Aarav Sharma");
  const defended = await post(other, auction, 120);
  assert.equal(defended.bid.bidderName, "Aarav Sharma");
  const history = () => fetch(url + "/api/v1/auctions/" + auction.id + "/bids").then(r => r.json());
  assert.equal((await history()).bids[0].bidderName, "Aarav Sharma");
  await Bid.updateMany({ auctionId: auction.id }, { $unset: { bidderName: 1 } });
  assert.equal((await history()).bids[0].bidderName, "Aarav Sharma");
  assert.equal((await history()).bids[0].email, undefined);
});

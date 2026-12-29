const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { io } = require("socket.io-client");
const { startTestServer, stopTestServer } = require("./testServer");
const account = require("./fixtures");
const listing = require("./auctionFixture");
const Auction = require("../models/Auction");
const Order = require("../models/Order");
const Product = require("../models/Product");
const Bid = require("../models/Bid");
const auctions = require("../services/auctionService");
const { place } = require("../services/bidService");
const { recover } = require("../workers/auctionWorker");

let url, seller, a, b;
async function user(role = "buyer") {
  return { ...await account(role), role, emailVerified: true };
}
before(async () => {
  url = await startTestServer({ realtime: true });
  seller = await user("seller");
  a = await user();
  b = await user();
});
after(stopTestServer);

async function live(options = {}) {
  const product = await listing(seller);
  const draft = await auctions.create(seller, {
    productId: product.id, title: "Keyboard", description: "Test", startingPrice: 1000,
    minimumIncrement: 100, durationSeconds: 300, buyNowPrice: 8000, ...options,
  });
  return auctions.change(seller, draft.id, "start");
}
function proxy(who, auction, maximum, clientRequestId = randomUUID()) {
  return place(who, auction.id, { maximum, clientRequestId }, true);
}
async function expire(auction) {
  await Auction.updateOne({ _id: auction.id }, { endTime: new Date(Date.now() - 1000) });
}

test("concurrent limits resolve to one leader and simultaneous raises cannot lower a limit", async () => {
  const auction = await live();
  const results = await Promise.all([proxy(a, auction, 5000), proxy(b, auction, 3000)]);
  assert.deepEqual(results.map(r => r.status), [201, 201]);
  const saved = await Auction.findById(auction.id);
  assert.equal(saved.currentPrice, 3100);
  assert.equal(saved.highestBidderId.toString(), a.id);
  await Promise.all([proxy(a, auction, 6000), proxy(a, auction, 7000)]);
  assert.equal((await proxy(a, auction, 6500)).body.code, "LIMIT_NOT_INCREASED");
  const tie = await proxy(b, auction, 7000);
  assert.equal(tie.body.currentPrice, 7000);
  assert.equal(String((await Auction.findById(auction.id)).highestBidderId), a.id);
});

test("a suspended account cannot make new automatic counterbids", async () => {
  const leader = await user();
  const auction = await live();
  await proxy(leader, auction, 5000);
  await require("../models/User").updateOne({ _id: leader.id }, { suspended: true });
  const result = await proxy(b, auction, 2000);
  assert.equal(result.body.currentPrice, 1100);
  assert.equal(String((await Auction.findById(auction.id)).highestBidderId), b.id);
});

test("socket proxy, replay and stale job extend once and send a private win", async t => {
  const auction = await live({ durationSeconds: 60,
    antiSniping: { enabled: true, windowSeconds: 60, extensionSeconds: 15 } });
  const socket = io(url, { auth: { token: a.token }, reconnection: false });
  t.after(() => socket.disconnect());
  const wait = name => once(socket, name, { signal: AbortSignal.timeout(8000) });
  await wait("connect");
  const auctionId = auction.id;
  const send = (event, data) => socket.timeout(6000).emitWithAck(event, { auctionId, ...data });
  await send("auction:join", {});
  const extension = wait("auction:extended");
  const data = { maximum: 5000, clientRequestId: randomUUID() };
  const result = await send("proxy:set", data);
  assert.equal(Date.parse(result.endTime), auction.endTime.getTime() + 15000);
  assert.deepEqual((await extension)[0], result);
  assert.equal(JSON.stringify(result).includes('"maximum"'), false);
  assert.deepEqual(await send("proxy:set", data), result);
  assert.equal((await proxy(b, auction, 1000)).body.code, "BID_TOO_LOW");
  const stale = await auctions.advance(auctionId);
  assert.equal(stale.status, "LIVE");
  assert.equal(stale.endTime.toISOString(), result.endTime);
  const won = wait("auction:won");
  await expire(auction);
  await recover();
  assert.equal((await won)[0].winningPrice, 1000);
});

test("one manual challenge against a proxy extends once, disabled rules never extend", async () => {
  for (const enabled of [true, false]) {
    const auction = await live({ antiSniping: { enabled, windowSeconds: 60, extensionSeconds: 15 } });
    assert.equal((await proxy(a, auction, 5000)).body.extended, false);
    const endTime = new Date(Date.now() + 10000);
    await Auction.updateOne({ _id: auction.id }, { endTime });
    const result = await place(b, auction.id, { amount: 2000, clientRequestId: randomUUID() });
    assert.equal(result.body.currentPrice, 2100);
    assert.equal(result.body.endTime.getTime(), endTime.getTime() + (enabled ? 15000 : 0));
    assert.equal(await Bid.countDocuments({ auctionId: auction.id }), 2);
  }
});

test("failed order rolls back stock and recovery creates one order despite repeated closure", async t => {
  const auction = await live({ reservePrice: 3500 });
  await proxy(a, auction, 5000);
  await expire(auction);
  const failure = t.mock.method(Order.prototype, "save", async () => { throw new Error("Order failure"); });
  await assert.rejects(auctions.advance(auction.id), /Order failure/);
  failure.mock.restore();
  assert.equal((await Auction.findById(auction.id)).status, "LIVE");
  assert.equal((await Product.findById(auction.productId)).reserved, 1);
  await Promise.all([recover(), auctions.advance(auction.id)]);
  await auctions.advance(auction.id);
  const rows = await Order.find({ auctionId: auction.id });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].price, 3500);
  assert.equal(String(rows[0].buyerId), a.id);
  assert.equal((await Product.findById(auction.productId)).sold, 1);
});

test("unmet reserve and no bids leave no order, instant purchase creates one", async () => {
  for (const maximum of [null, 2000]) {
    const auction = await live({ reservePrice: 3500 });
    if (maximum) await proxy(a, auction, maximum);
    await expire(auction);
    assert.equal((await auctions.advance(auction.id)).outcome, "UNSOLD");
    assert.equal(await Order.countDocuments({ auctionId: auction.id }), 0);
  }
  const auction = await live();
  await auctions.change(b, auction.id, "buy-now");
  await auctions.advance(auction.id);
  assert.equal((await Order.findOne({ auctionId: auction.id })).price, 8000);
  assert.equal((await proxy(a, auction, 9000)).body.code, "AUCTION_ENDED");
});

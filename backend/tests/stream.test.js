const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { io } = require("socket.io-client");
const { startTestServer, stopTestServer } = require("./testServer");
const account = require("./fixtures");
const listing = require("./auctionFixture");
const auctions = require("../services/auctionService");
const Auction = require("../models/Auction");

let url, seller, buyer, auctionId;
before(async () => {
  url = await startTestServer({ realtime: true });
  seller = { ...await account("seller"), role: "seller" };
  buyer = await account();
  const product = await listing(seller);
  const draft = await auctions.create(seller, {
    productId: product.id, title: "Broadcast", description: "Live camera",
    startingPrice: 100, minimumIncrement: 10, durationSeconds: 600,
  });
  auctionId = draft.id;
  await auctions.change(seller, auctionId, "start");
});
after(stopTestServer);

async function client(t, user) {
  const socket = io(url, { auth: { token: user.token }, reconnection: false });
  t.after(() => socket.disconnect());
  await once(socket, "connect", { signal: AbortSignal.timeout(8000) });
  const send = (name, body = {}) => socket.timeout(8000).emitWithAck(name, { auctionId, ...body });
  return { socket, send };
}

test("only the owner in the joined room can publish or stop", async t => {
  const host = await client(t, seller);
  assert.match((await host.send("stream:start")).error, /Join/);
  await host.send("auction:join");
  assert.ok((await host.send("stream:start")).ok);
  for (const user of [buyer, await account("seller")]) {
    const viewer = await client(t, user);
    await viewer.send("auction:join");
    assert.match((await viewer.send("stream:start")).error, /seller/);
    assert.ok((await viewer.send("stream:stop")).error);
    const setup = await viewer.send("stream:transport");
    assert.ok(setup.transport.iceCandidates.length);
    const transportId = setup.transport.id;
    assert.ok((await viewer.send("stream:produce", { transportId, kind: "video" })).error);
    assert.ok((await viewer.send("stream:consume", { transportId, producerId: "foreign" })).error);
    assert.ok((await host.send("stream:connect", { transportId })).error);
  }
  assert.ok((await host.send("stream:stop")).ok);
  assert.equal((await Auction.findById(auctionId)).status, "LIVE");
});

test("leaving or disconnecting releases the studio and closing prevents restart", async t => {
  const first = await client(t, seller);
  const second = await client(t, seller);
  await first.send("auction:join");
  await second.send("auction:join");
  assert.ok((await first.send("stream:start")).ok);
  assert.ok((await second.send("stream:start")).error);
  await first.send("auction:leave");
  assert.ok((await second.send("stream:start")).ok);
  await first.send("auction:join");
  const offline = once(first.socket, "stream:unavailable", { signal: AbortSignal.timeout(5000) });
  second.socket.disconnect();
  await offline;
  assert.ok((await first.send("stream:start")).ok);
  await auctions.change({ ...await account("admin"), role: "admin" }, auctionId, "cancel", { reason: "Test" });
  assert.ok((await first.send("stream:start")).error);
});

test("socket renewal accepts only a fresh token from the same session", async t => {
  const sessions = require("../services/sessionService");
  const user = await require("../models/User").findById(buyer.id);
  const initial = await sessions.startSession(user);
  const { send } = await client(t, { token: initial.accessToken });
  assert.ok((await send("session:renew", { token: seller.token })).error);
  assert.ok((await send("session:renew", { token: buyer.token })).error);
  const next = await sessions.rotateSession(initial.refreshToken);
  assert.ok((await send("session:renew", { token: next.accessToken })).ok);
});

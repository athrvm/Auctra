const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { io } = require("socket.io-client");
const { once } = require("node:events");
const { startTestServer, stopTestServer } = require("./testServer");
const account = require("./fixtures");
const listing = require("./auctionFixture");
const Auction = require("../models/Auction");
const ChatMessage = require("../models/ChatMessage");
const { logout } = require("../services/sessionService");
const Session = require("../models/Session");
const { publish } = require("../services/auctionEvents");

let url, seller, buyer, auction;
const sockets = [];

function connect(token) {
  const socket = io(url, { auth: { token }, reconnection: false, timeout: 3000 });
  sockets.push(socket);
  return socket;
}

function send(socket, event, body) {
  return new Promise((resolve, reject) => {
    socket.timeout(3000).emit(event, body, (error, response) =>
      error ? reject(error) : resolve(response),
    );
  });
}

before(async () => {
  url = await startTestServer({ realtime: true });
  seller = await account("seller");
  buyer = await account();
  const product = await listing(seller);
  auction = await Auction.create({
    productId: product.id,
    sellerId: seller.id,
    title: "Realtime test",
    description: "Live auction",
    startingPrice: 100,
    minimumIncrement: 10,
    durationSeconds: 3600,
    startTime: new Date(Date.now() - 1000),
    endTime: new Date(Date.now() + 3600000),
    status: "LIVE",
    history: [{ status: "LIVE", at: new Date() }],
  });
});

after(async () => {
  sockets.forEach((socket) => socket.disconnect());
  await stopTestServer();
});

test("reject missing and invalid access tokens", async () => {
  for (const token of [undefined, "invalid"]) {
    const socket = connect(token);
    const [error] = await once(socket, "connect_error");
    assert.match(error.message, /Sign in|sign in/);
  }
});

test("join, unique viewer count, chat, activity and reconnect history", async () => {
  const first = connect(buyer.token);
  const second = connect(buyer.token);
  const sellerSocket = connect(seller.token);
  await Promise.all([once(first, "connect"), once(second, "connect"), once(sellerSocket, "connect")]);
  assert.match((await send(first, "auction:join", { auctionId: "bad" })).error, /unavailable/);
  assert.equal((await send(first, "auction:join", { auctionId: auction.id })).viewers, 1);
  assert.equal((await send(second, "auction:join", { auctionId: auction.id })).viewers, 1);
  assert.equal((await send(sellerSocket, "auction:join", { auctionId: auction.id })).viewers, 2);
  assert.match((await send(first, "chat:send", { auctionId: auction.id, text: " " })).error, /1–500/);
  const incoming = once(sellerSocket, "chat:message");
  const sent = await send(first, "chat:send", { auctionId: auction.id, text: " Hello " });
  assert.equal(sent.message.text, "Hello");
  assert.equal((await incoming)[0].text, "Hello");
  assert.equal(await ChatMessage.countDocuments({ auctionId: auction.id }), 1);
  for (let i = 0; i < 4; i++) {
    assert.equal((await send(second, "chat:send", { auctionId: auction.id, text: `More ${i}` })).ok, true);
  }
  assert.match((await send(first, "chat:send", { auctionId: auction.id, text: "Too many" })).error, /Slow down/);
  const activity = once(first, "auction:activity");
  publish(auction);
  assert.equal((await activity)[0].status, "LIVE");
  first.disconnect();
  const again = connect(buyer.token);
  await once(again, "connect");
  const snapshot = await send(again, "auction:join", { auctionId: auction.id });
  assert.equal(snapshot.viewers, 2);
  assert.equal(snapshot.messages.at(-1).text, "More 3");
  assert.equal(snapshot.activity.at(-1).status, "LIVE");
  assert.equal((await send(again, "auction:leave", { auctionId: auction.id })).ok, true);
  assert.match((await send(again, "chat:send", { auctionId: auction.id, text: "No" })).error, /Join/);
});

test("revoked sessions cannot send or reconnect", async () => {
  const other = await account();
  const socket = connect(other.token);
  await once(socket, "connect");
  await send(socket, "auction:join", { auctionId: auction.id });
  const session = await Session.findOne({ userId: other.id });
  await logout(session.id);
  const result = await send(socket, "chat:send", { auctionId: auction.id, text: "No" });
  assert.match(result.error, /sign in/);
  const rejected = connect(other.token);
  const [error] = await once(rejected, "connect_error");
  assert.match(error.message, /sign in/);
});

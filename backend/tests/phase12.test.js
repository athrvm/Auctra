const { randomBytes, randomUUID } = require("node:crypto");
process.env.SESSION_SIGNING_KEY = randomBytes(32).toString("hex");
process.env.SESSION_REFRESH_KEY = randomBytes(32).toString("hex");

const assert = require("node:assert/strict");
const { test, before, after } = require("node:test");
const { once } = require("node:events");
const fs = require("node:fs/promises");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const mongoose = require("mongoose");
const { io } = require("socket.io-client");
const { startTestServer, stopTestServer } = require("./testServer");
const { startNode, waitFor } = require("./clusterFixture");
const account = require("./fixtures");
const listing = require("./auctionFixture");
const auctions = require("../services/auctionService");
const Auction = require("../models/Auction");
const Bid = require("../models/Bid");
const Order = require("../models/Order");

let primary, secondary, temp, bridge, auction, seller, buyer, other, admin;
let redisAvailable = true;
const tunnels = new Set();
const sockets = [];

function proxyRedis(client) {
  if (!redisAvailable) return client.destroy();
  const upstream = net.connect(6379, "127.0.0.1");
  tunnels.add(client);
  client.pipe(upstream).pipe(client);
  client.on("error", () => client.destroy());
  upstream.on("error", () => upstream.destroy());
  client.on("close", () => { tunnels.delete(client); upstream.destroy(); });
  upstream.on("close", () => client.destroy());
}

before(async () => {
  temp = await fs.mkdtemp(path.join(os.tmpdir(), "auctra-phase12-test-"));
  await startTestServer();
  bridge = net.createServer(proxyRedis).listen(0, "127.0.0.1");
  await once(bridge, "listening");
  const redisURL = "redis://127.0.0.1:" + bridge.address().port;
  // Keep both instances running for the tests, with only one cold start at a time.
  primary = await startNode(mongoose.connection.name, redisURL, temp);
  secondary = await startNode(mongoose.connection.name, redisURL, temp);
  [seller, buyer, other, admin] = await Promise.all([account("seller"), account(), account(), account("admin")]);
  const product = await listing(seller);
  auction = await auctions.create({ ...seller, role: "seller" }, {
    productId: product.id, title: "Cross-instance auction", description: "Local fixture",
    startingPrice: 100, minimumIncrement: 10, durationSeconds: 600,
  });
  await auctions.change({ ...seller, role: "seller" }, auction.id, "start");
});
after(async () => {
  sockets.forEach(socket => socket.disconnect());
  await Promise.all([primary?.stop(), secondary?.stop()]);
  for (const tunnel of tunnels) tunnel.destroy();
  await new Promise(resolve => bridge ? bridge.close(resolve) : resolve());
  await stopTestServer();
  if (temp) await fs.rm(temp, { recursive: true, force: true });
});
async function request(node, route, user, body, method = body ? "POST" : "GET") {
  return fetch(node.url + route, { method, headers: {
    ...(user && { Authorization: "Bearer " + user.token }), "Content-Type": "application/json",
  }, body: JSON.stringify(body) });
}
async function connect(node, user) {
  const socket = io(node.url, { transports: ["websocket"], auth: { token: user.token }, reconnection: false });
  sockets.push(socket);
  await once(socket, "connect", { signal: AbortSignal.timeout(5000) });
  return socket;
}
function send(socket, event, data = {}) {
  return socket.timeout(5000).emitWithAck(event, { auctionId: auction.id, ...data });
}

test("both processes accept shared sessions and broadcast room chat and committed bids", async () => {
  assert.equal((await request(primary, "/api/v1/auth/me", buyer)).status, 200);
  assert.equal((await request(secondary, "/api/v1/auth/me", buyer)).status, 200);
  const first = await connect(primary, buyer);
  const second = await connect(secondary, other);
  const duplicate = await connect(secondary, buyer);
  assert.equal((await send(first, "auction:join")).viewers, 1);
  assert.equal((await send(second, "auction:join")).viewers, 2);
  assert.equal((await send(duplicate, "auction:join")).viewers, 2);
  const chat = once(first, "chat:message", { signal: AbortSignal.timeout(5000) });
  assert.equal((await send(second, "chat:send", { text: "From instance two" })).ok, true);
  assert.equal((await chat)[0].text, "From instance two");

  const event = once(first, "bid:accepted", { signal: AbortSignal.timeout(5000) });
  const data = { amount: 100, clientRequestId: randomUUID() };
  const result = await send(second, "bid:place", data);
  assert.equal((await event)[0].version, result.version);
  const replay = await request(primary, "/api/v1/auctions/" + auction.id + "/bids", other, data);
  assert.equal(replay.status, 200);
  assert.equal(await Bid.countDocuments({ auctionId: auction.id }), 1);
});

test("public category cache invalidates across API instances and metrics contain no auth data", async () => {
  const categories = "/api/v1/categories";
  await request(primary, categories);
  await request(primary, categories);
  const created = await request(secondary, "/api/v1/admin/categories", admin, { name: "Cluster categories" });
  assert.equal(created.status, 201);
  const { category } = await created.json();
  assert.equal((await request(primary, categories + "/" + category._id)).status, 200);
  const response = await request(primary, "/metrics");
  const metrics = await response.text();
  assert.match(response.headers.get("content-type"), /text\/plain/);
  assert.match(metrics, /auctra_category_cache_total\{outcome="hit"\} [1-9]/);
  assert.match(metrics, /auctra_socket_connections [1-9]/);
  assert.match(metrics, /auctra_http_request_duration_seconds_bucket/);
  assert.ok(!metrics.includes(buyer.token));
});

test("cluster auth uses one rate limit across both instances", async () => {
  const replies = await Promise.all(Array.from({ length: 21 }, (_, index) =>
    request(index % 2 ? primary : secondary, "/api/v1/auth/login", null, {})));
  const throttled = replies.filter(response => response.status === 429);
  assert.equal(throttled.length, 1);
  assert.ok(Number(throttled[0].headers.get("retry-after")) > 0);
  await Promise.all(replies.map(response => response.arrayBuffer()));
});

test("Mongo recovery closes a due auction during Redis outage and reconnect returns current state", { timeout: 30000 }, async () => {
  redisAvailable = false;
  for (const tunnel of tunnels) tunnel.destroy();
  try {
    await waitFor(async () => (await request(primary, "/api/v1/health/ready")).status === 503);
    assert.equal((await request(primary, "/api/v1/health/live")).status, 200);
    assert.equal((await request(primary, "/api/v1/categories")).status, 200);
    assert.equal((await request(primary, "/api/v1/auth/login", null, {})).status, 503);
    await Auction.updateOne({ _id: auction.id }, { endTime: new Date(Date.now() - 1000) });
    await waitFor(async () => (await Auction.findById(auction.id)).status === "ENDED");
    assert.equal(await Order.countDocuments({ auctionId: auction.id }), 1);
  } finally {
    redisAvailable = true;
  }
  await waitFor(async () => (await request(secondary, "/api/v1/health/ready")).ok);
  const reconnected = await connect(secondary, buyer);
  assert.equal((await send(reconnected, "auction:join")).status, "ENDED");
  assert.equal(await Bid.countDocuments({ auctionId: auction.id }), 1);
});

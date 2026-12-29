const { randomBytes, randomUUID } = require("node:crypto");
process.env.SESSION_SIGNING_KEY = randomBytes(32).toString("hex");
process.env.SESSION_REFRESH_KEY = randomBytes(32).toString("hex");

const assert = require("node:assert/strict");
const { once } = require("node:events");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { performance } = require("node:perf_hooks");
const mongoose = require("mongoose");
const { io } = require("socket.io-client");
const { startTestServer, stopTestServer } = require("../tests/testServer");
const { startNode, waitFor } = require("../tests/clusterFixture");
const account = require("../tests/fixtures");
const listing = require("../tests/auctionFixture");
const auctions = require("../services/auctionService");
const Auction = require("../models/Auction");
const Bid = require("../models/Bid");
const Order = require("../models/Order");

function size(name, fallback, maximum) {
  const count = Number(process.env[name] || fallback);
  if (!Number.isInteger(count) || count < 1 || count > maximum) throw new Error("Invalid " + name);
  return count;
}

// Bounded concurrency leaves capacity for the servers to process acknowledgements.
async function batch(items, width, operation) {
  const results = [];
  for (let index = 0; index < items.length; index += width)
    results.push(...await Promise.all(items.slice(index, index + width).map(operation)));
  return results;
}
function range(count) {
  return Array.from({ length: count }, (_, index) => index);
}

function meter() {
  const events = {};
  function track(name, operation) {
    return async (...args) => {
      events[name] ??= { latencies: [], errors: 0 };
      const sample = events[name];
      const start = performance.now();
      try {
        return await operation(...args);
      } catch (error) {
        sample.errors++;
        throw error;
      } finally {
        sample.latencies.push(performance.now() - start);
      }
    };
  }
  function results(seconds) {
    return Object.fromEntries(Object.entries(events).map(([name, sample]) => {
      const sorted = sample.latencies.sort((a, b) => a - b);
      const at = percentile => Number(sorted[Math.ceil(sorted.length * percentile) - 1].toFixed(2));
      return [name, { count: sorted.length, errors: sample.errors, errorRate: sample.errors / sorted.length,
        perSecondOverRun: Number((sorted.length / seconds).toFixed(2)), p50Ms: at(0.5), p95Ms: at(0.95), p99Ms: at(0.99) }];
    }));
  }
  return { track, results };
}

async function stats(nodes) {
  const values = await Promise.all(nodes.map(async node => {
    const raw = await (await fetch(node.url + "/metrics")).text();
    const read = name => Number(raw.match(new RegExp("^" + name + " (.+)$", "m"))?.[1]);
    const cpu = read("auctra_process_cpu_seconds_total");
    const rss = read("auctra_process_resident_memory_bytes");
    assert.ok(Number.isFinite(cpu) && Number.isFinite(rss), "Process metrics unavailable.");
    return { cpu, rss };
  }));
  const rx = Number(await fs.readFile("/sys/class/net/lo/statistics/rx_bytes", "utf8"));
  return { rx, cpu: values.reduce((sum, value) => sum + value.cpu, 0), rss: values.reduce((sum, value) => sum + value.rss, 0) };
}

async function run() {
  const clients = size("BENCH_CLIENTS", 100, 1000);
  const rooms = size("BENCH_ROOMS", 10, 50);
  assert.ok(clients >= rooms, "Provide at least one client per room.");
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "auctra-benchmark-"));
  const nodes = [];
  const sockets = new Set();
  try {
    await startTestServer();
    for (let index = 0; index < 2; index++)
      nodes.push(await startNode(mongoose.connection.name, "redis://127.0.0.1:6379", temp));
    const seller = { ...await account("seller"), role: "seller" };
    const products = await batch(range(rooms), 10, () => listing(seller));
    const live = await batch(products, 10, async product => {
      const auction = await auctions.create(seller, { productId: product.id, title: "Benchmark",
        description: "Isolated local load fixture", startingPrice: 100, minimumIncrement: 10, durationSeconds: 3600 });
      return auctions.change(seller, auction.id, "start");
    });
    const buyers = await batch(range(clients), 25, () => account());
    const meterRun = meter();
    const initial = await stats(nodes);
    const started = performance.now();
    const connect = meterRun.track("socketConnect", async (user, index) => {
      const socket = io(nodes[index % 2].url, {
        transports: ["websocket"], auth: { token: user.token }, reconnection: false,
      });
      sockets.add(socket);
      await once(socket, "connect", { signal: AbortSignal.timeout(10000) });
      return socket;
    });
    const action = (metric, event) => meterRun.track(metric, async (socket, auctionId, details = {}) => {
      const result = await socket.timeout(10000).emitWithAck(event, { auctionId, ...details });
      if (result.error) throw Error(result.error);
      return result;
    });
    const join = action("roomJoin", "auction:join");
    const leave = action("roomLeave", "auction:leave");
    const chat = action("chatAck", "chat:send");
    const bid = meterRun.track("bidAck", (socket, auctionId, data) =>
      socket.timeout(10000).emitWithAck("bid:place", { auctionId, ...data }));
    const read = meterRun.track("apiRead", async node => {
      const response = await fetch(node.url + "/api/v1/auctions/live?limit=20");
      assert.equal(response.status, 200);
      await response.json();
    });

    const peers = await batch(range(clients), 40, index => connect(buyers[index], index));
    const atPeak = await stats(nodes);
    await batch(range(clients), 40, index => join(peers[index], live[index % rooms].id));
    // Concentrate up to 50 additional participants on the first auction.
    const hot = range(Math.min(clients, 50));
    await batch(hot, 20, index => join(peers[index], live[0].id));
    await batch(range(clients), 40, async index => {
      if (index < hot.length) await chat(peers[index], live[0].id, { text: "Benchmark message " + index });
      await read(nodes[index % 2]);
    });
    const accepted = [];
    let businessRejections = 0;
    for (let round = 0; round < 10; round++) {
      const results = await Promise.all(hot.slice(0, 12).map(index =>
        bid(peers[index], live[0].id, { amount: 100 + round * 10, clientRequestId: randomUUID() })));
      for (const result of results) {
        if (result.bid) accepted.push(result.bid.id);
        else if (["BID_TOO_LOW", "BID_CONFLICT"].includes(result.code)) businessRejections++;
        else throw Error("Unexpected bid response: " + result.code);
      }
    }
    await batch(range(clients), 40, index => leave(peers[index], live[index % rooms].id));
    await batch(range(Math.min(50, clients)), 10, async index => {
      peers[index].disconnect();
      sockets.delete(peers[index]);
      const socket = await connect(buyers[index], index + 1);
      await join(socket, live[index % rooms].id);
    });

    const committed = await Bid.find({ auctionId: live[0].id }).distinct("_id");
    assert.equal(committed.length, accepted.length);
    assert.deepEqual(new Set(committed.map(String)), new Set(accepted));
    assert.ok(accepted.length > 0, "The contention test must commit a bid.");
    const due = performance.now();
    await Auction.updateOne({ _id: live[0].id }, { endTime: new Date(Date.now() - 1000) });
    await waitFor(async () => (await Auction.findById(live[0].id)).status === "ENDED");
    const recoveryMs = performance.now() - due;
    const winningOrders = await Order.countDocuments({ auctionId: live[0].id });
    assert.equal(winningOrders, 1);
    const seconds = (performance.now() - started) / 1000;
    const final = await stats(nodes);
    console.log(JSON.stringify({
      clients, rooms, instances: 2, seconds, samples: meterRun.results(seconds),
      acceptedBids: accepted.length, businessRejections, lostCommittedBids: 0,
      winningOrders, duplicateWinningOrders: 0, recoveryMs,
      apiCpuCorePercent: (final.cpu - initial.cpu) * 100 / seconds,
      apiCombinedRssMiBAtPeakConnections: atPeak.rss / 1048576,
      apiCombinedRssMiBAtEnd: final.rss / 1048576,
      loopbackRxMbps: (final.rx - initial.rx) * 8 / seconds / 1000000,
      hardware: { cpu: os.cpus()[0].model, logicalCpus: os.cpus().length,
        memoryGiB: os.totalmem() / 1073741824, kernel: os.release(), node: process.version },
    }, null, 2));
  } finally {
    for (const socket of sockets) socket.disconnect();
    await Promise.all(nodes.map(node => node.stop()));
    await stopTestServer();
    await fs.rm(temp, { recursive: true, force: true });
  }
}
run().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

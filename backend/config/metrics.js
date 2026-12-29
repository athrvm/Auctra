const client = require("@prometheus-io/client");
const registry = new client.Registry();
client.collectDefaultMetrics({ register: registry, prefix: "auctra_" });

function counter(name, help, labelNames = []) {
  return new client.Counter({ name: "auctra_" + name, help, labelNames, registers: [registry] });
}
function histogram(name, help, labelNames = []) {
  return new client.Histogram({ name: "auctra_" + name, help, labelNames, registers: [registry],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.3, 0.5, 1, 2, 5] });
}
function gauge(name, help, value) {
  new client.Gauge({ name: "auctra_" + name, help, registers: [registry],
    collect() { this.set(value()); } });
}

const requests = histogram("http_request_duration_seconds", "HTTP request latency", ["method", "status"]);
const bids = histogram("bid_duration_seconds", "Bid submission latency", ["outcome"]);
const bidCount = counter("bids_total", "Bid submissions by outcome", ["outcome"]);
const mongo = histogram("mongodb_ping_duration_seconds", "MongoDB health probe latency", ["outcome"]);
const failures = counter("job_failures_total", "Background job failures", ["worker"]);
const finalizations = counter("auction_finalization_failures_total", "Auction finalization failures");
const cache = counter("category_cache_total", "Public category cache lookups", ["outcome"]);

function observeRequest(req, res, next) {
  const end = requests.startTimer();
  res.once("finish", () => end({
    method: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"].includes(req.method) ? req.method : "OTHER",
    status: String(res.statusCode),
  }));
  next();
}

function registerRealtime(app) {
  gauge("socket_connections", "Local Socket.IO connections", () => app.locals.realtime?.engine.clientsCount ?? 0);
  gauge("auction_rooms", "Local auction rooms with connected users",
    () => app.locals.realtimeStats?.rooms() ?? 0);
  gauge("media_producers", "Local active media producers", () => app.locals.media?.counts().producers ?? 0);
  gauge("media_consumers", "Local active media consumers", () => app.locals.media?.counts().consumers ?? 0);
}

module.exports = { registry, bids, bidCount, mongo, failures, finalizations, cache, observeRequest, registerRealtime };

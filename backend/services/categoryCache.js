const redis = require("../config/redis");
const { cache } = require("../config/metrics");

async function read(load) {
  const client = redis.commands;
  if (client?.status !== "ready") {
    cache.inc({ outcome: "bypass" });
    return load();
  }
  let key;
  try {
    const version = await client.get(redis.prefix + "categories:version") ?? "0";
    key = redis.prefix + "categories:" + version;
    const value = await client.get(key);
    if (value) {
      const categories = JSON.parse(value);
      if (Array.isArray(categories)) {
        cache.inc({ outcome: "hit" });
        return categories;
      }
    }
  } catch {
    cache.inc({ outcome: "fallback" });
    return load();
  }
  cache.inc({ outcome: "miss" });
  const rows = await load();
  const payload = JSON.stringify(rows);
  if (Buffer.byteLength(payload) <= 256 * 1024)
    await client.set(key, payload, "EX", 15).catch(() => {});
  return rows;
}

async function invalidate() {
  const client = redis.commands;
  if (client?.status === "ready")
    await client.incr(redis.prefix + "categories:version").catch(() => {});
}

module.exports = { read, invalidate };

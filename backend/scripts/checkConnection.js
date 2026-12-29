const { MongoClient } = require("mongoose").mongo;
const Redis = require("ioredis");

async function checkDatabase() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is missing from .env.");

  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  try {
    await client.connect();
    await client.db().command({ ping: 1 });
    console.log("MongoDB connection is working.");
  } finally {
    await client.close();
  }
}

async function checkRedis() {
  const url = process.env.REDIS_URL;
  if (!url) throw new Error("REDIS_URL is missing from .env.");

  const redis = new Redis(url, {
    lazyConnect: true,
    connectTimeout: 5000,
    retryStrategy: null,
    maxRetriesPerRequest: 1,
  });
  redis.on("error", () => {});
  try {
    await redis.connect();
    await redis.ping();
    console.log("Redis connection is working.");
    const memory = await redis.info("memory");
    const policy = memory.match(/^maxmemory_policy:(.+)$/m)?.[1].trim();
    if (policy && policy !== "noeviction") {
      console.warn(`Redis eviction policy is ${policy}; BullMQ requires noeviction.`);
    }
  } finally {
    redis.disconnect();
  }
}

const mode = process.argv[2];
const check = mode === "db" ? checkDatabase : mode === "redis" ? checkRedis : null;
if (!check) {
  console.error("Use 'db' or 'redis'.");
  process.exitCode = 1;
} else {
  check().catch(() => {
    // Driver errors can contain URLs with credentials.
    console.error(`${mode === "db" ? "MongoDB" : "Redis"} connection failed. Check the URL in .env and service access.`);
    process.exitCode = 1;
  });
}

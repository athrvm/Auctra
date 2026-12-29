const Redis = require("ioredis");
const { createAdapter } = require("@socket.io/redis-adapter");
const logger = require("./logger");

let commands;
let prefix;
let clustered = false;
let pub;
let sub;

function start(url, database, multiInstance = false) {
  clustered = multiInstance;
  prefix = "auctra:" + database + ":";
  commands = new Redis(url, {
    enableOfflineQueue: false, commandTimeout: 200, maxRetriesPerRequest: 0,
  });
  commands.on("error", () => {});
  commands.on("ready", () => logger.info("Redis commands ready"));
  commands.on("close", () => logger.warn("Redis commands disconnected"));
  if (!clustered) return;

  pub = commands.duplicate();
  sub = commands.duplicate({ enableOfflineQueue: true, commandTimeout: 2000 });
  // The adapter calls these without awaiting the Redis promises.
  for (const [client, methods] of [[pub, ["publish"]], [sub, ["subscribe", "psubscribe", "unsubscribe", "punsubscribe"]]]) {
    client.on("error", () => {});
    for (const method of methods) {
      const send = client[method].bind(client);
      client[method] = (...args) => send(...args).catch(() => {});
    }
  }
}

function adapter() {
  if (!clustered) return undefined;
  return createAdapter(pub, sub, {
    key: prefix + "socket", requestsTimeout: 1000, publishOnSpecificResponseChannel: true,
  });
}
function ready() {
  return commands?.status === "ready" &&
    (!clustered || (pub.status === "ready" && sub.status === "ready"));
}

const increment = `
  local hits = redis.call('INCR', KEYS[1])
  if hits == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
  return {hits, redis.call('PTTL', KEYS[1])}
`;
async function hit(key, windowMs) {
  return commands.eval(increment, 1, prefix + "rate:" + key, windowMs);
}

function stop() {
  for (const client of [commands, pub, sub]) client?.disconnect();
  commands = pub = sub = undefined;
  clustered = false;
}

module.exports = {
  start, stop, adapter, ready, hit,
  get commands() { return commands; },
  get prefix() { return prefix; },
  get clustered() { return clustered; },
};

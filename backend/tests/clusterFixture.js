const { spawn } = require("node:child_process");
const { once } = require("node:events");
const path = require("node:path");
const readline = require("node:readline");
const { setTimeout: delay } = require("node:timers/promises");

async function waitFor(check, timeout = 12000) {
  const end = Date.now() + timeout;
  do {
    const result = await check().catch(() => null);
    if (result) return result;
    await delay(75);
  } while (Date.now() < end);
  throw new Error("Condition did not become ready within " + timeout + " ms.");
}

async function startNode(database, redisURL, mailDir) {
  if (!/^auctra_test_[a-f0-9-]+$/.test(database)) throw new Error("Use an isolated test database.");
  const child = spawn(process.execPath, [path.join(__dirname, "../server.js")], {
    env: {
      PATH: process.env.PATH, PORT: "0", REALTIME_CLUSTER: "true",
      MONGODB_URI: "mongodb://127.0.0.1:27017/" + database + "?directConnection=true",
      REDIS_URL: redisURL, LOCAL_MAIL_DIR: mailDir, MEDIA_BIND_IP: "127.0.0.1",
      SESSION_SIGNING_KEY: process.env.SESSION_SIGNING_KEY, SESSION_REFRESH_KEY: process.env.SESSION_REFRESH_KEY,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const listening = Promise.withResolvers();
  let failure = "";
  child.stderr.on("data", chunk => { failure = (failure + chunk).slice(-2000); });
  const closed = once(child, "close");
  const output = readline.createInterface({ input: child.stdout });
  output.on("line", line => {
    try {
      const record = JSON.parse(line);
      if (record.msg === "Auctra ready")
        listening.resolve("http://127.0.0.1:" + record.port);
      if (record.level >= 50) failure = record.msg;
    } catch {
      // Startup line is emitted by Pino.
    }
  });

  async function stop() {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill("SIGTERM");
    const hardStop = setTimeout(() => child.kill("SIGKILL"), 8000).unref();
    await closed;
    clearTimeout(hardStop);
  }
  // Loading two full API processes can be slow on a memory-constrained machine.
  const startupMs = 120000;
  let timer;
  let stage = "opening its HTTP port";
  let lastProbe = "";
  const exited = closed.then(([code, signal]) => {
    throw new Error("Child exited (" + (signal || "code " + code) + ").");
  });
  try {
    const url = await Promise.race([
      listening.promise,
      exited,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Timed out after " + startupMs + " ms.")), startupMs);
      }),
    ]);
    clearTimeout(timer);

    stage = "waiting for MongoDB and Redis readiness";
    await Promise.race([
      waitFor(async () => {
        try {
          const response = await fetch(url + "/api/v1/health/ready", { signal: AbortSignal.timeout(3000) });
          const state = await response.json();
          lastProbe = "HTTP " + response.status + ", MongoDB " + state.database + ", Redis " + state.redis;
          return response.ok;
        } catch (error) {
          lastProbe = "Readiness request failed (" + error.name + ")";
          return false;
        }
      }, 30000),
      exited,
    ]);
    return { url, pid: child.pid, stop };
  } catch (error) {
    await stop();
    const detail = [lastProbe, failure.trim()].filter(Boolean).join(". ");
    throw new Error("Cluster test API failed while " + stage + ". " + error.message +
      (detail ? " " + detail : ""), { cause: error });
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { startNode, waitFor };

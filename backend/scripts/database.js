const { spawn } = require("node:child_process");
const { mkdirSync } = require("node:fs");
const { homedir } = require("node:os");
const path = require("node:path");
const { MongoClient } = require("mongoose").mongo;
const { setTimeout: delay } = require("node:timers/promises");

const root = path.join(homedir(), ".local/share/auctra");
const folder = path.join(root, "mongo");
mkdirSync(folder, { recursive: true, mode: 0o700 });
const server = spawn(
  "mongod",
  [
    "--bind_ip",
    "127.0.0.1",
    "--dbpath",
    folder,
    "--replSet",
    "auctra",
    "--oplogSize",
    "128",
  ],
  {
    stdio: "inherit",
    env: { ...process.env, PATH: root + "/bin:" + process.env.PATH },
  },
);
server.on("error", () => {
  console.error("Cannot launch mongod.");
  process.exitCode = 1;
});
server.on("exit", (code) => {
  if (code) process.exitCode = 1;
});
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => server.kill("SIGTERM"));

async function initialize() {
  const client = new MongoClient(
    "mongodb://127.0.0.1:27017/?directConnection=true",
    { serverSelectionTimeoutMS: 20000 },
  );
  try {
    const admin = client.db("admin");
    const info = await admin.command({ serverStatus: 1 });
    if (info.pid !== server.pid)
      throw new Error("Another database is using port 27017.");
    const hello = await admin.command({ hello: 1 });
    if (!hello.setName && hello.isreplicaset) {
      await admin.command({
        replSetInitiate: {
          _id: "auctra",
          members: [{ _id: 0, host: "localhost:27017" }],
        },
      });
    }
    for (let i = 0; i < 60; i++) {
      if ((await admin.command({ hello: 1 })).isWritablePrimary) {
        console.log("Auctra MongoDB is ready for transactions.");
        return;
      }
      await delay(500);
    }
    throw new Error("MongoDB primary is unavailable.");
  } finally {
    await client.close();
  }
}
initialize().catch((error) => {
  console.error(error.message);
  server.kill();
  process.exitCode = 1;
});

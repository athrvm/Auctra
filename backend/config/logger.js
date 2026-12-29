const pino = require("pino");

// Callers pass selected fields only. Never log bodies, cookies or raw URLs.
module.exports = pino({
  level: process.env.LOG_LEVEL || "info",
  base: { pid: process.pid, service: "auctra" },
});

const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { randomUUID } = require("node:crypto");

// Local development only. Keep the mailbox outside the project and API.
async function sendMail(email, purpose, token) {
  const folder = process.env.LOCAL_MAIL_DIR || path.join(os.homedir(), ".local/share/auctra/mail");
  await fs.mkdir(folder, { recursive: true, mode: 0o700 });
  const file = Date.now() + "-" + randomUUID() + ".txt";
  await fs.writeFile(
    path.join(folder, file),
    "To: " + email + "\nAction: " + purpose + (token ? "\nToken: " + token : "") + "\n",
    { mode: 0o600, flag: "wx" },
  );
}

module.exports = sendMail;

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { startTestServer, stopTestServer, readMail } = require("./testServer");
const User = require("../models/User");

let url;
before(async () => {
  url = (await startTestServer()) + "/api/v1/auth/";
});
after(stopTestServer);

function post(route, body, token) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  return fetch(url + route, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

async function register() {
  const email = randomUUID() + "@example.test";
  const password = randomUUID();
  const response = await post("register", {
    name: "Test Buyer",
    email,
    password,
  });
  assert.equal(response.status, 202);
  assert.equal(
    JSON.stringify(await response.json()).includes(
      readMail(email, "verify-email"),
    ),
    false,
  );
  return { email, password };
}

async function login(user) {
  const response = await post("login", user);
  assert.equal(response.status, 200);
  return (await response.json()).accessToken;
}

function profile(token) {
  return fetch(url + "me", { headers: { Authorization: "Bearer " + token } });
}

test("login requires verification and only the latest unused code works", async () => {
  const user = await register();
  const { email } = user;
  const first = readMail(email, "verify-email");
  const saved = await User.findOne({ email }).select("+verificationHash");
  assert.ok(saved.verificationHash && saved.verificationHash !== first);
  assert.equal((await post("login", user)).status, 401);
  await post("resend-verification", { email });
  assert.equal((await post("verify-email", { token: first })).status, 400);
  const token = readMail(email, "verify-email");
  assert.equal(
    (await post("reset-password", { token, newPassword: randomUUID() })).status,
    400,
  );
  assert.equal((await post("verify-email", { token })).status, 204);
  assert.equal((await post("verify-email", { token })).status, 400);
  await login(user);
});

test("expired codes fail and recovery hides unknown accounts", async () => {
  const { email } = await register();
  const real = await post("forgot-password", { email });
  const missing = await post("forgot-password", {
    email: "missing@example.test",
  });
  assert.equal(real.status, 202);
  assert.equal(missing.status, 202);
  assert.deepEqual(await real.json(), await missing.json());
  assert.equal(readMail("missing@example.test", "reset-password"), undefined);
  await User.updateOne(
    { email },
    { verificationExpires: new Date(0), resetExpires: new Date(0) },
  );
  assert.equal(
    (await post("verify-email", { token: readMail(email, "verify-email") }))
      .status,
    400,
  );
  assert.equal(
    (
      await post("reset-password", {
        token: readMail(email, "reset-password"),
        newPassword: randomUUID(),
      })
    ).status,
    400,
  );
});

test("only one simultaneous reset wins and both devices lose access", async () => {
  const user = await register();
  const { email } = user;
  await post("verify-email", { token: readMail(email, "verify-email") });
  const first = await login(user);
  const second = await login(user);
  await post("forgot-password", { email });
  const token = readMail(email, "reset-password");
  const passwords = [randomUUID(), randomUUID()];
  const responses = await Promise.all(
    passwords.map((newPassword) =>
      post("reset-password", { token, newPassword }),
    ),
  );
  const statuses = responses.map((response) => response.status);
  assert.deepEqual([...statuses].sort(), [204, 400]);
  assert.equal((await profile(first)).status, 401);
  assert.equal((await profile(second)).status, 401);
  assert.equal((await post("login", user)).status, 401);
  await login({ email, password: passwords[statuses.indexOf(204)] });
});

test("password change checks the old password and cancels a pending reset", async () => {
  const user = await register();
  const { email } = user;
  await post("verify-email", { token: readMail(email, "verify-email") });
  const access = await login(user);
  await post("forgot-password", { email });
  const token = readMail(email, "reset-password");
  const body = { currentPassword: user.password, newPassword: randomUUID() };
  assert.equal((await post("change-password", body)).status, 401);
  assert.equal(
    (
      await post(
        "change-password",
        { ...body, currentPassword: randomUUID() },
        access,
      )
    ).status,
    401,
  );
  assert.equal((await post("change-password", body, access)).status, 204);
  assert.equal((await profile(access)).status, 401);
  assert.equal(
    (await post("reset-password", { token, newPassword: randomUUID() })).status,
    400,
  );
  await login({ email, password: body.newPassword });
});

test("the local mailbox writes a private file outside the API", async (t) => {
  const fs = require("node:fs/promises");
  const os = require("node:os");
  const path = require("node:path");
  const sendMail = require("../services/localMail");
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "auctra-mail-"));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  t.mock.method(os, "homedir", () => home);
  const code = randomUUID();
  await sendMail("buyer@example.test", "verify-email", code);
  const folder = path.join(home, ".local/share/auctra/mail");
  const [file] = await fs.readdir(folder);
  const message = path.join(folder, file);
  assert.equal((await fs.stat(folder)).mode & 0o777, 0o700);
  assert.equal((await fs.stat(message)).mode & 0o777, 0o600);
  assert.ok((await fs.readFile(message, "utf8")).includes(code));
});

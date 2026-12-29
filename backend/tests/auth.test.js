const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { readMail, startTestServer, stopTestServer } = require("./testServer");
const User = require("../models/User");
const Session = require("../models/Session");

const buyer = {
  name: "Test Buyer",
  email: "buyer@example.test",
  password: randomUUID(),
};
let url;

before(async () => {
  url = (await startTestServer()) + "/api/v1";
});

after(stopTestServer);

function post(path, data) {
  return fetch(url + "/auth/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

function credentials(user) {
  return { email: user.email, password: user.password };
}

async function signIn(user) {
  const response = await post("login", credentials(user));
  assert.equal(response.status, 200);
  const body = await response.json();
  return { Authorization: "Bearer " + body.accessToken };
}

test("health checks the running database", async () => {
  const response = await fetch(url + "/health");
  assert.equal(response.status, 200);
  assert.equal((await response.json()).database, "connected");
});

test("registration rejects invalid fields and self-assigned roles", async () => {
  assert.equal(
    (await post("register", { ...buyer, role: "admin" })).status,
    422,
  );
  assert.equal(
    (await post("register", { ...buyer, password: "short" })).status,
    422,
  );
  assert.equal(
    (await post("login", { email: {}, password: buyer.password })).status,
    422,
  );
});

test("simultaneous registrations save one normalized buyer and a password hash", async () => {
  const [first, second] = await Promise.all([
    post("register", buyer),
    post("register", { ...buyer, email: buyer.email.toUpperCase() }),
  ]);
  assert.equal(first.status, 202);
  assert.equal(second.status, 202);
  assert.deepEqual(await first.json(), await second.json());
  assert.equal(await User.countDocuments({ email: buyer.email }), 1);
  const stored = await User.findOne({ email: buyer.email }).select(
    "+passwordHash",
  );
  assert.match(stored.passwordHash, /^\$argon2id\$/);
  assert.equal(stored.role, "buyer");
});

test("an unknown account and a wrong password give the same rejection", async () => {
  const user = { ...buyer, email: "wrong-password@example.test" };
  await post("register", user);
  assert.equal(
    (
      await post("verify-email", {
        token: readMail(user.email, "verify-email"),
      })
    ).status,
    204,
  );
  const wrong = await post("login", {
    email: user.email,
    password: randomUUID(),
  });
  const missing = await post("login", {
    email: "missing@example.test",
    password: randomUUID(),
  });
  assert.equal(wrong.status, 401);
  assert.equal(missing.status, 401);
  assert.deepEqual(await wrong.json(), await missing.json());
});

test("missing and invalid tokens cannot access a profile", async () => {
  assert.equal((await fetch(url + "/auth/me")).status, 401);
  const headers = { Authorization: "Bearer invalid" };
  assert.equal((await fetch(url + "/auth/me", { headers })).status, 401);
});

test("logout revokes only the selected session and profile data stays private", async () => {
  const user = { ...buyer, email: "profile@example.test" };
  await post("register", user);
  assert.equal(
    (
      await post("verify-email", {
        token: readMail(user.email, "verify-email"),
      })
    ).status,
    204,
  );
  const headers = await signIn(user);
  const otherDevice = await signIn(user);
  const response = await fetch(url + "/auth/me", { headers });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.json();
  assert.deepEqual(Object.keys(body.user).sort(), [
    "email",
    "id",
    "name",
    "role",
  ]);
  assert.equal(body.user.email, user.email);

  const logout = await fetch(url + "/auth/logout", { method: "POST", headers });
  assert.equal(logout.status, 204);
  assert.equal((await fetch(url + "/auth/me", { headers })).status, 401);
  assert.equal(
    (await fetch(url + "/auth/me", { headers: otherDevice })).status,
    200,
  );
});

test("suspension and expiration take effect before session cleanup", async () => {
  const user = { ...buyer, email: "suspension@example.test" };
  await post("register", user);
  assert.equal(
    (
      await post("verify-email", {
        token: readMail(user.email, "verify-email"),
      })
    ).status,
    204,
  );
  const headers = await signIn(user);
  const stored = await User.findOne({ email: user.email });
  await User.updateOne({ _id: stored.id }, { suspended: true });
  assert.equal((await fetch(url + "/auth/me", { headers })).status, 401);
  await User.updateOne({ _id: stored.id }, { suspended: false });
  await Session.updateOne({ userId: stored.id }, { expiresAt: new Date(0) });
  assert.equal((await fetch(url + "/auth/me", { headers })).status, 401);
});

test("malformed JSON and overly large requests are rejected", async () => {
  const malformed = await fetch(url + "/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{",
  });
  assert.equal(malformed.status, 400);
  assert.equal(
    (await post("register", { name: "x".repeat(17000) })).status,
    413,
  );
});

test("an earlier account can verify and change its password without a migration", async () => {
  const user = { ...buyer, email: "legacy@example.test" };
  await post("register", user);
  const { email } = user;
  await User.collection.updateOne(
    { email },
    {
      $unset: {
        emailVerified: 1,
        passwordVersion: 1,
        verificationHash: 1,
        verificationExpires: 1,
      },
    },
  );
  await post("resend-verification", { email });
  assert.equal(
    (await post("verify-email", { token: readMail(email, "verify-email") }))
      .status,
    204,
  );
  const headers = await signIn(user);
  const change = await fetch(url + "/auth/change-password", {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({
      currentPassword: user.password,
      newPassword: randomUUID(),
    }),
  });
  assert.equal(change.status, 204);
  assert.equal((await fetch(url + "/auth/me", { headers })).status, 401);
});

test("too many sign-in attempts are throttled", async () => {
  let response;
  for (let i = 0; i < 21; i++) {
    response = await post("login", {});
    if (response.status === 429) break;
  }
  assert.equal(response.status, 429);
});

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { startTestServer, stopTestServer, readMail } = require("./testServer");
const User = require("../models/User");
const Session = require("../models/Session");
const app = require("../app");

let url;
const email = "sessions@example.test";
const password = randomUUID();
before(async () => {
  url = (await startTestServer()) + "/api/v1/auth/";
  await post("register", { name: "Buyer", email, password });
  await post("verify-email", { token: readMail(email, "verify-email") });
});
after(stopTestServer);

function post(route, body = {}, headers = {}) {
  return fetch(url + route, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

async function readSession(response) {
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.deepEqual(Object.keys(data), ["accessToken"]);
  const cookies = response.headers.getSetCookie();
  const refresh = cookies.find((line) => line.startsWith("auctraRefresh="));
  const csrf = cookies.find((line) => line.startsWith("auctraCsrf="));
  assert.match(refresh, /HttpOnly/);
  assert.match(refresh, /SameSite=Strict/);
  assert.doesNotMatch(csrf, /HttpOnly/);
  return {
    bearer: { Authorization: "Bearer " + data.accessToken },
    headers: {
      Cookie: refresh.split(";")[0],
      "X-CSRF-Token": csrf.split(";")[0].split("=")[1],
    },
  };
}

async function login() {
  return readSession(await post("login", { email, password }));
}

function profile(device) {
  return fetch(url + "me", { headers: device.bearer });
}

test("refresh rejects missing, wrong and cross-origin CSRF credentials", async () => {
  const { headers } = await login();
  assert.equal((await post("refresh")).status, 401);
  assert.equal(
    (await post("refresh", {}, { Cookie: headers.Cookie })).status,
    403,
  );
  assert.equal(
    (await post("refresh", {}, { ...headers, "X-CSRF-Token": "wrong" })).status,
    403,
  );
  assert.equal(
    (await post("refresh", {}, { ...headers, Origin: "https://other.example" }))
      .status,
    403,
  );
  assert.equal((await post("refresh", {}, headers)).status, 200);
});

test("only one refresh wins, the old cookie fails, and logout revokes the replacement", async () => {
  const first = await login();
  const records = await Session.find().select("+refreshHash").lean();
  assert.ok(
    records.every(
      (row) =>
        row.refreshHash &&
        !JSON.stringify(row).includes(first.headers.Cookie.split("=")[1]),
    ),
  );
  const results = await Promise.all([
    post("refresh", {}, first.headers),
    post("refresh", {}, first.headers),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 401]);
  const next = await readSession(results.find((r) => r.ok));
  assert.notEqual(first.headers.Cookie, next.headers.Cookie);
  assert.notEqual(first.bearer.Authorization, next.bearer.Authorization);
  assert.equal((await post("refresh", {}, first.headers)).status, 401);
  assert.equal((await profile(next)).status, 200);
  const logout = await post("logout", {}, next.bearer);
  assert.equal(logout.status, 204);
  assert.match(logout.headers.get("set-cookie"), /auctraRefresh=;/);
  assert.equal((await post("refresh", {}, next.headers)).status, 401);
});

test("logout-all ends access and refresh on both devices", async () => {
  const devices = [await login(), await login()];
  assert.equal((await post("logout-all", {}, devices[0].bearer)).status, 204);
  for (const device of devices) {
    assert.equal((await profile(device)).status, 401);
    assert.equal((await post("refresh", {}, device.headers)).status, 401);
  }
});

test("expired, suspended and password-invalidated sessions cannot refresh", async () => {
  const user = await User.findOne({ email });
  const expired = await login();
  await Session.updateMany({ userId: user.id }, { expiresAt: new Date(0) });
  assert.equal((await post("refresh", {}, expired.headers)).status, 401);
  const suspended = await login();
  await User.updateOne({ email }, { suspended: true });
  assert.equal((await post("refresh", {}, suspended.headers)).status, 401);
  await User.updateOne({ email }, { suspended: false });
  const old = await login();
  await User.updateOne({ email }, { $inc: { passwordVersion: 1 } });
  assert.equal((await post("refresh", {}, old.headers)).status, 401);
});

test("Google login rejects invalid claims and collisions, and signs in the same buyer twice", async (t) => {
  const original = app.locals.verifyGoogleToken;
  t.after(() => {
    app.locals.verifyGoogleToken = original;
  });
  const body = { credential: "test-only" };
  app.locals.verifyGoogleToken = null;
  assert.equal((await post("google", body)).status, 503);
  app.locals.verifyGoogleToken = async () => {
    throw new Error("invalid signature");
  };
  assert.equal((await post("google", body)).status, 401);
  const claims = { sub: "google-1", email, email_verified: true };
  app.locals.verifyGoogleToken = async () => claims;
  assert.equal((await post("google", body)).status, 401);
  claims.email = "google@example.test";
  claims.email_verified = false;
  assert.equal((await post("google", body)).status, 401);
  claims.email_verified = true;
  const first = await readSession(await post("google", body));
  const second = await readSession(await post("google", body));
  const a = (await (await profile(first)).json()).user;
  const b = (await (await profile(second)).json()).user;
  assert.equal(a.id, b.id);
  assert.equal(a.role, "buyer");
  await User.updateOne({ _id: a.id }, { suspended: true });
  assert.equal((await post("google", body)).status, 401);
});

test("only a current admin can revoke another user's sessions", async () => {
  const device = await login();
  const target = await User.create({
    name: "Other buyer",
    email: "other@example.test",
    googleId: "google-2",
    emailVerified: true,
  });
  const { startSession } = require("../services/sessionService");
  await startSession(target);
  assert.equal(await Session.countDocuments({ userId: target.id }), 1);
  const route = "admin/users/" + target.id + "/logout-all";
  assert.equal((await post(route)).status, 401);
  assert.equal(
    (await post(route, { role: "admin" }, device.bearer)).status,
    403,
  );
  await User.updateOne({ email }, { role: "admin" });
  assert.equal((await post(route, {}, device.bearer)).status, 204);
  assert.equal(await Session.countDocuments({ userId: target.id }), 0);
  await User.updateOne({ email }, { role: "seller" });
  assert.equal((await post(route, {}, device.bearer)).status, 403);
  assert.equal((await profile(device)).status, 200);
});

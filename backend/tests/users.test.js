const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const sharp = require("sharp");
const { startTestServer, stopTestServer } = require("./testServer");
const createAccount = require("./fixtures");
const User = require("../models/User");
let url;
before(async () => {
  url = (await startTestServer()) + "/api/v1";
});
after(stopTestServer);

const me = "/users/me";
const addresses = me + "/addresses";
const apply = me + "/seller-application";
const phone = "+919876543210";
const address = {
  recipient: "Test",
  phone,
  street: "Lane 1",
  city: "Pune",
  state: "Maharashtra",
  postalCode: "411001",
  country: "IN",
};
const application = {
  businessName: "Desk",
  description: "Keyboards",
  contactPhone: phone,
};
function request(account, method, path, body, type = "application/json") {
  const headers = { "Content-Type": type };
  if (account) headers.Authorization = "Bearer " + account.token;
  return fetch(url + path, {
    method,
    headers,
    body: Buffer.isBuffer(body) ? body : JSON.stringify(body),
  });
}
async function json(response, status = 200) {
  const data = await response.json();
  assert.equal(response.status, status, JSON.stringify(data));
  return data;
}

test("profile fields are private by default and cannot grant admin rights", async () => {
  const buyer = await createAccount();
  assert.equal((await request(null, "GET", me)).status, 401);
  for (const invalid of [
    {},
    { phone: "a" },
    { role: "admin" },
    { bio: "a".repeat(301) },
    { email: "invalid" },
  ]) {
    assert.equal((await request(buyer, "PATCH", me, invalid)).status, 422);
  }
  const own = await json(
    await request(buyer, "PATCH", me, {
      phone,
      name: " New name ",
      bio: "Hello",
    }),
  );
  assert.equal(own.user.phone, phone);
  const publicData = await json(
    await request(null, "GET", "/users/" + buyer.id),
  );
  assert.deepEqual(publicData.user, {
    id: buyer.id,
    role: "buyer",
    name: "New name",
    bio: "Hello",
    avatarUrl: null,
  });
});

test("profile image validates actual format, removes metadata, replaces and deletes", async () => {
  const buyer = await createAccount();
  const upload = me + "/avatar";
  const path = "/users/" + buyer.id + "/avatar";
  const png = await sharp({
    create: { width: 35, height: 25, channels: 3, background: "red" },
  })
    .png()
    .withMetadata()
    .toBuffer();
  assert.equal(
    (await request(buyer, "POST", upload, Buffer.from("broken"), "image/png"))
      .status,
    422,
  );
  assert.equal(
    (await request(buyer, "POST", upload, png, "image/jpeg")).status,
    415,
  );
  assert.equal(
    (await request(buyer, "POST", upload, Buffer.alloc(2097153), "image/png"))
      .status,
    413,
  );
  assert.equal(
    (await request(buyer, "POST", upload, png, "image/png")).status,
    200,
  );
  const image = await request(null, "GET", path);
  assert.equal(image.status, 200);
  const bytes = Buffer.from(await image.arrayBuffer());
  const info = await sharp(bytes).metadata();
  assert.equal(info.format, "webp");
  assert.equal(info.width, 320);
  assert.equal(info.exif, undefined);
  const jpeg = await sharp(png).negate().jpeg().toBuffer();
  assert.equal(
    (await request(buyer, "POST", upload, jpeg, "image/jpeg")).status,
    200,
  );
  assert.ok(
    !bytes.equals(
      Buffer.from(await (await request(null, "GET", path)).arrayBuffer()),
    ),
  );
  assert.equal((await request(buyer, "DELETE", upload)).status, 204);
  assert.equal((await request(null, "GET", path)).status, 404);
});

test("addresses stay private, preserve one default and reject stale writes", async () => {
  const owner = await createAccount(),
    other = await createAccount();
  const first = await json(
    await request(owner, "POST", addresses, address),
    201,
  );
  const path = addresses + "/" + first.addresses[0]._id;
  assert.equal(first.addresses[0].isDefault, true);
  assert.equal((await request(other, "DELETE", path)).status, 404);
  assert.equal(
    (await request(owner, "PATCH", path, { isDefault: false })).status,
    422,
  );
  const second = await json(
    await request(owner, "POST", addresses, { ...address, city: "Mumbai" }),
    201,
  );
  const path2 = addresses + "/" + second.addresses[1]._id;
  const results = await Promise.all(
    [path, path2].map((p) => request(owner, "PATCH", p + "/default")),
  );
  assert.ok(
    results.every((r) => [200, 409].includes(r.status)) &&
      results.some((r) => r.ok),
  );
  const list = await json(await request(owner, "GET", addresses));
  assert.equal(list.addresses.filter((row) => row.isDefault).length, 1);
  await json(await request(owner, "PATCH", path2 + "/default"));
  const remaining = await json(await request(owner, "DELETE", path2));
  assert.equal(remaining.addresses[0].isDefault, true);
  assert.equal(
    (await json(await request(owner, "DELETE", path))).addresses.length,
    0,
  );
});

test("a rejected application can be resubmitted, and concurrent decisions have one winner", async () => {
  const buyer = await createAccount(),
    admin = await createAccount("admin");
  const submit = () => request(buyer, "POST", apply, application);
  const first = (await json(await submit(), 201)).application;
  assert.equal(first.status, "pending");
  assert.equal((await submit()).status, 409);
  const review = (id) =>
    "/admin/users/" + buyer.id + "/seller-applications/" + id;
  assert.equal(
    (await request(buyer, "PATCH", review(first._id), { decision: "approved" }))
      .status,
    403,
  );
  assert.equal(
    (
      await request(admin, "PATCH", review(first._id), {
        decision: "rejected",
        reason: "Missing details",
      })
    ).status,
    204,
  );
  const next = (await json(await submit(), 201)).application;
  assert.notEqual(first._id, next._id);
  assert.equal(
    (await request(admin, "PATCH", review(first._id), { decision: "approved" }))
      .status,
    409,
  );
  const responses = await Promise.all(
    ["approved", "approved"].map((decision) =>
      request(admin, "PATCH", review(next._id), { decision }),
    ),
  );
  assert.deepEqual(responses.map((r) => r.status).sort(), [204, 409]);
  assert.equal(
    (await json(await request(buyer, "GET", me))).user.role,
    "seller",
  );
  assert.equal((await submit()).status, 403);
});

test("suspension invalidates existing sessions even after reactivation and records actions", async () => {
  const buyer = await createAccount(),
    admin = await createAccount("admin");
  const path = "/admin/users/" + buyer.id;
  const change = (suspended) =>
    request(admin, "PATCH", path + "/suspension", {
      suspended,
      reason: "Test",
    });
  assert.equal((await request(buyer, "GET", "/admin/users")).status, 403);
  assert.equal(
    (
      await request(
        admin,
        "PATCH",
        "/admin/users/" + admin.id + "/suspension",
        { suspended: true, reason: "Test" },
      )
    ).status,
    409,
  );
  assert.equal((await change(true)).status, 204);
  assert.equal((await request(buyer, "GET", me)).status, 401);
  assert.equal((await request(null, "GET", "/users/" + buyer.id)).status, 404);
  assert.equal((await change(false)).status, 204);
  assert.equal((await request(buyer, "GET", me)).status, 401);
  assert.equal((await User.findById(buyer.id)).suspended, false);
  const history = await json(await request(admin, "GET", path + "/history"));
  assert.deepEqual(
    history.history.map((entry) => entry.action),
    ["suspended", "reactivated"],
  );
});

test("older profiles can add addresses and cannot exceed the limit", async () => {
  const buyer = await createAccount();
  await User.updateOne(
    { _id: buyer.id },
    { $unset: { addresses: 1, addressVersion: 1 } },
  );
  const list = await json(await request(buyer, "GET", addresses));
  assert.deepEqual(list.addresses, []);
  for (let i = 0; i < 10; i++) {
    await json(await request(buyer, "POST", addresses, address), 201);
  }
  assert.equal((await request(buyer, "POST", addresses, address)).status, 409);
});

test("admin setup promotes only a verified buyer and requires a fresh login", async () => {
  const { execFile } = require("node:child_process");
  const run = require("node:util").promisify(execFile);
  const buyer = await createAccount();
  const user = await User.findById(buyer.id);
  const database = User.db.name;
  assert.match(database, /^auctra_test_/);
  const env = {
    ...process.env,
    MONGODB_URI: "mongodb://127.0.0.1:27017/" + database,
  };
  const promote = () =>
    run(
      process.execPath,
      [require.resolve("../scripts/makeAdmin"), user.email],
      { env },
    );
  await User.updateOne({ _id: user.id }, { emailVerified: false });
  await assert.rejects(promote);
  assert.equal((await User.findById(user.id)).role, "buyer");
  await User.updateOne({ _id: user.id }, { emailVerified: true });
  await promote();
  assert.equal((await User.findById(user.id)).role, "admin");
  assert.equal((await request(buyer, "GET", me)).status, 401);
});
